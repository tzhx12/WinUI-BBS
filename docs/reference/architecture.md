# 项目架构与二次开发

欢迎参与 WinUI-BBS 的二次开发或开源贡献！本页整理了仓库结构、常用开发验证命令，以及项目内必须遵守的关键工程约定。

---

## 仓库目录结构

```text
WinUI-BBS/
├── apps/
│   ├── api/                 # Fastify 5 后端 API、33+ 项 SQL 迁移与集成测试
│   │   ├── migrations/      # 按编号顺序自动执行的 PostgreSQL SQL 迁移
│   │   ├── src/             # 业务逻辑与路由（routes/）
│   │   └── tests/           # PostgreSQL 独立 schema 集成测试（182 项）
│   └── web/                 # Vue 3 + TypeScript + WinUIonWeb + Editor.js 前端
│       ├── icons/           # Segoe <-> Fluent UI System Icons 映射表
│       ├── scripts/         # 图标字体生成（build-icon-font.py）与压缩脚本
│       └── src/             # 页面（pages/）、组件（components/）与状态（site.ts）
├── docs/                    # VitePress 文档站点与传统 Markdown 说明
├── vendor/winuionweb/       # 仓库内固定的安全补丁版 WinUIonWeb 离线包
├── scripts/                 # 版本管理、打包、一键安装与托管更新脚本
└── licenses/                # 第三方开源组件许可声明
```

---

## 常用开发与验证命令

在仓库根目录执行：

| 命令 | 用途 |
| --- | --- |
| `npm ci` | 严格按锁文件安装主项目依赖 |
| `npm run dev` | 并行启动后端 API（`4000`）与前端 Vite（`5173`） |
| `npm run check` | 双端 TypeScript 检查 + 图标/组件/图片裁剪/会话回归检查 |
| `npm run build` | 构建 API 与前端生产包（含 `.br` / `.gz` 预压缩） |
| `npm run test:release` | 运行版本计划、打包与更新脚本测试 |
| `npm run test:integration -w apps/api` | 运行 PostgreSQL 集成测试（自动创建并清理隔离 schema） |
| `npm run format -w apps/web` | 使用 Prettier 格式化前端代码 |
| `npm run docs:dev` | 本地预览本 VitePress 文档站点 |
| `npm run docs:build` | 构建本 VitePress 静态文档站 |

::: tip 集成测试不污染开发库
运行 `npm run test:integration -w apps/api` 时，测试会为每个用例创建随机命名的独立 PostgreSQL schema，并在结束时自动删除。只需要确保你的测试数据库账号具备 `CREATE SCHEMA` 权限即可。
:::

---

## 核心工程约定

### 1. 固定 WinUIonWeb 与局部组件导入

- `apps/web` 锁定使用仓库内 `vendor/winuionweb/winuionweb-0.2.0-forum.4.tgz`（移除了 XAML 动态脚本求值，消除 CSP `unsafe-eval` 风险）。
- **禁止恢复全量全局注册**：所有控件必须按需局部导入，提交前 `npm run check:components -w apps/web` 会强制校验。
- 标签切换统一使用 `SelectorSwitch` + `SelectorPage`，下拉菜单使用 `WinSelect`，单选框使用 `v-model:IsChecked`。

### 2. 跨系统图标双端同步

Windows 访问者使用本机 **Segoe Fluent Icons**，非 Windows 平台自动加载本地构建的 **Fluent UI System Icons** WOFF 字体。每当你新增一个图标字符码时，必须同步维护两套映射：

1. 在 `apps/web/icons/fluent-system-icons.json` 的 `glyphs` 中补充小写十六进制 Segoe 字符码与 `@fluentui/svg-icons` 文件名的映射，例如：`"e710": "add_24_regular"`。
2. 在 `IconGlyph.vue` / `iconNames.ts` 注册业务名。
3. 重新生成字体并运行检查：

```sh
# 仅首次构建图标字体需要安装 fonttools
python -m pip install fonttools==4.58.1
npm run build:icons -w apps/web
npm run check
```

### 3. 共用图片裁剪组件 `ImageCropDialog`

新增任何需要固定比例裁剪的图片上传入口，都应复用 `apps/web/src/components/ui/ImageCropDialog.vue` 与 `apps/web/src/imageCrop.ts` 中集中维护的预设比例（头像/图标 `1:1`、首页背景 `3:1`、板块/热门背景 `8:3` 与 `16:9`），不要在页面里重复造 Canvas 裁剪轮子。

### 4. 分页 API 与向后兼容

列表分页接口（`/api/posts?page=N`、`/api/posts/search`、`/api/users/:uid?page=N`、`/api/favorite-folders/:id?page=N`、`/api/me/media?page=N` 等）均保留了旧无 `page` 参数返回数组的兼容行为；新增前端列表统一接入分页响应结构。

---

## 版本发布与 CI/CD 流程

项目采用 `dev` → `main` 双分支自动发布流水线（`.github/workflows/build.yml`），版本号遵循 SemVer：

| 操作 | GitHub Actions 产出 | 示例 |
| --- | --- | --- |
| 推送 `dev` | CI Artifacts 中的 Alpha 构建包（保留 14 天） | `1.2.0-Alpha.5939d46` |
| `dev` 合并到 `main`（版本号不变） | GitHub Pre-release（自动按集成批次递增 RC） | `1.2.0-rc.1` |
| 在 `dev` 运行 `npm run version:set -- <x.y.z>` 后合并到 `main` | 通过 Ubuntu 24.04 systemd 实装验收后发布正式 GitHub Release | `1.2.0` |

如果下一正式版不是默认次版本（如计划直接发布 `2.0.0`），可在 `dev` 运行 `npm run version:next -- 2.0.0` 提前声明目标。

---

## 开源许可与致谢

WinUI-BBS 基于 **GPL-3.0-only** 开源。核心依赖包括 WinUIonWeb、Vue 3、Vue Router、Editor.js、DOMPurify、Fastify、PostgreSQL、Vite、TypeScript、Fluent UI System Icons（MIT）以及兼容对接的 Bmoji 接口规范。
