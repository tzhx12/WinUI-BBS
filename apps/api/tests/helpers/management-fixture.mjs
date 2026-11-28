import "dotenv/config";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Pool } from "pg";
import Fastify from "fastify";
import jwt from "@fastify/jwt";
import multipart from "@fastify/multipart";
import fastifyStatic from "@fastify/static";

export async function createManagementFixture({
  serve = false,
  configure,
} = {}) {
  const schema = `forum_permissions_${randomUUID().replaceAll("-", "")}`;
  const control = new Pool({ connectionString: process.env.DATABASE_URL });
  let app;
  let pool;
  let fixtureRoot;
  async function dropSchema() {
    await control.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`).catch(() => {});
    await control.end().catch(() => {});
  }
  await control.query(`CREATE SCHEMA ${schema}`);
  try {
    const connection = new URL(process.env.DATABASE_URL);
    connection.searchParams.set("options", `-c search_path=${schema},public`);
    process.env.DATABASE_URL = connection.toString();
    const db = await import("../../src/db.ts");
    pool = db.pool;
    const { query, runMigrations } = db;
    await runMigrations();
    app = Fastify();
    fixtureRoot = await mkdtemp(join(tmpdir(), "forum-permissions-"));
    const uploadRoot = join(fixtureRoot, "uploads");
    await mkdir(uploadRoot);
    await app.register(jwt, { secret: randomUUID() });
    await app.register(multipart);
    await app.register(fastifyStatic, { root: uploadRoot, prefix: "/uploads/" });
    if (serve)
      app.post("/__fixture/shutdown", async () => {
        setTimeout(close, 100);
        return { closing: true };
      });
    for (const [module, fn] of [
      ["setup", "registerSetupRoutes"],
      ["auth", "registerAuthRoutes"],
      ["forum", "registerForumRoutes"],
      ["admin", "registerAdminRoutes"],
      ["invitations", "registerInvitationRoutes"],
      ["reviews", "registerReviewRoutes"],
      ["notifications", "registerNotificationRoutes"],
      ["reports", "registerReportRoutes"],
      ["email", "registerEmailRoutes"],
      ["favorites", "registerFavoriteRoutes"],
      ["updates", "registerUpdateRoutes"],
    ])
      await (
        await import(`../../src/routes/${module}.ts`)
      )[fn](app, ...(["forum", "admin"].includes(module) ? [uploadRoot] : []));
    await (
      await import("../../src/routes/media.ts")
    ).registerMediaRoutes(app, uploadRoot);
    if (configure) await configure(app);
    const setupToken = (await query("SELECT setup_token FROM installation_state"))
      .rows[0].setup_token;
    const password = randomUUID();
    const request = (method, url, payload, user) =>
      app.inject({
        method,
        url,
        payload,
        headers: {
          ...(user ? { authorization: `Bearer ${user.token}` } : {}),
          ...(url === "/api/setup/initialize"
            ? { "x-setup-token": setupToken }
            : {}),
        },
      });
    const ownerResponse = await request("POST", "/api/setup/initialize", {
      username: "permissions_owner",
      displayName: "权限验收管理员",
      email: "owner@example.test",
      password,
    });
    assert.equal(ownerResponse.statusCode, 201, ownerResponse.body);
    const owner = ownerResponse.json();
    const { managementPermissions, basicUserPermissions } =
      await import("../../src/permissions.ts");
    const managers = [];
    for (const [index, permission] of managementPermissions.entries()) {
      const groupResponse = await request(
        "POST",
        "/api/admin/groups",
        {
          name: `单权限管理组 ${permission}`,
          groupType: "management",
          permissions: [...basicUserPermissions, permission],
        },
        owner,
      );
      assert.equal(groupResponse.statusCode, 201, groupResponse.body);
      const username = `permission_manager_${index}`;
      const response = await request("POST", "/api/auth/register", {
        username,
        displayName: `${permission} 管理员`,
        email: `${username}@example.test`,
        password,
      });
      assert.equal(response.statusCode, 201, response.body);
      const manager = response.json();
      const group = groupResponse.json();
      const membership = await request(
        "POST",
        `/api/admin/groups/${group.id}/memberships`,
        { userUid: manager.user.uid },
        owner,
      );
      assert.equal(membership.statusCode, 201, membership.body);
      managers.push({ ...manager, permission, groupId: group.id });
    }
    async function close() {
      try {
        await app?.close();
      } finally {
        try {
          await pool?.end();
        } finally {
          await dropSchema();
          if (fixtureRoot) await rm(fixtureRoot, { recursive: true, force: true });
        }
      }
    }
    return {
      schema,
      app,
      owner,
      managers,
      password,
      uploadRoot,
      query,
      pool,
      request,
      close,
    };
  } catch (error) {
    await app?.close().catch(() => {});
    await pool?.end().catch(() => {});
    await dropSchema();
    if (fixtureRoot) await rm(fixtureRoot, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
}

export const adminPages = [
  ["overview", "管理概览", "users.manage", "/api/admin/overview"],
  ["users", "用户", "users.manage", "/api/admin/users"],
  ["invitations", "邀请码", "users.manage", "/api/admin/invitations"],
  [
    "registration",
    "注册管理",
    "settings.manage",
    "/api/admin/registration-settings",
  ],
  ["mail", "发信设置", "settings.manage", "/api/admin/mail-settings"],
  ["groups", "用户组与权限", "groups.manage", "/api/admin/groups"],
  ["levels", "等级与经验", "levels.manage", "/api/admin/level-config"],
  ["categories", "板块结构", "categories.manage", "/api/admin/categories"],
  ["home-settings", "主页设置", "settings.manage", "/api/admin/home-settings"],
  ["posts", "发帖管理", "posts.manage", "/api/admin/posts"],
  ["reports", "举报处理", "posts.manage", "/api/admin/reports"],
  [
    "content-settings",
    "发帖与回复设置",
    "settings.manage",
    "/api/admin/content-settings",
  ],
  ["deleted-posts", "删除记录", "posts.manage", "/api/admin/deleted-posts"],
  ["reviews", "发帖审核", "posts.review", "/api/admin/reviews"],
  [
    "review-settings",
    "审核设置",
    "settings.manage",
    "/api/admin/review-settings",
  ],
  [
    "notifications",
    "公告与通知",
    "settings.manage",
    "/api/admin/notifications",
  ],
  ["media", "图床与表情", "media.manage", "/api/admin/media"],
  ["settings", "站点设置", "settings.manage", "/api/admin/settings"],
  ["appearance", "外观设置", "settings.manage", null],
  ["audit", "管理记录", "settings.manage", "/api/admin/audit"],
];
