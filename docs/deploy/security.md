# 安全加固指南

WinUI-BBS 在设计阶段就将**服务端强制鉴权、安全加密存储、防暴力破解、防 XSS 与防 SSRF**作为内置默认项。上线到公网前，请逐项核对本页的安全要点。

---

## 密钥管理与持久性

| 环境变量 | 作用与加密对象 | 生成方式与注意事项 |
| --- | --- | --- |
| `JWT_SECRET` | 签发与验证登录 JWT 会话令牌 | 生产模式强制检查（≥ 32 字节且不可为示例值）；更换会使所有在线用户重新登录 |
| `MAIL_ENCRYPTION_KEY` | 使用 **AES-256-GCM** 加密保存数据库中的 SMTP/IMAP 密码、Turnstile 私钥与用户 TOTP 密钥 | 32 字节 Base64 密钥；**一旦启用切勿随意更换，备份时务必一并妥善保存** |
| `STORAGE_ENCRYPTION_KEY` | 加密保存 S3 对象存储的 Access Key / Secret Key | 可选独立 32 字节 Base64 密钥；留空时自动复用 `MAIL_ENCRYPTION_KEY` |

```sh
# 生成高强度 JWT_SECRET
node -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))"

# 生成 32 字节 Base64 加密密钥（用于 MAIL_ENCRYPTION_KEY / STORAGE_ENCRYPTION_KEY）
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"
```

---

## 速率限制与防暴力破解

敏感认证接口均按客户端 IP 独立限流（**IPv6 自动按 `/64` 网段聚合**），超出后返回 `429 Too Many Requests` 与 `Retry-After` 响应头：

| 接口场景 | 单 IP 限制 | 叠加策略 |
| --- | --- | --- |
| 登录 | `20 次 / 分钟` | 可选叠加 Cloudflare Turnstile 与 TOTP（挑战 5 分钟内最多试 5 次） |
| 注册、首次初始化 | `5 次 / 10 分钟` | 邮箱验证码输错 5 次立即失效 |
| 发信、找回密码、重置校验与提交 | `10 次 / 10 分钟` | 同邮箱 60 秒发送冷却 + 每日找回 1 次限制 |
| 修改密码 | `5 次 / 分钟` | 默认 60 秒内仅允许成功修改一次 |

::: info 多实例 / 集群部署提示
上述限流存储在单个 API 进程内存中。如果你部署了多进程或多节点实例，请在最外层统一反代或 API 网关（如 Nginx `limit_req` / Cloudflare WAF）增加共享限流与连接配额。
:::

---

## 密码存储升级与版本回退须知

- **消除 bcrypt 72 字节截断**：新建账号或修改密码时，WinUI-BBS 会先对完整 UTF-8 密码做 SHA-256，再经工作线程（最多 2 个并发线程，等待队列上限 64，满载返回 `503` 防止事件循环阻塞）做 bcrypt 加盐散列，以 `$forum-sha256$v1$` 标记存储。
- **平滑兼容旧密码**：旧版纯 bcrypt 账号仍可正常登录；如旧密码长度超过 72 字节，建议用户修改一次密码即可升级为完整字节校验。

::: danger 程序回退注意事项
- 旧版程序无法识别 `$forum-sha256$v1$` 密码标记，也不会执行 TOTP 两步验证检查。
- 如确需版本回退，必须选择**同样支持新密码格式与 TOTP 的版本**，或在停机维护期间**配套恢复升级前的数据库备份**，切勿直接用老旧程序连接已升级的数据库。
:::

---

## 内容安全、CSP 与 SSRF 防护

1. **富文本与前端安全**：
   - 帖子与回复富文本经 **DOMPurify** 严格净化，外链自动附加 `noopener noreferrer`。
   - 仓库内锁定的 `winuionweb@0.2.0-forum.4` 移除了 XAML 动态脚本求值，生产 CSP 保持**无 `unsafe-eval`、禁止内联脚本、禁止页面被 iframe 嵌入（`X-Frame-Options: DENY`）**，仅在启用 Turnstile 时放行 Cloudflare 验证所需的脚本/frame。
   - 响应头包含 `Referrer-Policy: no-referrer`，避免正文外链图片泄露站点来源路径。
2. **图片上传与文件头检查**：
   - 普通上传、发帖附件与远端表情均检验真实文件头，仅接受 `PNG`、`JPEG`、`WebP`、`GIF`。
   - 注意：`/uploads/` 地址用于公开分发媒体，不作为私密文件的访问控制层。
3. **远端表情防 SSRF 与资源上限**：
   - 远端表情 JSON 最大 `4 MiB`，每包最多 `1000` 条目、`100 MiB` 总图片体积。
   - 跨源下载及每一次 HTTP 重定向都会阻止私网、回环、链路本地及保留 IP 地址，并在连接时固定已校验的 DNS 解析结果（仅管理员明确配置的 API 同源允许访问自托管私网服务）。

---

## 依赖审计与漏洞报告

定期使用官方 npm registry 执行安全审计（部分镜像站不提供审计接口）：

```sh
npm audit --registry=https://registry.npmjs.org
```

::: warning 切勿盲目执行 `npm audit fix --force`
根目录 `package.json` 已通过 `overrides` 锁定修复版 `glob`。请勿使用 `npm audit fix --force` 自动降级 Fastify 插件。如发现安全漏洞，请私下联系项目维护者并提供受影响版本与最小复现步骤，**切勿在公开 Issue 或截图中泄露密钥、Token 或真实用户数据**。
:::
