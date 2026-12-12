# 什么是 WinUI-BBS

**WinUI-BBS**（当前版本 **v1.2.0**）是一个采用 **Windows 11 Fluent Design（WinUI 3）** 视觉语言的开源社区论坛系统。它不是对传统老式论坛的简单换皮，而是围绕现代 Web 技术栈与清晰的权限安全模型从零构建的轻量、完整社区解决方案。

如果你希望搭建一个**界面清爽克制、开箱即用、中文体验原生、且从个人小站到中大型社区都能稳健运行**的论坛，WinUI-BBS 正是为此而生。

## 一眼看懂社区界面

打开 WinUI-BBS，你会看到非常熟悉的 Windows 11 应用布局：

<DocScreenshot
  src="/images/community-light.png"
  alt="WinUI-BBS 社区首页布局预览"
  tag="社区首页 · 浅色模式"
  caption="清晰的四区结构：顶部标题搜索栏、左侧树形导航窗格、中央内容流与右侧个人签到/板块概览。"
/>

界面按使用习惯自然划分为四个区域：

| 区域 | 位置 | 主要功能 |
| --- | --- | --- |
| **标题栏（TitleBar）** | 顶部固定 | 左侧折叠/展开导航菜单按钮、站点图标与名称；中间实时搜索框；右侧主题切换按钮与账号菜单 |
| **导航窗格（NavigationView）** | 左侧（移动端自动变为抽屉） | 社区首页、热门讨论、树形板块列表、公开用户组、用户后台、站内通知（带未读徽标）、我的图片；底部放置“关于”和“外观设置 / 管理后台” |
| **主内容视区（Frame）** | 中央主体 | 展示板块横向卡片、排序后的帖子流、帖子详情、编辑器或后台配置面板，切换页面带柔和过渡动画 |
| **侧边信息栏** | 首页右侧（桌面端） | 个人等级与经验进度条、“每日签到”按钮、快速进入个人资料与板块帖子计数 |

::: tip 跨平台一致的图标体验
你在 Windows 上打开 WinUI-BBS 时，会直接使用系统原生的 **Segoe Fluent Icons**；而在 macOS、Linux、Android 或 iOS 上访问时，前端会在挂载前自动加载内置的 **Fluent UI System Icons** 字体文件，无需安装任何本地字体即可获得同样清晰的线条图标。
:::

## 核心能力全景

- **自然延续的图文讨论**：中文 Editor.js 块编辑器、本地 IndexedDB 防丢草稿、回复/点赞/关注解锁的隐藏段落、行内剧透、CC 协议版权声明，以及带固定楼层号的楼中楼评论。
- **有温度的用户空间与关系**：关注作者后，首页会在置顶帖之后优先推送其未读新帖；支持多收藏夹、默认收藏夹一键拆分收藏，以及可公开展示的个人空间。
- **不越界的细粒度权限**：围绕“全局管理员 / 管理组 / 普通组 / 公开组 / 临时组 / 特殊组” 6 类角色和 18 项权限拆分后台菜单，所有权限均在 API 服务端独立校验。
- **完整的治理闭环**：全站或单板块发帖审核、举报处理、作者个人回收站（默认 30 天可恢复）、管理员删除记录（独立留存可恢复）以及管理操作审计日志。
- **面向真实运维的存储与安全**：本地与多个 S3 兼容存储桶按顺序自动切换、95% 容量预警、自动回收普通图片（永不误删头像/表情/站点图标）、邮箱验证、TOTP 两步验证与 Cloudflare Turnstile 人机验证。

## 技术架构一览

WinUI-BBS 采用前后端分离的 Monorepo 架构，但生产部署时可以由同一个 Fastify 进程直接托管前端构建产物（含 Brotli / gzip 预压缩），部署简单轻巧：

<div class="arch-diagram">
  <div class="arch-layer">
    <span class="arch-layer-title">表现层 · apps/web（浏览器端）</span>
    <div class="arch-pills">
      <span class="arch-pill">Vue 3 + TypeScript</span>
      <span class="arch-pill">WinUIonWeb（固定安全补丁版）</span>
      <span class="arch-pill">Editor.js 中文块编辑器</span>
      <span class="arch-pill">DOMPurify 内容净化</span>
      <span class="arch-pill">IndexedDB 本地草稿</span>
    </div>
  </div>
  <div class="arch-arrow">↓ HTTPS / 反向代理（Nginx / Cloudflare） ↓</div>
  <div class="arch-layer">
    <span class="arch-layer-title">服务层 · apps/api（Node.js 22+）</span>
    <div class="arch-pills">
      <span class="arch-pill">Fastify 5 REST API</span>
      <span class="arch-pill">内置静态资源协商（.br / .gz）</span>
      <span class="arch-pill">JWT + TOTP + SHA-256/bcrypt</span>
      <span class="arch-pill">IP 速率限制 &amp; SSRF 防护</span>
      <span class="arch-pill">SMTP / IMAP 邮件服务</span>
    </div>
  </div>
  <div class="arch-arrow">↓ 数据持久化与媒体存储 ↓</div>
  <div class="arch-layer">
    <span class="arch-layer-title">存储层</span>
    <div class="arch-pills">
      <span class="arch-pill">PostgreSQL 17+（自动 SQL 迁移 &amp; pg_trgm 全文搜索索引）</span>
      <span class="arch-pill">本地磁盘（apps/api/data/）</span>
      <span class="arch-pill">S3 兼容对象存储（可选）</span>
    </div>
  </div>
</div>

## 接下来读什么？

- 想马上跑起一个站点？直接前往 [快速上手与初始化](/guide/getting-started)。
- 已经是社区成员，想玩转各种功能？查看 [发帖、编辑器与内容玩法](/guide/posting-and-editor)。
- 准备担任站长或版主？从 [后台导航与权限体系](/admin/overview) 开始。
