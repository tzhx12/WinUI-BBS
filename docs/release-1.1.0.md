# WinUI-BBS 1.1.0

1.1.0 聚焦后端安全与事务稳定性、搜索分页与索引加速、浏览量防刷限流以及前端移动端与暗色模式体验修复。

## 安全、事务与后端稳定性

- **移除事务内阻塞操作**：发信验证码挑战（`mail.ts`）将 SMTP 发送移出数据库事务；修改密码与关闭 TOTP 两步验证将 `bcrypt` 哈希/比对移出事务；用户注册在哈希前先检查站点注册开关。
- **举报与用户管理权限加固**：仅含 `posts.manage` 的版主处理举报时禁止封禁全局管理员或同级/上级管理组成员；管理员修改用户状态、经验与审计日志合并为单事务。
- **回复定位与通知修复**：修复楼中楼删除前序子回复后的跳楼页码偏移，以及仅指定 `parentReplyId` 回复主楼时遗漏通知主楼作者的问题。
- **路由校验、存储与负载防护**：补齐帖子/通知/收藏夹路由参数校验及 PostgreSQL `22P02`/`22003`/`23503` 错误映射；修复收藏夹部分字段 `PATCH` 重置公开状态的问题；服务监听先于 S3 启动维护以免阻塞健康检查；清理站点图标替换/删除后的孤立 `site_icon` 资产；增加正文嵌套层级与序列化大小上限。
- **打包与更新安全**：`package.mjs` / `install.sh` / `update.mjs` 规范归档权限并在解包校验中拦截特殊文件与 setuid/setgid 权限位；`build-winuionweb.mjs` 依赖安装增加 `--ignore-scripts`。

## 搜索分页、索引与浏览量防刷

- **数据库迁移 `033_search_trgm_indexes.sql`**：为 `posts` 增加由触发器维护的 `search_text` 列，在 PostgreSQL 启用 `pg_trgm` 扩展时自动创建 GIN 三元组索引（`idx_posts_search_text_trgm`）；无超级用户权限时平滑跳过扩展创建，不影响升级启动。
- **搜索分页与通配符转义**：新增 `GET /api/posts/search` 分页接口（返回 `PostFeedPage`），前端搜索结果页接入分页栏；原 `GET /api/posts?q=` 保持旧数组契约不变；`ILIKE` 搜索正确转义 `%`、`_`、`\` 并限制扫描批次。
- **浏览量热行锁与防刷优化**：去除重复访问时对 `posts` 的前置 `FOR UPDATE` 行锁，增加内存去重缓存与同 IP 无 Cookie 突发访问窗口限流，降低热点帖子写入压力。

## 前端交互、移动端与暗色模式修复

- **移动端导航与排版**：同步 `TitleBar` 汉堡按钮与 `NavigationView` 初始状态，修复 `390px` 窄屏首次点击无响应、导航后抽屉未自动收起及横向滚动条溢出问题；匹配不到侧边菜单项的页面（如用户空间）清除残留高亮。
- **暗色模式与视觉修复**：修复暗色模式下 `SelectorBar` 切换标签时胶囊背景与文字对比度异常、垂直 `InfoBar` 短报错文本末字换行，以及 Editor.js 暗色工具栏与搜索框可读性问题。
- **编辑器与会话体验**：消除离开 Editor.js 时的 `redactor dom changed` 卸载竞态警告并校验清理损坏本地草稿；`refreshUnread()` 遇活跃会话 401 自动登出；修复重复提交、文字缩放范围覆盖、剪贴板降级复制、`举报` 按钮语义化及禁用注册时的按钮文案。

## 升级说明

- **数据库迁移**：启动后自动执行迁移 `033_search_trgm_indexes.sql`。对于由旧版一键安装脚本创建的非超级用户数据库（角色 `winui_bbs` 无 `SUPERUSER` 权限），建议在升级前执行一次以下命令以启用 `pg_trgm` 索引加速（新安装脚本已自动包含）：

```sh
sudo -u postgres psql -d winui_bbs -c "CREATE EXTENSION IF NOT EXISTS pg_trgm;"
```

- **升级程序**：已有一键安装实例可在“站点设置 → 系统更新”选择 Releases 并升级；手动部署使用附件 `winui-bbs.tar.gz`。升级前请备份 PostgreSQL、完整 `apps/api/data/`、对象存储与原 `.env` 配置，并保留原 `MAIL_ENCRYPTION_KEY` / `STORAGE_ENCRYPTION_KEY`。

安装与恢复步骤见[发布与恢复指南](https://github.com/tzhx12/WinUI-BBS/blob/v1.1.0/docs/releases.md)，完整功能见[使用与配置](https://github.com/tzhx12/WinUI-BBS/blob/v1.1.0/docs/configuration.md)。
