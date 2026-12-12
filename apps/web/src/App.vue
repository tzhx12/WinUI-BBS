<script setup lang="ts">
import {
  computed,
  defineAsyncComponent,
  h,
  nextTick,
  onMounted,
  onBeforeUnmount,
  provide,
  ref,
  shallowReactive,
  watch,
  type Component,
} from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  Frame,
  InfoBar,
  ImageIcon,
  NavigationView,
  ProgressRing,
  TitleBar,
  xamlNameScopeKey,
  xamlScopeKey,
} from 'winuionweb'
import { api } from './api'
import { categoryPath } from './utils'
import { adminNavigationGroups, adminSections, createSite, siteKey } from './site'
import type { Category, User } from './types'
import HeaderSearch from './components/HeaderSearch.vue'
import HeaderAccount from './components/HeaderAccount.vue'
import EmptyState from './components/ui/EmptyState.vue'
import WinButton from './components/ui/WinButton.vue'
import WinDialog from './components/ui/WinDialog.vue'
import { useNavigationItems, type NavigationItem } from './composables/useNavigationItems'

const site = createSite()
const AuthDialog = defineAsyncComponent(() => import('./components/AuthDialog.vue'))
const SetupView = defineAsyncComponent(() => import('./components/SetupView.vue'))
const TitleBarLeftHeader = TitleBar.LeftHeader
const TitleBarContent = TitleBar.Content
const TitleBarRightHeader = TitleBar.RightHeader
provide(siteKey, site)
provide(xamlScopeKey, {})
provide(xamlNameScopeKey, shallowReactive({}))
const router = useRouter()
const route = useRoute()
const mode = ref<'loading' | 'ready' | 'setup' | 'pending' | 'error'>('loading')
const error = ref('')
const frame = ref<InstanceType<typeof Frame> | null>(null)
const paneOpen = ref(
  typeof window === 'undefined' ? true : window.innerWidth >= 1080 && !site.compactNavigation.value,
)
function togglePane() {
  paneOpen.value = !paneOpen.value
}
const isAdmin = computed(() => route.path.startsWith('/admin/'))
const permittedSections = computed(() =>
  site.user.value?.isBanned
    ? []
    : adminSections.filter((item) => site.user.value?.permissions?.includes(item.permission)),
)
const canAccess = computed(
  () => !isAdmin.value || permittedSections.value.some((item) => route.path === `/admin/${item.id}`),
)
const selectedNavigation = computed(() =>
  route.path.startsWith('/account/')
    ? '/account'
    : route.params.categorySlug
      ? categoryPath({ slug: String(route.params.categorySlug) })
      : route.path.startsWith('/post/') || route.path === '/compose' || route.path === '/search'
        ? '/home'
        : route.path,
)
function hasNavigationTag(items: NavigationItem[], tag: string): boolean {
  return items.some((item) => item.Tag === tag || (item.MenuItems && hasNavigationTag(item.MenuItems, tag)))
}

const categoryNavigation = computed(() => {
  const children = new Map<string | null, Category[]>()
  for (const item of site.categories.value) {
    const siblings = children.get(item.parent_id) ?? []
    siblings.push(item)
    children.set(item.parent_id, siblings)
  }
  // The categories API already orders siblings by sort_order and name.
  function items(parent: string | null): NavigationItem[] {
    return (children.get(parent) ?? []).map((item) => ({
      Tag: categoryPath(item),
      Content: item.name,
      Icon: item.icon_image_url
        ? h(ImageIcon, { Source: item.icon_image_url, Width: 20, Height: 20 })
        : item.icon_glyph,
      MenuItems: items(item.id),
      InfoBadge:
        item.show_notification && Number(item.post_count) ? { Value: Number(item.post_count) } : null,
    }))
  }
  return items(null)
})

const menuItems = useNavigationItems(() =>
  isAdmin.value
    ? [
        ...permittedSections.value
          .filter((item) => item.id === 'overview')
          .map((item) => ({ Tag: `/admin/${item.id}`, Content: item.label, Icon: item.icon })),
        ...adminNavigationGroups.flatMap((group) => {
          const children = group.sections.flatMap((id) => {
            const item = permittedSections.value.find((section) => section.id === id)
            return item ? [{ Tag: `/admin/${item.id}`, Content: item.label, Icon: item.icon }] : []
          })
          return children.length
            ? [
                {
                  Tag: `admin-group:${group.id}`,
                  Content: group.label,
                  Icon: group.icon,
                  SelectsOnInvoked: false,
                  MenuItems: children,
                },
              ]
            : []
        }),
      ]
    : [
        { Tag: '/home', Content: '社区首页', Icon: '\ue80f' },
        { Tag: '/popular', Content: '热门讨论', Icon: '\uecad' },
        { Type: 'Header', Content: '板块' },
        ...categoryNavigation.value,
        { Type: 'Separator' },
        { Tag: '/groups', Content: '公开用户组', Icon: '\ue716' },
        ...(site.user.value ? [{ Tag: '/account', Content: '用户后台', Icon: '\ue77b' }] : []),
        ...(site.user.value
          ? [
              {
                Tag: '/notifications',
                Content: '站内通知',
                Icon: '\ue715',
                InfoBadge: site.unreadCount.value ? { Value: site.unreadCount.value } : null,
              },
            ]
          : []),
        ...(site.user.value?.isBanned || site.user.value?.permissions?.includes('media.use')
          ? [{ Tag: '/my-images', Content: '我的图片', Icon: '\ue8b9' }]
          : []),
      ],
)

const footerItems = useNavigationItems(() => [
  { Tag: '/about', Content: '关于', Icon: '\ue946' },
  ...(isAdmin.value
    ? [{ Tag: '/home', Content: '返回社区', Icon: '\ue72b' }]
    : permittedSections.value.length
      ? [{ Tag: `/admin/${permittedSections.value[0]!.id}`, Content: '管理后台', Icon: '\ue713' }]
      : []),
  ...(permittedSections.value.some((item) => item.id === 'appearance')
    ? []
    : [{ Tag: '/appearance', Content: '外观设置', Icon: '\ue771' }]),
])
const matchedSelectedNavigation = computed(() => {
  const tag = selectedNavigation.value
  return hasNavigationTag(menuItems.value, tag) || hasNavigationTag(footerItems.value, tag) ? tag : null
})

function closeMobilePane() {
  if (window.innerWidth < 640) paneOpen.value = false
}

function navigate(_sender: unknown, args: { InvokedItemContainer: { Tag: string } }) {
  if (args.InvokedItemContainer.Tag.startsWith('admin-group:')) return
  closeMobilePane()
  void router.push(args.InvokedItemContainer.Tag)
}

async function initialize() {
  mode.value = 'loading'
  error.value = ''
  try {
    const status = await api<{ required: boolean; allowed: boolean }>('/api/setup/status', {
      headers: route.params.setupToken ? { 'x-setup-token': String(route.params.setupToken) } : undefined,
    })
    if (status.required) {
      mode.value = status.allowed ? 'setup' : 'pending'
      return
    }
    await site.load()
    if (route.params.setupToken) await router.replace('/home')
    mode.value = 'ready'
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : '无法连接论坛服务'
    mode.value = 'error'
  }
}

async function setupComplete(value: { token: string; user: User }) {
  try {
    await site.authenticate(value)
    await site.load()
    await router.replace('/home')
    mode.value = 'ready'
  } catch {
    error.value = '管理员已创建，但加载社区失败，请点击重新连接'
    mode.value = 'error'
  }
}

async function renderPage() {
  if (mode.value !== 'ready' || !canAccess.value) return
  if (route.params.setupToken) {
    await router.replace('/home')
    return
  }
  const slug = route.params.categorySlug
  if (slug && !route.params.id && !site.categories.value.some((item) => item.slug === slug)) {
    const legacy = site.categories.value.find((item) => item.id === slug)
    if (legacy) {
      await router.replace({ path: categoryPath(legacy), query: route.query })
      return
    }
  }
  await nextTick()
  const component = route.matched.at(-1)?.components?.default as Component | undefined
  if (component && frame.value)
    frame.value.NavigateToType(
      component,
      {
        path: route.path,
        id: route.params.id,
        categorySlug: route.params.categorySlug,
        query: { ...route.query },
      },
      {
        IsNavigationStackEnabled: false,
        TransitionInfoOverride: {
          Type:
            route.path.includes('/post/') || route.path.startsWith('/account/')
              ? 'DrillInNavigationTransitionInfo'
              : 'EntranceNavigationTransitionInfo',
        },
      },
    )
}

watch([mode, () => route.fullPath, canAccess], renderPage, { flush: 'post' })
watch(() => route.fullPath, closeMobilePane)
watch(
  () => route.path,
  (path) => {
    if (mode.value === 'pending' || mode.value === 'setup') void initialize()
    if (path === '/reset-password') site.authOpen.value = false
  },
)
onMounted(initialize)
const removeAdminGuard = router.beforeEach(async (to) => {
  if (mode.value !== 'ready' || !to.path.startsWith('/admin/')) return
  try {
    await site.refreshUser(false)
  } catch {
    site.notify('无法验证管理权限，请稍后重试')
    return false
  }
})
function refreshSession() {
  if (mode.value !== 'ready') return
  void (isAdmin.value ? site.refreshUser() : site.refreshUnread()).catch(() => {})
}
function refreshVisibleSession() {
  if (!document.hidden) refreshSession()
}
document.addEventListener('visibilitychange', refreshVisibleSession)
const unreadTimer = setInterval(refreshVisibleSession, 30_000)
onBeforeUnmount(() => {
  clearInterval(unreadTimer)
  removeAdminGuard()
  document.removeEventListener('visibilitychange', refreshVisibleSession)
})
</script>

<template>
  <div id="forum-root" class="forum-app">
    <TitleBar
      class="app-titlebar"
      :Height="48"
      :Title="site.settings.title"
      :Subtitle="isAdmin ? '管理后台' : '社区'"
      :IsPaneToggleButtonVisible="mode === 'ready'"
      :IsPaneOpen="paneOpen"
      :PaneToggleRequested="togglePane"
    >
      <TitleBarLeftHeader
        ><img :src="site.settings.icon || '/brand-mark.png'" class="site-mark" alt=""
      /></TitleBarLeftHeader>
      <TitleBarContent v-if="mode === 'ready'"><HeaderSearch /></TitleBarContent>
      <TitleBarRightHeader><HeaderAccount /></TitleBarRightHeader>
    </TitleBar>

    <SetupView
      v-if="mode === 'setup'"
      :setup-token="String(route.params.setupToken)"
      @complete="setupComplete"
    />
    <div v-else-if="mode === 'pending'" class="app-status">
      <EmptyState title="社区正在准备中" description="请等待管理员完成初始化。" icon="shield" />
    </div>
    <div v-else-if="mode === 'loading'" class="app-status">
      <ProgressRing :IsActive="true" :Width="40" :Height="40" />
      <p>正在连接社区</p>
    </div>
    <div v-else-if="mode === 'error'" class="app-status">
      <EmptyState title="无法连接论坛" :description="error" icon="shield"
        ><WinButton label="重新连接" icon="refresh" @click="initialize"
      /></EmptyState>
    </div>

    <NavigationView
      v-else
      v-model:IsPaneOpen="paneOpen"
      class="app-navigation"
      :IsPaneToggleButtonVisible="false"
      :PaneDisplayMode="site.compactNavigation.value ? 'LeftCompact' : 'Auto'"
      :OpenPaneLength="248"
      :ExpandedModeThresholdWidth="1080"
      :CompactModeThresholdWidth="640"
      :MenuItemsSource="menuItems"
      :FooterMenuItemsSource="footerItems"
      :SelectedItem="matchedSelectedNavigation"
      :IsSettingsVisible="false"
      IsBackButtonVisible="Collapsed"
      :AlwaysShowHeader="false"
      :PaneTitle="isAdmin ? '管理后台' : '导航'"
      @ItemInvoked="navigate"
    >
      <Frame v-if="canAccess" ref="frame" class="app-frame" :IsNavigationStackEnabled="false" />
      <EmptyState v-else :title="site.user.value ? '没有访问权限' : '登录后访问管理后台'" icon="lock">
        <WinButton v-if="!site.user.value" label="登录" accent @click="site.authOpen.value = true" />
        <WinButton label="返回社区" @click="router.push('/home')" />
      </EmptyState>
    </NavigationView>

    <AuthDialog v-model:open="site.authOpen.value" @authenticated="site.authenticate" />
    <WinDialog
      v-model:open="site.confirmation.open"
      :title="site.confirmation.title"
      :primary="site.confirmation.action"
      @primary="site.finishConfirmation(true)"
      @closed="site.finishConfirmation(false)"
    >
      <p>{{ site.confirmation.message }}</p>
    </WinDialog>
    <Transition name="notification"
      ><div v-if="site.notification.value" class="notification" role="status">
        <InfoBar
          :IsOpen="true"
          Severity="Success"
          :Message="site.notification.value"
          :IsClosable="false"
        /></div
    ></Transition>
  </div>
</template>
