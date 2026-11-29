import { defineConfig } from 'vitepress'

export default defineConfig({
  lang: 'zh-CN',
  title: 'WinUI-BBS',
  description: '采用 Windows 11 Fluent 设计语言的开源论坛系统使用指南与部署文档',
  base: '/WinUI-BBS/',
  cleanUrls: true,
  lastUpdated: true,

  // 排除仓库根目录与 README 引用的原有平铺文档，避免破坏既有 GitHub 相对链接
  srcExclude: [
    'configuration.md',
    'configuration.en.md',
    'security.md',
    'security.en.md',
    'releases.md',
    'release-*.md',
    'icon-compatibility.md',
    'image-cropping.md',
  ],

  head: [
    ['link', { rel: 'icon', type: 'image/png', href: '/WinUI-BBS/logo.png' }],
    ['meta', { name: 'theme-color', content: '#0078D4' }],
    ['meta', { property: 'og:type', content: 'website' }],
    ['meta', { property: 'og:title', content: 'WinUI-BBS 使用文档' }],
    [
      'meta',
      {
        property: 'og:description',
        content: '采用 WinUI 风格的开源论坛系统：图文讨论、用户空间、细粒度权限与可视化管理后台。',
      },
    ],
  ],

  themeConfig: {
    logo: '/logo.png',
    siteTitle: 'WinUI-BBS',

    nav: [
      { text: '快速开始', link: '/guide/getting-started', activeMatch: '^/guide/(what-is|getting-started)' },
      { text: '用户指南', link: '/guide/posting-and-editor', activeMatch: '^/guide/(posting|community|media|account)' },
      { text: '管理后台', link: '/admin/overview', activeMatch: '^/admin/' },
      { text: '部署与运维', link: '/deploy/installation', activeMatch: '^/deploy/' },
      {
        text: 'v1.1.0',
        items: [
          { text: '版本更新日志', link: '/reference/changelog' },
          { text: '项目架构与开发', link: '/reference/architecture' },
          { text: '安全部署清单', link: '/deploy/security' },
          {
            text: 'GitHub Releases',
            link: 'https://github.com/tzhx12/WinUI-BBS/releases',
          },
        ],
      },
    ],

    sidebar: {
      '/guide/': [
        {
          text: '开始认识',
          items: [
            { text: '什么是 WinUI-BBS', link: '/guide/what-is-winui-bbs' },
            { text: '快速上手与初始化', link: '/guide/getting-started' },
          ],
        },
        {
          text: '日常使用指南',
          items: [
            { text: '发帖、编辑器与内容玩法', link: '/guide/posting-and-editor' },
            { text: '逛社区、收藏、关注与空间', link: '/guide/community-and-space' },
            { text: '我的图片与表情包', link: '/guide/media-and-emojis' },
            { text: '账号安全与外观定制', link: '/guide/account-and-appearance' },
          ],
        },
      ],

      '/admin/': [
        {
          text: '管理后台指南',
          items: [
            { text: '后台导航与权限体系', link: '/admin/overview' },
            { text: '用户、注册、邀请码与等级', link: '/admin/users-and-registration' },
            { text: '主页装扮、板块树与内容限制', link: '/admin/categories-and-content' },
            { text: '审核、举报与内容治理', link: '/admin/moderation-and-reports' },
            { text: '图床存储、S3 与发信配置', link: '/admin/storage-and-mail' },
          ],
        },
      ],

      '/deploy/': [
        {
          text: '部署与运维',
          items: [
            { text: '生产部署与反向代理', link: '/deploy/installation' },
            { text: '安全加固指南', link: '/deploy/security' },
            { text: '系统更新、备份与排障', link: '/deploy/updates-and-backup' },
          ],
        },
      ],

      '/reference/': [
        {
          text: '开发者与版本',
          items: [
            { text: '项目架构与二次开发', link: '/reference/architecture' },
            { text: '版本更新日志', link: '/reference/changelog' },
          ],
        },
      ],
    },

    socialLinks: [{ icon: 'github', link: 'https://github.com/tzhx12/WinUI-BBS' }],

    editLink: {
      pattern: 'https://github.com/tzhx12/WinUI-BBS/edit/main/docs/:path',
      text: '在 GitHub 上改进此页',
    },

    search: {
      provider: 'local',
      options: {
        translations: {
          button: {
            buttonText: '搜索文档',
            buttonAriaLabel: '搜索文档',
          },
          modal: {
            noResultsText: '没有找到相关内容',
            resetButtonTitle: '清除搜索条件',
            displayDetails: '显示详细列表',
            footer: {
              selectText: '选择',
              navigateText: '切换',
              closeText: '关闭',
            },
          },
        },
      },
    },

    outline: {
      level: [2, 3],
      label: '本页目录',
    },

    docFooter: {
      prev: '上一篇',
      next: '下一篇',
    },

    lastUpdated: {
      text: '最后更新于',
      formatOptions: {
        dateStyle: 'medium',
        timeStyle: 'short',
      },
    },

    darkModeSwitchLabel: '外观主题',
    lightModeSwitchTitle: '切换到浅色模式',
    darkModeSwitchTitle: '切换到深色模式',
    sidebarMenuLabel: '菜单',
    returnToTopLabel: '返回顶部',

    footer: {
      message: '基于 GPL-3.0-only 开源许可发布',
      copyright: 'Copyright © 2026 WinUI-BBS Contributors',
    },
  },
})
