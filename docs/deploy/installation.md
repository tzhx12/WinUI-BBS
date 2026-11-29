# 生产部署与反向代理

WinUI-BBS 生产环境无需额外配置复杂的 Nginx 静态资源规则：内置 Fastify 服务即可直接托管构建好的前端产物（含 `.br` 与 `.gz` 预压缩协商和缓存头），你只需要在最外层放一个 **HTTPS 反向代理**（如 Nginx / Caddy）。

---

## 一键安装目录布局（Debian / Ubuntu）

通过官方一键安装脚本部署后，所有文件会井然有序地落在 `/opt/winui-bbs/` 下，便于升级、备份与回退：

```text
/opt/winui-bbs/
├── current -> releases/1.1.0   # 当前正在运行的程序版本符号链接
├── releases/                   # 各历史版本程序与生产依赖
│   └── 1.1.0/
└── shared/                     # 跨版本持久化目录（升级保留）
    ├── .env                    # 数据库连接、JWT 与加密密钥（仅 root 可读）
    ├── data/                   # 本地上传图库与 site-assets 社区装扮图
    ├── backups/                # 每次自动更新前生成的 PostgreSQL 自定义格式备份
    └── update/                 # 后台系统更新请求与执行状态
```

- **systemd 服务单元**：
  - `winui-bbs.service`：以专用非特权账号 `winui-bbs` 运行（默认开启 `ProtectSystem=strict`、`ProtectHome=true`、`PrivateTmp=true`、`NoNewPrivileges=true`）。
  - `winui-bbs-update.path` + `winui-bbs-update.service`：监听后台升级请求，由独立服务完成下载、备份、切换与健康校验。
- **离线包安装**：如果已提前下载 `winui-bbs.tar.gz`，也可以执行 `sudo bash install.sh /绝对路径/winui-bbs.tar.gz`（安装 API 生产依赖时仍需网络）。

---

## 手动源码生产构建与启动

如果你在非 Debian/Ubuntu 系统（或自管数据库/容器环境）运行，按以下步骤手动构建生产版本：

```sh
# 1. 安装锁定依赖并运行完整检查
npm ci
npm run check

# 2. 构建后端（apps/api/dist）与前端（apps/web/dist，含 .br / .gz 预压缩）
npm run build
```

配置 `apps/api/.env` 的生产关键变量：

```dotenv
NODE_ENV=production
DATABASE_URL=postgresql://winui_bbs:strong-password@127.0.0.1:5432/winui_bbs
JWT_SECRET=至少32字节以上的随机密钥
MAIL_ENCRYPTION_KEY=32字节Base64密钥
STORAGE_ENCRYPTION_KEY=可选独立32字节Base64密钥
SITE_TIMEZONE=Asia/Singapore
HOST=127.0.0.1
PORT=4000
FORUM_WEB_ROOT=/absolute/path/to/WinUI-BBS/apps/web/dist
FORUM_TRUST_PROXY=127.0.0.1,::1
```

启动服务：

```sh
npm run start -w apps/api
```

::: warning 保留完整的 `apps/web/dist`
部署前端构建产物时，请完整保留 `apps/web/dist` 中的 `.br` 和 `.gz` 预压缩文件。内置静态服务会自动根据浏览器 `Accept-Encoding` 协商压缩：带哈希的 `/assets/*` 缓存 **1 年**，而 HTML 与无哈希资源每次访问前重新验证。**切勿把 Vite 开发服务器暴露到公网。**
:::

---

## 配置 Nginx HTTPS 反向代理

公网部署时，强烈建议将 `HOST` 设为 `127.0.0.1`，由本机 Nginx 终止 HTTPS 证书并代理到 `4000` 端口。

### 1. 在 `.env` 声明受信任代理

```dotenv
# 反代与 API 在同一台服务器时：
FORUM_TRUST_PROXY=127.0.0.1,::1
```

- 如果反代位于另一台主机（如独立负载均衡器），填写该代理的实际 IP 或 CIDR，并通过防火墙禁止外部直接访问 `4000` 端口。
- 系统**默认不信任** `X-Forwarded-For` 与 `X-Forwarded-Proto`，且会主动拒绝 `true`、`*` 或全网段等不安全配置。

### 2. Nginx `server` 配置示例

```nginx
server {
    listen 80;
    listen [::]:80;
    server_name forum.example.com;
    return 301 https://$host$request_uri;
}

server {
    listen 443 ssl http2;
    listen [::]:443 ssl http2;
    server_name forum.example.com;

    ssl_certificate     /etc/letsencrypt/live/forum.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/forum.example.com/privkey.pem;

    # 允许单次发帖附带多张图片（API 单次提交上限 100 MiB，留出表单开销余量）
    client_max_body_size 110m;

    location / {
        proxy_pass http://127.0.0.1:4000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        # 用 $remote_addr 覆盖而非透传客户端伪造的 X-Forwarded-For
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

### 3. 上线自检清单

重载 Nginx 后，在浏览器打开 `https://forum.example.com/api/health` 并检查响应头：

- `/api/health` 返回 `{"status":"ok","database":"postgresql","version":"1.1.0"}`。
- 响应头包含 `Strict-Transport-Security`、`X-Content-Type-Options: nosniff`、`X-Frame-Options: DENY` 和 `Content-Security-Policy`。
- API 响应包含 `Cache-Control: no-store`。
- 记得登录后台 **站点配置 → 站点设置**，把 **站点 URL** 更新为 `https://forum.example.com`。
