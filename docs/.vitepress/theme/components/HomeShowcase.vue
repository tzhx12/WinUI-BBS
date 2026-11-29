<script setup lang="ts">
import { computed, ref } from 'vue'
import { withBase } from 'vitepress'

const tabs = [
  {
    id: 'home',
    label: '社区首页',
    badge: '浅色模式',
    summary: '板块卡片横向浏览、关注未读优先推荐、每日签到与等级进度一目了然。',
    src: '/images/community-light.png',
    alt: 'WinUI-BBS 社区首页界面预览',
  },
  {
    id: 'discussion',
    label: '帖子与楼中楼',
    badge: '互动讨论',
    summary: '支持行内表情、点赞、拆分收藏按钮、固定楼层号与按页展开的楼中楼回复。',
    src: '/images/discussion-light.png',
    alt: 'WinUI-BBS 帖子详情与楼中楼讨论界面',
  },
  {
    id: 'editor',
    label: '发帖与表情',
    badge: '块编辑器',
    summary: '中文 Editor.js 块编辑器，内置本地草稿自动恢复、内容锁定、剧透与分组表情面板。',
    src: '/images/emoji-picker-light.png',
    alt: 'WinUI-BBS 编辑器与分组表情选择器',
  },
  {
    id: 'admin',
    label: '深色审核后台',
    badge: '深色模式',
    summary: '分层导航按权限动态呈现，审核员可查看发帖信息与来源 IP，一键通过、拒绝或封禁。',
    src: '/images/moderation-dark.png',
    alt: 'WinUI-BBS 深色主题发帖审核后台',
  },
] as const

const activeId = ref<(typeof tabs)[number]['id']>('home')
const active = computed(() => tabs.find((item) => item.id === activeId.value) ?? tabs[0])
</script>

<template>
  <section class="home-showcase">
    <div class="showcase-header">
      <div>
        <span class="showcase-kicker">界面一览</span>
        <h2>熟悉而克制的 WinUI 社区体验</h2>
      </div>
      <div class="showcase-tabs" role="tablist" aria-label="界面场景切换">
        <button
          v-for="tab in tabs"
          :key="tab.id"
          type="button"
          role="tab"
          :aria-selected="activeId === tab.id"
          class="showcase-tab"
          :class="{ active: activeId === tab.id }"
          @click="activeId = tab.id"
        >
          {{ tab.label }}
        </button>
      </div>
    </div>

    <div class="showcase-stage">
      <div class="showcase-meta">
        <span class="showcase-badge">{{ active.badge }}</span>
        <p>{{ active.summary }}</p>
      </div>
      <div class="showcase-frame">
        <img :src="withBase(active.src)" :alt="active.alt" />
      </div>
    </div>
  </section>
</template>

<style scoped>
.home-showcase {
  max-width: 1152px;
  margin: 28px auto 48px;
  padding: 28px;
  border-radius: 16px;
  border: 1px solid var(--winui-card-border);
  background: var(--vp-c-bg-soft);
}

.showcase-header {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 18px;
}

.showcase-kicker {
  display: inline-block;
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.06em;
  color: var(--vp-c-brand-1);
  margin-bottom: 4px;
}

.showcase-header h2 {
  margin: 0 !important;
  padding: 0 !important;
  border: none !important;
  font-size: 24px !important;
  line-height: 1.3 !important;
}

.showcase-tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.showcase-tab {
  padding: 7px 14px;
  border-radius: 8px;
  border: 1px solid var(--winui-card-border);
  background: var(--vp-c-bg);
  color: var(--vp-c-text-2);
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.18s ease;
}

.showcase-tab:hover {
  border-color: var(--vp-c-brand-1);
  color: var(--vp-c-text-1);
}

.showcase-tab.active {
  background: var(--vp-c-brand-1);
  border-color: var(--vp-c-brand-1);
  color: #ffffff;
}

.dark .showcase-tab.active {
  color: #0b1622;
}

.showcase-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  margin-bottom: 14px;
}

.showcase-badge {
  padding: 2px 10px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 600;
  background: var(--vp-c-brand-soft);
  color: var(--vp-c-brand-1);
}

.showcase-meta p {
  margin: 0 !important;
  font-size: 14px;
  color: var(--vp-c-text-2);
}

.showcase-frame {
  overflow: hidden;
  border-radius: 12px;
  border: 1px solid var(--winui-card-border);
  box-shadow: var(--winui-card-shadow);
  background: var(--vp-c-bg);
}

.showcase-frame img {
  display: block;
  width: 100%;
  height: auto;
  border-radius: 0;
}

@media (max-width: 640px) {
  .home-showcase {
    padding: 18px;
  }
}
</style>
