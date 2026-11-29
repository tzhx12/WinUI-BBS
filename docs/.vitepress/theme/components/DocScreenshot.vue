<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import { withBase } from 'vitepress'

const props = withDefaults(
  defineProps<{
    src: string
    alt: string
    caption?: string
    tag?: string
    compact?: boolean
  }>(),
  {
    caption: '',
    tag: '',
    compact: false,
  },
)

const resolvedSrc = computed(() => withBase(props.src))
const open = ref(false)

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') close()
}

function show() {
  open.value = true
  if (typeof window !== 'undefined') window.addEventListener('keydown', onKeydown)
}

function close() {
  open.value = false
  if (typeof window !== 'undefined') window.removeEventListener('keydown', onKeydown)
}

onBeforeUnmount(() => {
  if (typeof window !== 'undefined') window.removeEventListener('keydown', onKeydown)
})
</script>

<template>
  <figure class="doc-shot" :class="{ compact }">
    <div class="doc-shot-frame" role="button" tabindex="0" :aria-label="`放大查看：${alt}`" @click="show" @keydown.enter.prevent="show" @keydown.space.prevent="show">
      <div class="doc-shot-bar">
        <span class="doc-shot-dots" aria-hidden="true">
          <i />
          <i />
          <i />
        </span>
        <span v-if="tag" class="doc-shot-tag">{{ tag }}</span>
        <span class="doc-shot-hint">点击放大</span>
      </div>
      <img :src="resolvedSrc" :alt="alt" loading="lazy" />
    </div>
    <figcaption v-if="caption">{{ caption }}</figcaption>

    <Teleport to="body">
      <div v-if="open" class="doc-shot-lightbox" role="dialog" aria-modal="true" :aria-label="alt" @click="close">
        <button class="doc-shot-close" type="button" aria-label="关闭预览" @click.stop="close">×</button>
        <img :src="resolvedSrc" :alt="alt" @click.stop />
        <p v-if="caption" class="doc-shot-lightbox-caption" @click.stop>{{ caption }}</p>
      </div>
    </Teleport>
  </figure>
</template>

<style scoped>
.doc-shot {
  margin: 22px 0;
}

.doc-shot.compact {
  max-width: 440px;
  margin-left: auto;
  margin-right: auto;
}

.doc-shot-frame {
  overflow: hidden;
  border-radius: 12px;
  border: 1px solid var(--winui-card-border);
  background: var(--vp-c-bg-soft);
  box-shadow: var(--winui-card-shadow);
  cursor: zoom-in;
  transition: transform 0.2s ease, border-color 0.2s ease;
}

.doc-shot-frame:hover {
  transform: translateY(-1px);
  border-color: var(--vp-c-brand-1);
}

.doc-shot-bar {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 12px;
  border-bottom: 1px solid var(--winui-card-border);
  background: var(--vp-c-bg-elv);
  font-size: 12px;
  color: var(--vp-c-text-2);
}

.doc-shot-dots {
  display: inline-flex;
  gap: 5px;
}

.doc-shot-dots i {
  display: block;
  width: 8px;
  height: 8px;
  border-radius: 999px;
  background: var(--vp-c-divider);
}

.doc-shot-tag {
  font-weight: 600;
  color: var(--vp-c-text-1);
}

.doc-shot-hint {
  margin-left: auto;
  font-size: 11px;
  color: var(--vp-c-text-3);
}

.doc-shot-frame img {
  display: block;
  width: 100%;
  height: auto;
  border-radius: 0;
}

.doc-shot figcaption {
  margin-top: 10px;
  text-align: center;
  font-size: 13px;
  line-height: 1.5;
  color: var(--vp-c-text-2);
}

.doc-shot-lightbox {
  position: fixed;
  inset: 0;
  z-index: 9999;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 14px;
  padding: 28px;
  background: rgba(10, 14, 20, 0.86);
  backdrop-filter: blur(8px);
  cursor: zoom-out;
}

.doc-shot-lightbox img {
  max-width: min(94vw, 1440px);
  max-height: 82vh;
  border-radius: 10px;
  box-shadow: 0 24px 60px rgba(0, 0, 0, 0.55);
  cursor: default;
}

.doc-shot-lightbox-caption {
  max-width: 780px;
  margin: 0;
  text-align: center;
  font-size: 14px;
  color: rgba(255, 255, 255, 0.9);
  cursor: default;
}

.doc-shot-close {
  position: fixed;
  top: 18px;
  right: 22px;
  width: 40px;
  height: 40px;
  border: 1px solid rgba(255, 255, 255, 0.25);
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.12);
  color: #ffffff;
  font-size: 24px;
  line-height: 1;
  cursor: pointer;
}

.doc-shot-close:hover {
  background: rgba(255, 255, 255, 0.24);
}
</style>
