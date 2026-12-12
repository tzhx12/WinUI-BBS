import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { registerRequestSecurity } from "../src/requestSecurity.ts";
import { createManagementFixture } from "./helpers/management-fixture.mjs";

let f;
let member;
let other;
let category;

const content = (text) => ({
  blocks: [{ type: "paragraph", data: { text } }],
});

const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jWioAAAAASUVORK5CYII=",
  "base64",
);

function uploadMultipart(url, user, file = png, type = "image/png") {
  const boundary = "audit-fix-boundary";
  return f.app.inject({
    method: "POST",
    url,
    headers: {
      authorization: `Bearer ${user.token}`,
      "content-type": `multipart/form-data; boundary=${boundary}`,
    },
    payload: Buffer.concat([
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="icon.png"\r\nContent-Type: ${type}\r\n\r\n`,
      ),
      file,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]),
  });
}

async function createPost(title, user = member) {
  const response = await f.request(
    "POST",
    "/api/posts",
    { title, categoryId: category.id, body: content(`${title} 正文内容`) },
    user,
  );
  assert.equal(response.statusCode, 201, response.body);
  return response.json().post;
}

before(async () => {
  f = await createManagementFixture({
    configure: async (app) => {
      await registerRequestSecurity(app);
    },
  });
  for (const name of ["audit_member", "audit_other"]) {
    const response = await f.request("POST", "/api/auth/register", {
      username: name,
      displayName: name,
      email: `${name}@example.test`,
      password: f.password,
    });
    assert.equal(response.statusCode, 201, response.body);
    if (!member) member = response.json();
    else other = response.json();
  }
  category = (await f.request("GET", "/api/categories")).json()[0];
});

after(async () => {
  if (f) await f.close();
});

test("post search escapes SQL LIKE wildcards % and _", async () => {
  await createPost("普通标题一");
  const percentPost = await createPost("进度 50% 完成");
  const underscorePost = await createPost("alpha_beta 测试");

  const percentRes = await f.request(
    "GET",
    `/api/posts?q=${encodeURIComponent("%")}`,
  );
  assert.equal(percentRes.statusCode, 200, percentRes.body);
  assert.deepEqual(
    percentRes.json().map((item) => item.id),
    [percentPost.id],
  );

  const underscoreRes = await f.request(
    "GET",
    `/api/posts?q=${encodeURIComponent("_")}`,
  );
  assert.equal(underscoreRes.statusCode, 200, underscoreRes.body);
  assert.deepEqual(
    underscoreRes.json().map((item) => item.id),
    [underscorePost.id],
  );
});

test("malformed route parameters and queries return 400", async () => {
  for (const [method, url, body] of [
    ["GET", "/api/posts/1", undefined],
    ["GET", "/api/posts?category=abc", undefined],
    ["GET", "/api/users/abc", undefined],
    ["POST", "/api/me/notifications/abc/read", undefined],
    ["PATCH", "/api/me/favorite-folders/abc", { name: "无效" }],
  ]) {
    const res = await f.request(method, url, body, member);
    assert.equal(res.statusCode, 400, `${method} ${url} -> ${res.statusCode}: ${res.body}`);
  }
});

test("reply location accounts for deleted earlier siblings and root author receives child notifications", async () => {
  const post = await createPost("嵌套回复定位回归");
  const rootRes = await f.request(
    "POST",
    `/api/posts/${post.id}/replies`,
    { body: content("根回复内容") },
    member,
  );
  assert.equal(rootRes.statusCode, 201, rootRes.body);
  const root = rootRes.json().reply;

  const children = [];
  for (let i = 1; i <= 6; i += 1) {
    const childRes = await f.request(
      "POST",
      `/api/posts/${post.id}/replies`,
      { body: content(`子回复 ${i}`), parentReplyId: root.id },
      other,
    );
    assert.equal(childRes.statusCode, 201, childRes.body);
    children.push(childRes.json().reply);
  }

  const noticesRes = await f.request(
    "GET",
    "/api/me/notifications?kind=reply&page=1",
    undefined,
    member,
  );
  assert.equal(noticesRes.statusCode, 200, noticesRes.body);
  assert.ok(
    noticesRes
      .json()
      .notices.some(
        (notice) => notice.reply_id === children[children.length - 1].id,
      ),
    "root author should be notified for child reply without replyToId",
  );

  const lastChild = children[children.length - 1];
  const beforeDelete = await f.request(
    "GET",
    `/api/posts/${post.id}/replies/${lastChild.id}/location`,
    undefined,
    member,
  );
  assert.equal(beforeDelete.statusCode, 200, beforeDelete.body);
  assert.equal(beforeDelete.json().childPage, 2);

  const delRes = await f.request(
    "DELETE",
    `/api/posts/${post.id}/replies/${children[0].id}`,
    undefined,
    other,
  );
  assert.equal(delRes.statusCode, 200, delRes.body);

  const afterDelete = await f.request(
    "GET",
    `/api/posts/${post.id}/replies/${lastChild.id}/location`,
    undefined,
    member,
  );
  assert.equal(afterDelete.statusCode, 200, afterDelete.body);
  assert.equal(afterDelete.json().childPage, 1);
});

test("posts.manage moderator cannot ban global admins via reports but can ban regular users", async () => {
  const postsManage = f.managers.find((m) => m.permission === "posts.manage");
  assert.ok(postsManage);

  const globalGroupId = (
    await f.query("SELECT id FROM user_groups WHERE group_type='global' LIMIT 1")
  ).rows[0].id;

  const secondAdminRes = await f.request("POST", "/api/auth/register", {
    username: "audit_global_admin",
    displayName: "全局管理员二",
    email: "audit_global_admin@example.test",
    password: f.password,
  });
  assert.equal(secondAdminRes.statusCode, 201, secondAdminRes.body);
  const secondAdmin = secondAdminRes.json();

  const addMemberRes = await f.request(
    "POST",
    `/api/admin/groups/${globalGroupId}/memberships`,
    { userUid: secondAdmin.user.uid },
    f.owner,
  );
  assert.equal(addMemberRes.statusCode, 201, addMemberRes.body);

  const reportAdminRes = await f.request(
    "POST",
    "/api/reports",
    {
      targetType: "user",
      userUid: secondAdmin.user.uid,
      reason: "测试越权封禁全局管理员",
    },
    member,
  );
  assert.equal(reportAdminRes.statusCode, 201, reportAdminRes.body);

  const banAdminRes = await f.request(
    "POST",
    `/api/admin/reports/${reportAdminRes.json().id}/resolve`,
    { action: "ban", banMinutes: 30, note: "尝试封禁" },
    postsManage,
  );
  assert.equal(banAdminRes.statusCode, 409, banAdminRes.body);

  const reportMemberRes = await f.request(
    "POST",
    "/api/reports",
    {
      targetType: "user",
      userUid: other.user.uid,
      reason: "测试封禁普通用户",
    },
    member,
  );
  assert.equal(reportMemberRes.statusCode, 201, reportMemberRes.body);

  const banMemberRes = await f.request(
    "POST",
    `/api/admin/reports/${reportMemberRes.json().id}/resolve`,
    { action: "ban", banMinutes: 30, note: "违规封禁" },
    postsManage,
  );
  assert.equal(banMemberRes.statusCode, 200, banMemberRes.body);

  const meRes = await f.request("GET", "/api/auth/me", undefined, other);
  assert.equal(meRes.statusCode, 200, meRes.body);
  assert.equal(meRes.json().isBanned, true);
});

test("partial favorite folder PATCH preserves isPublic when omitted", async () => {
  const createRes = await f.request(
    "POST",
    "/api/me/favorite-folders",
    { name: "公开收藏测试", isPublic: true },
    member,
  );
  assert.equal(createRes.statusCode, 201, createRes.body);
  const folder = createRes.json();
  assert.equal(folder.is_public, true);

  const patchRes = await f.request(
    "PATCH",
    `/api/me/favorite-folders/${folder.id}`,
    { name: "公开收藏改名" },
    member,
  );
  assert.equal(patchRes.statusCode, 200, patchRes.body);
  assert.equal(patchRes.json().name, "公开收藏改名");
  assert.equal(patchRes.json().is_public, true);

  const publicView = await f.request("GET", `/api/favorite-folders/${folder.id}`);
  assert.equal(publicView.statusCode, 200, publicView.body);
});

test("uploading replacement site icon and deleting site icon retires old media_assets", async () => {
  const firstUpload = await uploadMultipart("/api/admin/site-icon", f.owner);
  assert.equal(firstUpload.statusCode, 201, firstUpload.body);
  const firstRows = (
    await f.query("SELECT id FROM media_assets WHERE collection = 'site_icon'")
  ).rows;
  assert.equal(firstRows.length, 1);

  const secondUpload = await uploadMultipart("/api/admin/site-icon", f.owner);
  assert.equal(secondUpload.statusCode, 201, secondUpload.body);
  const secondRows = (
    await f.query("SELECT id FROM media_assets WHERE collection = 'site_icon'")
  ).rows;
  assert.equal(secondRows.length, 1);
  assert.notEqual(secondRows[0].id, firstRows[0].id);

  const deleteRes = await f.request(
    "DELETE",
    "/api/admin/site-icon",
    undefined,
    f.owner,
  );
  assert.equal(deleteRes.statusCode, 200, deleteRes.body);
  const remaining = (
    await f.query("SELECT id FROM media_assets WHERE collection = 'site_icon'")
  ).rows;
  assert.equal(remaining.length, 0);
});

test("a failed site icon update leaves the old icon in place without a new orphan", async () => {
  const original = await uploadMultipart("/api/admin/site-icon", f.owner);
  assert.equal(original.statusCode, 201, original.body);
  await f.query(`CREATE FUNCTION reject_icon() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN IF NEW.setting_key='site_icon_url' THEN RAISE EXCEPTION 'fixture failure'; END IF; RETURN NEW; END $$`);
  await f.query("CREATE TRIGGER reject_icon BEFORE UPDATE ON app_settings FOR EACH ROW EXECUTE FUNCTION reject_icon()");
  try {
    const failed = await uploadMultipart("/api/admin/site-icon", f.owner);
    assert.equal(failed.statusCode, 500);
    const assets = await f.query("SELECT id FROM media_assets WHERE collection='site_icon'");
    assert.deepEqual(assets.rows, [{ id: original.json().id }]);
    const site = (await f.request("GET", "/api/site")).json();
    assert.equal(site.site_icon_url, original.json().url);
    assert.deepEqual((await f.app.inject({ url: site.site_icon_url })).rawPayload, png);
  } finally {
    await f.query("DROP TRIGGER reject_icon ON app_settings");
    await f.query("DROP FUNCTION reject_icon()");
    await f.request("DELETE", "/api/admin/site-icon", undefined, f.owner);
  }
});

test("paginated search endpoint returns bounded PostFeedPage and respects page clamping", async () => {
  const token = "pagedSearchToken2026";
  for (let i = 1; i <= 25; i += 1) {
    await createPost(`${token} 帖子 ${String(i).padStart(2, "0")}`);
  }
  const page1 = await f.request(
    "GET",
    `/api/posts/search?q=${token}&page=1`,
  );
  assert.equal(page1.statusCode, 200, page1.body);
  assert.equal(page1.json().total, 25);
  assert.equal(page1.json().totalPages, 2);
  assert.equal(page1.json().page, 1);
  assert.equal(page1.json().posts.length, 20);

  const page2 = await f.request(
    "GET",
    `/api/posts/search?q=${token}&page=2`,
  );
  assert.equal(page2.statusCode, 200, page2.body);
  assert.equal(page2.json().page, 2);
  assert.equal(page2.json().posts.length, 5);

  const clamped = await f.request(
    "GET",
    `/api/posts/search?q=${token}&page=99`,
  );
  assert.equal(clamped.statusCode, 200, clamped.body);
  assert.equal(clamped.json().page, 2);
  assert.equal(clamped.json().posts.length, 5);

  const empty = await f.request("GET", "/api/posts/search?q=%20%20");
  assert.equal(empty.statusCode, 400, empty.body);
});

test("cookie-less post view bursts from the same IP are throttled while returning view_count", async () => {
  const post = await createPost("浏览量突发限流回归");
  for (let i = 0; i < 8; i += 1) {
    const res = await f.app.inject({
      method: "GET",
      url: `/api/posts/${post.id}`,
      remoteAddress: "198.51.100.77",
    });
    assert.equal(res.statusCode, 200, res.body);
    assert.ok(res.headers["set-cookie"]);
  }
  const countRow = (
    await f.query("SELECT view_count FROM posts WHERE id = $1", [post.id])
  ).rows[0];
  assert.equal(countRow.view_count, 5);
  const viewsRow = (
    await f.query("SELECT COUNT(*)::int AS c FROM post_views WHERE post_id = $1", [
      post.id,
    ])
  ).rows[0];
  assert.equal(viewsRow.c, 5);
});

test("concurrent likes toggle in pairs without changing the post view count", async () => {
  const post = await createPost("并发点赞切换测试");
  const path = `/api/posts/${post.id}/like`;
  const toggles = await Promise.all(
    Array.from({ length: 8 }, () => f.request("POST", path, undefined, f.owner)),
  );
  assert.ok(toggles.every((result) => result.statusCode === 200));
  assert.equal(toggles.filter((result) => result.json().liked).length, 4);
  const result = await f.query(
    "SELECT view_count, (SELECT count(*)::int FROM post_likes WHERE post_id=p.id) AS likes FROM posts p WHERE id=$1",
    [post.id],
  );
  assert.deepEqual(result.rows[0], { view_count: 0, likes: 0 });
});
