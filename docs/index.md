---
layout: home

hero:
  name: WinUI-BBS
  text: WinUI 风格的现代开源社区论坛
  tagline: 基于 Vue 3、WinUIonWeb、Fastify 与 PostgreSQL 打造的现代开源论坛系统 —— 图文讨论、楼中楼、内容锁定、细粒度权限与可视化后台一应俱全。
  image:
    src: /logo.png
    alt: WinUI-BBS 图标
  actions:
    - theme: brand
      text: 快速上手
      link: /guide/getting-started
    - theme: alt
      text: 浏览使用指南
      link: /guide/what-is-winui-bbs
    - theme: alt
      text: 生产部署
      link: /deploy/installation

features:
  - icon: 🪟
    title: 原生 WinUI Fluent 体验
    details: 支持浅色 / 深色 / 跟随系统主题、12 种强调色、紧凑导航与 90%–125% 文字缩放；Windows 使用本机 Segoe Fluent Icons，非 Windows 自动加载内置 Fluent UI System Icons。
  - icon: ✍️
    title: 沉浸式块编辑器与内容玩法
    details: 内置中文 Editor.js 编辑器、浏览器 IndexedDB 本地草稿自动恢复、剧透遮罩、回复/点赞/关注后解锁的隐藏段落，以及 CC 协议版权声明实时预览。
  - icon: 💬
    title: 自然延续的社区互动
    details: 支持不回收楼层号的楼中楼评论、关注作者未读优先推荐、默认收藏夹一键拆分收藏、公开与私密收藏夹、个人空间与每日签到经验等级。
  - icon: 🛡️
    title: 细粒度用户组与分层管理后台
    details: 6 类用户组、18 项权限、临时成员关系定时到期；后台导航按当前账号权限动态呈现，每 30 秒及切回窗口自动复核权限边界。
  - icon: 🖼️
    title: 弹性图床、表情包与 S3 对象存储
    details: 支持本地与多个提供商的 S3 兼容存储桶自动切换、三种图片访问方式、95% 容量提醒与自动回收保护，以及兼容 Bmoji 的远端行内表情与社区置顶表情包。
  - icon: 🔐
    title: 现代账号安全与一键托管运维
    details: 支持 SMTP 邮箱验证、限次密码找回、TOTP 两步验证与 Cloudflare Turnstile；提供 Debian / Ubuntu 一键 systemd 安装脚本与后台可视化系统更新。
---

<HomeShowcase />

<div style="max-width: 1152px; margin: 0 auto 48px; padding: 0 24px;">

## 根据你的角色开始阅读

<div class="role-grid">
  <a class="role-card" href="./guide/posting-and-editor">
    <span class="role-card-badge">社区成员</span>
    <h3>发帖、互动与个性化</h3>
    <p>学会使用块编辑器、内容锁定、分组表情包、拆分收藏按钮、个人空间与浅/深色外观定制。</p>
    <span class="role-card-link">进入用户指南 →</span>
  </a>
  <a class="role-card" href="./admin/overview">
    <span class="role-card-badge">社区站长 / 版主</span>
    <h3>搭建板块、权限与审核</h3>
    <p>掌握 6 类用户组授权、树形板块装扮、4 级发帖审核机制、举报处理、图床 S3 存储与发信配置。</p>
    <span class="role-card-link">进入管理后台指南 →</span>
  </a>
  <a class="role-card" href="./deploy/installation">
    <span class="role-card-badge">运维 / 开发者</span>
    <h3>部署、加固与二次开发</h3>
    <p>使用一键脚本或源码部署，配置 HTTPS 反向代理、加密密钥、备份恢复，并了解前后端架构规范。</p>
    <span class="role-card-link">进入部署与架构文档 →</span>
  </a>
</div>

</div>
