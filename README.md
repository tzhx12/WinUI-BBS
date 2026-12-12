# WinUI-BBS

简体中文 | [English](README.en.md)

[![版本 1.2.0](https://img.shields.io/badge/version-1.2.0-0078D4)](package.json)
[![使用文档](https://img.shields.io/badge/docs-VitePress-0067C0)](https://tzhx12.github.io/WinUI-BBS/)
[![GPL-3.0-only](https://img.shields.io/badge/license-GPL--3.0--only-2d7d46)](LICENSE)

一个采用 **WinUI 风格**的开源论坛系统。项目使用 Vue 3、WinUIonWeb、Fastify 和 PostgreSQL，提供图文讨论、用户空间、细粒度权限和可视化管理后台。界面默认使用简体中文。

[在线使用文档](https://tzhx12.github.io/WinUI-BBS/) · [GitHub 仓库](https://github.com/tzhx12/WinUI-BBS) · [报告问题](https://github.com/tzhx12/WinUI-BBS/issues) · [使用与配置](docs/configuration.md)

公网部署前请阅读[安全部署](docs/security.md)，配置随机密钥、HTTPS 与可信代理。

[1.2.0 更新说明](docs/release-1.2.0.md)

## 功能

### 社区讨论

支持中文块编辑器、图片和表情、草稿恢复、楼中楼评论，以及回复、点赞或关注后解锁的内容。用户可以点赞、收藏和关注作者，首页优先展示关注作者的未读帖子。

### 用户空间与权限

用户可以维护个人资料、头像、关注列表和收藏夹，并公开自己的空间。空间帖子按站点设置分页，支持页码跳转和浏览器返回。树形板块、阅读等级、发帖等级、用户组和临时成员关系共同控制内容访问。管理权限按功能拆分，后台菜单会按当前账号权限显示。

### 内容审核与管理

管理员可以配置全站或板块审核，按用户组设置免审或强制审核，并处理通过、拒绝和封禁。社区提供邀请码、签到经验、等级头衔、站内通知和回收站，并记录管理操作。

### 图床、表情与存储

用户和管理员可以管理图片、个人表情包、社区表情包和站点图标。远端表情支持搜索、预览、静态/GIF 导入和行内插入。

支持本地存储和多个提供商的 S3 兼容存储桶。可逐桶测试连接、调整写入顺序和访问方式，分别监控容量、自动切换和接收空间提醒。表情包、头像和站点图标受回收保护；容量配额、存储优先级和回收批次可在后台配置。远端表情下载与图库写入分开处理，慢速下载不会一直占用普通上传所需的存储写锁。

### 外观与跨系统界面

支持浅色/深色主题、强调色、紧凑导航、文字缩放和响应式布局。Windows 使用系统 Segoe Fluent Icons，其他系统使用项目内置的 Fluent UI System Icons。

### 邮件与账号安全

支持 SMTP 发信、注册邮箱验证、限次找回密码、邮箱验证改密、TOTP 两步登录和 Cloudflare Turnstile 人机验证。邮件、验证器密钥及对象存储凭据使用服务端密钥加密保存。

## 界面预览

![WinUI-BBS 社区首页，使用独立演示数据](docs/images/community-light.png)

<details>
<summary>查看讨论、表情包和管理后台</summary>

![帖子与楼中楼讨论](docs/images/discussion-light.png)

![分组表情选择器](docs/images/emoji-picker-light.png)

![个人表情包](docs/images/emoji-packs-light.png)

![深色主题的发帖审核后台](docs/images/moderation-dark.png)

</details>

## 快速开始

### 一键安装正式版

在使用 systemd 的 Debian 12/13 或 Ubuntu 22.04/24.04 服务器上运行（支持 x64、arm64）：

```sh
curl -fsSL https://github.com/tzhx12/WinUI-BBS/releases/latest/download/install.sh -o /tmp/winui-bbs-install.sh && sudo bash /tmp/winui-bbs-install.sh
```

脚本安装 Node.js、PostgreSQL 和最新正式版，配置开机启动。完成后使用脚本输出的完整安全入口创建管理员；公网部署请配置域名、HTTPS 反向代理和访问规则。后台“站点设置 → 系统更新”可检查更新、选择 Releases / Pre-releases 渠道及启用自动更新。自动更新默认关闭。

### 从源码运行

需要 **Node.js 22.12+**、**PostgreSQL 17+**，以及一个供应用使用的数据库和账号。

```sh
git clone https://github.com/tzhx12/WinUI-BBS.git
cd WinUI-BBS
npm ci
```

复制 [apps/api/.env.example](apps/api/.env.example) 为 `apps/api/.env`，至少填写数据库连接和 JWT 密钥：

```dotenv
DATABASE_URL=postgresql://forum:your-password@127.0.0.1:5432/forum
JWT_SECRET=replace-with-a-long-random-secret
```

用 `node -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))"` 生成并替换 JWT 密钥；示例值不能用于启动。

启动开发服务：

```sh
npm run dev
```

使用 API 启动日志中的完整安全入口创建首位管理员，普通首页不显示创建入口。创建后打开 <http://127.0.0.1:5173/>；API 默认监听 <http://127.0.0.1:4000/>。API 启动时会自动执行尚未应用的 SQL 迁移。

## 开发

| 命令                                   | 用途                     |
| -------------------------------------- | ------------------------ |
| `npm run dev`                          | 同时启动前后端开发服务   |
| `npm run check`                        | 检查类型和图标映射       |
| `npm run build`                        | 构建前后端               |
| `npm run version:set -- 0.6.0`         | 设置下次正式发布版本     |
| `npm run test:integration -w apps/api` | 运行 PostgreSQL 集成测试 |
| `npm run format -w apps/web`           | 格式化前端代码           |

集成测试会创建并清理独立数据库 schema，测试账号需要具备创建 schema 的权限。上传文件保存在 `apps/api/data/uploads/`；环境文件、上传文件和构建产物均已忽略。

项目结构：

```text
apps/web/    Vue、WinUIonWeb、Editor.js 前端
apps/api/    Fastify API、SQL 迁移和集成测试
docs/        使用说明和界面截图
licenses/    第三方许可与声明
```

前端按路由加载页面；生产构建同时生成 Brotli/gzip 资源。通过 `FORUM_WEB_ROOT` 使用内置静态服务时，部署完整的 `apps/web/dist`，保留 `.br`、`.gz` 文件。带哈希的资源长期缓存，HTML 使用前重新验证。

详细的权限、审核、媒体限额、存储策略和[生产部署与性能](docs/configuration.md#生产部署与性能)说明见[使用与配置](docs/configuration.md)。

## 开源致谢

感谢 [WinUIonWeb](https://github.com/Furry-Xiyi/WinUIonWeb)、[Vue](https://vuejs.org/)、[Vue Router](https://router.vuejs.org/)、[Editor.js](https://github.com/codex-team/editor.js)、[DOMPurify](https://github.com/cure53/DOMPurify)、[Fastify](https://fastify.dev/)、[PostgreSQL](https://www.postgresql.org/)、[Vite](https://vite.dev/) 和 [TypeScript](https://www.typescriptlang.org/)。

非 Windows 图标来自 MIT 许可的 [Fluent UI System Icons](https://github.com/microsoft/fluentui-system-icons)。远端表情功能参考并对接 [Bmoji](https://github.com/SomeOvO/Bmoji) 的兼容接口。完整许可信息见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

## 参与项目

欢迎通过 [Issues](https://github.com/tzhx12/WinUI-BBS/issues) 反馈问题、提出建议或提交 Pull Request。请附上复现步骤、运行环境和相关日志。

## 开源许可

WinUI-BBS 采用 **GPL-3.0-only**，详见 [LICENSE](LICENSE)。第三方组件遵循各自的许可条款。
