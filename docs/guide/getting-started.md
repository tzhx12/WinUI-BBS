# 快速上手与初始化

只需几分钟，你就可以拥有一个完整运行的 WinUI-BBS 论坛。根据你的使用场景，选择以下两种方式之一开始：

- **方式一（推荐服务器部署）**：在 Debian / Ubuntu 服务器上运行一键安装脚本，自动配置 Node.js、PostgreSQL、systemd 托管服务和后台一键更新。
- **方式二（适合本地体验 / 开发）**：克隆源码，在 Windows / macOS / Linux 上启动本地前后端开发服务。

---

## 方式一：Linux 服务器一键安装

支持使用 `systemd` 的 **Debian 12 / 13** 或 **Ubuntu 22.04 / 24.04**（支持 `x64` 与 `arm64` 架构）：

```sh
curl -fsSL https://github.com/tzhx12/WinUI-BBS/releases/latest/download/install.sh -o /tmp/winui-bbs-install.sh \
  && sudo bash /tmp/winui-bbs-install.sh
```

脚本会自动完成以下工作：

<div class="flow-steps">
  <div class="flow-step">
    <span class="flow-step-num">1</span>
    <strong>准备运行环境</strong>
    <p>自动检测并安装 Node.js 22.12+ 与 PostgreSQL 17，并尝试启用 <code>pg_trgm</code> 搜索加速扩展。</p>
  </div>
  <div class="flow-step">
    <span class="flow-step-num">2</span>
    <strong>创建隔离库与密钥</strong>
    <p>创建专用数据库 <code>winui_bbs</code>、非特权系统账号 <code>winui-bbs</code>，并生成高强度随机 JWT 与加密密钥。</p>
  </div>
  <div class="flow-step">
    <span class="flow-step-num">3</span>
    <strong>配置守护与更新服务</strong>
    <p>部署 <code>winui-bbs.service</code> 与独立更新服务 <code>winui-bbs-update.path</code>，配置开机自启。</p>
  </div>
  <div class="flow-step">
    <span class="flow-step-num">4</span>
    <strong>输出安全初始化地址</strong>
    <p>服务健康启动后，终端会打印一个带随机 64 位令牌的专属“首次安装”链接。</p>
  </div>
</div>

安装完成后，终端末尾会输出类似下面的一行提示：

```text
WinUI-BBS 1.1.0 installed. Administrator setup: http://YOUR_SERVER_IP:4000/#/setup/8f3a...（64位随机令牌）
```

::: warning 公网部署请尽快配置 HTTPS 反向代理
默认监听在 `4000` 端口。完成初始化前后，请务必按 [生产部署与反向代理](/deploy/installation) 配置域名、HTTPS（如 Nginx + Let's Encrypt）与 `FORUM_TRUST_PROXY`，不要长期裸奔 HTTP 访问。
:::

---

## 方式二：本地从源码运行

如果你想在本机试用、定制样式或参与开发，请先准备好：

- **Node.js 22.12+**
- **PostgreSQL 17+**（并创建一个空数据库，例如 `forum`）

### 1. 获取源码并安装依赖

```sh
git clone https://github.com/tzhx12/WinUI-BBS.git
cd WinUI-BBS
npm ci
```

### 2. 配置环境变量

将 `apps/api/.env.example` 复制为 `apps/api/.env`：

```sh
cp apps/api/.env.example apps/api/.env
```

打开 `apps/api/.env`，至少填写 `DATABASE_URL` 和随机生成的 `JWT_SECRET`（示例默认值会被程序拒绝启动）：

```dotenv
DATABASE_URL=postgresql://forum:your-password@127.0.0.1:5432/forum
JWT_SECRET=替换为下面命令生成的随机密钥
SITE_TIMEZONE=Asia/Singapore
WEB_ORIGIN=http://localhost:5173
PORT=4000
# 如需启用发信、TOTP 两步验证、Turnstile 或 S3，还需生成并固定保存以下密钥：
MAIL_ENCRYPTION_KEY=替换为32字节Base64密钥
```

使用 Node.js 一行命令生成安全密钥：

```sh
# 生成 JWT_SECRET
node -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))"

# 生成 MAIL_ENCRYPTION_KEY（32 字节 Base64）
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"
```

### 3. 启动前后端开发服务

```sh
npm run dev
```

启动时 API 会自动按顺序执行 `apps/api/migrations/` 下的全部 SQL 迁移。成功后：

- **前端开发地址**：`http://127.0.0.1:5173/`
- **后端 API 地址**：`http://127.0.0.1:4000/`（健康检查：`/api/health`）

在控制台的 API 启动日志中，找到包含 `setupPath` / `setupUrl` 的那一行，将路径拼到前端地址后（例如 `http://127.0.0.1:5173/#/setup/<64位令牌>`）即可打开初始化界面。

---

## 首次安装：创建首位管理员（UID 1）

::: info 为什么直接打开首页只显示“社区正在准备中”？
这是 WinUI-BBS 的一项**安全设计**：未完成初始化时，公开首页不会暴露任何管理员创建表单，防止陌生人抢注站长账号。只有持有服务端启动日志里那串 64 位随机令牌的站点所有者，才能打开初始化页面。
:::

在浏览器打开完整的安全初始化链接，你会看到管理员创建页面：

<DocScreenshot
  src="/images/setup-admin-light.png"
  alt="WinUI-BBS 首次安装创建管理员页面"
  tag="首次初始化 · /#/setup/:token"
  caption="输入用户名、昵称、邮箱和强密码后，即可创建拥有永久最高权限的 UID 1 站点管理员。"
/>

填写信息并提交后：

1. 系统会创建 **UID 1** 账号，并自动将其加入唯一的 **全局管理员用户组**。
2. 该一次性安装入口会**立即永久失效**，随后自动跳转至社区首页。
3. 如果初始化还没做完就关掉了终端，不要慌——重启服务或查看日志即可找回同一条有效入口：

```sh
# Linux systemd 安装查看日志找回入口
sudo journalctl -u winui-bbs --no-pager | grep setupPath
```

## 初始化后建议立刻做的 4 件事

完成建站后，点击左下角 **管理后台**，推荐顺手完成下面四项基础配置：

1. **站点设置 → 站点 URL**：填写你的真实访问域名（例如 `https://forum.example.com`），否则找回密码邮件、复制邀请链接和复制图片链接会缺少正确域名。
2. **主页设置 & 板块结构**：按社区主题调整首页标题说明、上传 3:1 首页头图，创建适合你的板块树。
3. **注册管理**：决定站点是“开放注册”、“仅邀请码注册”还是“关闭注册”。
4. **发信设置 & 安全**：如需邮箱验证或找回密码，先配置 SMTP 发信并发送测试邮件；公网环境建议开启 Cloudflare Turnstile 与两步验证。
