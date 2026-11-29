# 系统更新、备份与排障

从后台一键升级到数据库安全回滚，本页为你整理了站长日常运维所需的所有实用命令与常见问题排查方案。

---

## 后台可视化一键更新（systemd 安装）

通过官方一键脚本部署的实例，可以直接在 **站点配置 → 站点设置** 页面底部的 **系统更新** 面板完成版本检查与安全升级：

<DocScreenshot
  src="/images/admin-settings-light.png"
  alt="WinUI-BBS 站点设置与系统更新面板"
  tag="站点设置 · /#/admin/settings"
  caption="在同一页面管理站点名称、站点 URL、站点图标、回收站保留天数以及可视化系统更新。"
/>

### 更新渠道与安全流程

- **Releases（推荐生产）**：仅接收经过完整 CI 与 Ubuntu systemd 验收的正式版本（如 `1.1.0`）。
- **Pre-releases**：接收正式版及 `rc` 候选发布版（`Alpha` 包仅供 CI 验证，不进入自动更新）。
- **自动更新**：默认关闭；开启后每小时按所选渠道检查更新，也可以手动点击“检查更新 / 立即更新”。

点击升级后，后台独立的 `winui-bbs-update.service` 会按严格事务步骤执行：

<div class="flow-steps">
  <div class="flow-step">
    <span class="flow-step-num">1</span>
    <strong>下载并验包</strong>
    <p>拉取新版本压缩包，校验路径安全与文件权限位（拒绝非常规文件与 setuid/setgid）。</p>
  </div>
  <div class="flow-step">
    <span class="flow-step-num">2</span>
    <strong>安装生产依赖</strong>
    <p>在独立新目录提前装好 API 生产依赖，期间现网服务不中断。</p>
  </div>
  <div class="flow-step">
    <span class="flow-step-num">3</span>
    <strong>停服并备份库</strong>
    <p>自动使用 <code>pg_dump</code> 将数据库备份至 <code>/opt/winui-bbs/shared/backups/</code>。</p>
  </div>
  <div class="flow-step">
    <span class="flow-step-num">4</span>
    <strong>切换与健康自检</strong>
    <p>原子切换 <code>current</code> 软链、启动服务并验证 <code>/api/health</code>；若失败则<strong>自动切回旧程序</strong>。</p>
  </div>
</div>

### 常用状态与日志查看命令

```sh
# 查看主服务与更新监听路径状态
sudo systemctl status winui-bbs winui-bbs-update.path

# 查看最近 80 行应用与更新日志
sudo journalctl -u winui-bbs -u winui-bbs-update.service -n 80 --no-pager
```

---

## 手动源码部署如何升级？

如果是通过 `git clone` 手动部署的站点：

1. **先做备份**：备份 PostgreSQL 数据库、整个 `apps/api/data/` 目录、`apps/api/.env`（特别是 `MAIL_ENCRYPTION_KEY` 与 `STORAGE_ENCRYPTION_KEY`）以及外部对象存储桶。
2. **拉取代码并构建**：

```sh
git pull
npm ci
npm run check
npm run build
```

3. **重启服务**：API 启动时会自动顺序执行 `apps/api/migrations/` 中尚未应用的 SQL 迁移，无需手工初始化数据库。

---

## 数据库备份与安全恢复

::: danger 切勿对正在运行写入的数据库直接覆盖恢复！
自动更新产生的数据库备份（`shared/backups/*.dump`）**不包含**上传文件与对象存储内容，请务必定期独立备份 `shared/data/` 与 `shared/.env`。
:::

当迁移异常或需要回退到某个历史备份点时，按以下顺序操作：

1. 停止应用服务：`sudo systemctl stop winui-bbs`
2. 先为当前数据库再留一份现场快照备份，以防误判。
3. 创建一个空数据库，由数据库管理员用 `pg_restore` 将 `shared/backups/` 中对应的 `.dump` 文件恢复到空库。
4. 更新 `/opt/winui-bbs/shared/.env` 中的 `DATABASE_URL` 指向新库，并确保 `/opt/winui-bbs/current` 指向与该备份匹配的程序版本目录。
5. 重新启动服务：`sudo systemctl start winui-bbs`，检查 `/api/health`。

---

## 常见问题与排障（FAQ）

### 1. 旧版一键安装升级后，上传图片/头像报“服务暂时不可用”且日志出现 `EROFS: mkdtemp '/tmp/forum-media-*'`？

这是由于早期安装脚本启用了 `ProtectSystem=strict` 但未添加独立临时目录。为 systemd 服务增加一条持久覆盖配置即可解决（后续升级会自动保留）：

```sh
sudo install -d -m 755 /etc/systemd/system/winui-bbs.service.d
printf '[Service]\nPrivateTmp=true\n' | sudo tee /etc/systemd/system/winui-bbs.service.d/30-private-tmp.conf >/dev/null
sudo systemctl daemon-reload
sudo systemctl restart winui-bbs
```

### 2. 从旧版升级到 v1.1.0 时如何启用 `pg_trgm` 全文搜索索引加速？

v1.1.0 引入了迁移 `033_search_trgm_indexes.sql`。如果数据库角色（如 `winui_bbs`）没有 `SUPERUSER` 权限，迁移会平滑跳过创建扩展而不影响启动。建议由服务器管理员提前执行一次：

```sh
sudo -u postgres psql -d winui_bbs -c "CREATE EXTENSION IF NOT EXISTS pg_trgm;"
```

（新版一键安装脚本已自动包含此步骤。）

### 3. 忘记了首次初始化的安全链接怎么办？

只要还没有创建 UID 1 管理员，重新查看服务端启动日志即可找回同一条有效链接：

```sh
sudo journalctl -u winui-bbs --no-pager | grep setupPath
```

### 4. 配置了反代，为什么登录或审核看到的来源 IP 全是 `127.0.0.1`？

请同时检查两处：
1. `apps/api/.env` 中已设置 `FORUM_TRUST_PROXY=127.0.0.1,::1`（并重启服务）。
2. Nginx 反代块中已配置 `proxy_set_header X-Forwarded-For $remote_addr;` 与 `proxy_set_header X-Forwarded-Proto $scheme;`。
