import DefaultTheme from 'vitepress/theme'
import type { Theme } from 'vitepress'
import DocScreenshot from './components/DocScreenshot.vue'
import HomeShowcase from './components/HomeShowcase.vue'
import './style.css'

export default {
  extends: DefaultTheme,
  enhanceApp({ app }) {
    app.component('DocScreenshot', DocScreenshot)
    app.component('HomeShowcase', HomeShowcase)
  },
} satisfies Theme
