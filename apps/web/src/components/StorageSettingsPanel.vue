<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, watch } from 'vue'
import { NumberBox, PasswordBox, TextBox, ToggleSwitch } from 'winuionweb'
import { api } from '../api'
import { useSite } from '../site'
import { useResource } from '../composables/useResource'
import type { DiskInventory, StorageBucket, StorageOverview } from '../types/admin'
import { formatBytes } from '../utils'
import ResourceState from './ui/ResourceState.vue'
import WinButton from './ui/WinButton.vue'
import WinSelect from './ui/WinSelect.vue'

const site = useSite()
const { data, loading, error, saving, run, reload } = useResource(
  () => api<StorageOverview>('/api/admin/storage?disks=0', { token: site.token.value }),
  null as StorageOverview | null,
)
const inventory = ref<DiskInventory | null>(null)
const disksOpen = ref(false)
const disksLoading = ref(false)
const diskError = ref('')
async function loadDisks() {
  if (disksLoading.value) return
  disksLoading.value = true
  diskError.value = ''
  try {
    inventory.value = await api<DiskInventory>('/api/admin/storage/disks', { token: site.token.value })
    if (!inventory.value.disks.length) diskError.value = '服务器磁盘列表暂不可用。上传目录容量已单独统计。'
  } catch (cause) {
    diskError.value = cause instanceof Error ? cause.message : '无法读取磁盘列表'
  } finally {
    disksLoading.value = false
  }
}
function toggleDisks(event: Event) {
  disksOpen.value = (event.currentTarget as HTMLDetailsElement).open
  if (disksOpen.value) void loadDisks()
}
const active = ref<StorageBucket | null>(null)
const testing = ref(false)
const submitting = ref(false)
const checked = ref('')
const probeError = ref('')
const rowKeys = new WeakMap<StorageBucket, number>()
const bucketList = ref<HTMLElement>()
let sequence = 0
function rowKey(bucket: StorageBucket) {
  if (!rowKeys.has(bucket)) rowKeys.set(bucket, ++sequence)
  return rowKeys.get(bucket)!
}
const stored = computed(
  () =>
    active.value?.hasCredentials &&
    data.value?.status.buckets.some(
      (b) => b.endpoint === active.value?.endpoint && b.bucket === active.value.bucket,
    ),
)
let editVersion = 0
watch(
  active,
  () => {
    editVersion++
    checked.value = ''
    probeError.value = ''
  },
  { deep: true },
)
async function addBucket() {
  if (!data.value) return
  data.value.buckets.push({
    label: '',
    enabled: true,
    endpoint: '',
    bucket: '',
    region: 'auto',
    prefix: 'forum/',
    forcePathStyle: true,
    capacityBytes: 0,
    accessMode: 'proxy',
    publicBaseUrl: '',
    accessKeyId: '',
    secretAccessKey: '',
  })
  active.value = data.value.buckets.at(-1)!
  await nextTick()
  bucketList.value?.querySelector('.bucket-row:last-child')?.scrollIntoView({ block: 'nearest' })
  bucketList.value?.querySelector<HTMLInputElement>('.bucket-editor input')?.focus({ preventScroll: true })
}
function move(index: number, step: number) {
  const buckets = data.value!.buckets
  const [item] = buckets.splice(index, 1)
  buckets.splice(index + step, 0, item!)
}
async function removeBucket() {
  const bucket = active.value
  if (!bucket) return
  if (
    !(await site.confirm(
      '移除存储桶',
      '保存后将停止向此桶写入。已有文件和访问配置会保留，旧图片仍可使用。',
      '移除',
    ))
  )
    return
  data.value!.buckets = data.value!.buckets.filter((item) => item !== bucket)
  active.value = null
  if (!data.value!.buckets.some((item) => item.enabled)) data.value!.settings.preference = 'local'
}
const gib = 1024 ** 3,
  mib = 1024 ** 2
const localLimit = computed({
  get: () => (data.value?.settings.localMaxBytes || 0) / gib,
  set: (value) => {
    if (data.value) data.value.settings.localMaxBytes = Math.round(value * gib)
  },
})
const objectLimit = computed({
  get: () => (active.value?.capacityBytes || 0) / gib,
  set: (value) => {
    if (active.value) active.value.capacityBytes = Math.round(value * gib)
  },
})
const recycleSize = computed({
  get: () => (data.value?.settings.recycleBytes || 0) / mib,
  set: (value) => {
    if (data.value) data.value.settings.recycleBytes = Math.round(value * mib)
  },
})
const capacities = computed(() =>
  data.value
    ? [
        { ...data.value.status.local, name: '本地存储', detail: '' },
        ...data.value.status.buckets.map((b) => ({
          ...b,
          name: (b.label || b.bucket) + (b.enabled ? '' : '（已停用）'),
          detail: [b.label && b.bucket, URL.parse(b.endpoint)?.host].filter(Boolean).join(' · '),
        })),
      ]
    : [],
)
const clamped = (value: number) => Math.min(100, Math.max(0, value))
async function refreshStatus() {
  if (disksOpen.value) void loadDisks()
  await run(async () => {
    const fresh = await api<StorageOverview>('/api/admin/storage?disks=0', { token: site.token.value })
    if (data.value && data.value.settings.revision !== fresh.settings.revision)
      throw new Error('存储设置已被其他管理员修改，请刷新页面后再编辑。')
    if (data.value) data.value.status = fresh.status
  })
}
async function save() {
  if (!data.value || submitting.value) return
  const { localMaxBytes, preference, recycleBytes, revision } = data.value.settings
  if (preference === 's3' && !data.value.buckets.some((item) => item.enabled)) {
    error.value = '请先启用至少一个存储桶，或将“优先使用”改为本地存储。'
    return
  }
  const body = { localMaxBytes, preference, recycleBytes, revision, buckets: data.value.buckets }
  submitting.value = true
  try {
    if (
      await run(
        () => api('/api/admin/storage', { method: 'PATCH', token: site.token.value, body }),
        '存储设置已保存',
      )
    ) {
      active.value = null
      await reload()
    }
  } finally {
    submitting.value = false
  }
}
async function testConnection() {
  const version = editVersion
  testing.value = true
  checked.value = probeError.value = ''
  try {
    await api('/api/admin/storage/test', {
      method: 'POST',
      token: site.token.value,
      body: { bucket: active.value },
    })
    if (version === editVersion) checked.value = '连接正常，已验证上传、读取和删除。'
  } catch (cause) {
    if (version === editVersion) probeError.value = cause instanceof Error ? cause.message : '测试连接失败'
  } finally {
    testing.value = false
  }
}
let refreshing = false
const timer = setInterval(async () => {
  if (
    !data.value ||
    loading.value ||
    saving.value ||
    testing.value ||
    error.value ||
    refreshing ||
    document.hidden
  )
    return
  refreshing = true
  try {
    await refreshStatus()
  } finally {
    refreshing = false
  }
}, 60000)
onUnmounted(() => clearInterval(timer))
</script>
<template>
  <div class="storage-settings" :inert="submitting">
    <ResourceState :loading="loading" :error="data ? undefined : error" />
    <template v-if="data">
      <section class="surface-card storage-summary">
        <div class="section-toolbar">
          <div>
            <h2>存储容量</h2>
            <p class="secondary-text">本站剩余可用容量</p>
          </div>
          <WinButton label="刷新容量" icon="refresh" :disabled="saving" @click="refreshStatus" />
        </div>
        <strong class="storage-total">{{ formatBytes(data.status.totalFreeBytes) }}</strong>
        <div class="storage-capacities">
          <div v-for="(capacity, i) in capacities" :key="i" class="storage-capacity">
            <div class="storage-capacity-heading">
              <strong>{{ capacity.name }}</strong
              ><span :class="['secondary-text', { 'storage-warning': capacity.percent >= 95 }]"
                >{{ capacity.percent.toFixed(1) }}% 已用</span
              >
            </div>
            <progress
              :value="clamped(capacity.percent)"
              max="100"
              :aria-label="`${capacity.name}使用率`"
              :class="{ 'storage-warning': capacity.percent >= 95 }"
            />
            <div class="storage-capacity-heading">
              <span>剩余 {{ formatBytes(capacity.freeBytes) }}</span
              ><small class="secondary-text"
                >本站已用 {{ formatBytes(capacity.usedBytes) }} /
                {{ formatBytes(capacity.capacityBytes) }}</small
              >
            </div>
            <small v-if="capacity.detail" class="secondary-text">{{ capacity.detail }}</small>
          </div>
        </div>
        <details class="storage-disks" @toggle="toggleDisks">
          <summary>
            服务器磁盘<template v-if="inventory?.disks.length && !diskError">
              · 共剩余 {{ formatBytes(inventory.serverFreeBytes) }}</template
            >
          </summary>
          <ResourceState :error="diskError" :loading="disksLoading && !inventory" />
          <div v-for="disk in diskError ? [] : inventory?.disks" :key="disk.name" class="storage-disk">
            <div class="storage-capacity-heading">
              <strong
                >{{ disk.name }}
                <small v-if="disk.uploadDisk" class="secondary-text">图片存储所在磁盘</small></strong
              ><span>剩余 {{ formatBytes(disk.freeBytes) }} / {{ formatBytes(disk.totalBytes) }}</span>
            </div>
            <progress
              :value="clamped((1 - disk.freeBytes / disk.totalBytes) * 100)"
              max="100"
              :aria-label="`${disk.name} 磁盘使用率`"
            />
          </div>
        </details>
      </section>
      <section class="surface-card form-stack">
        <h2>存储策略</h2>
        <div class="limits-grid">
          <NumberBox
            v-model:Value="localLimit"
            Header="本地最大容量 (GiB)"
            AutomationProperties.Name="本地最大容量 (GiB)"
            :Minimum="0"
            :Maximum="1000000"
            SpinButtonPlacementMode="Inline"
          />
          <WinSelect
            v-model="data.settings.preference"
            label="优先使用"
            :options="[
              { value: 'local', label: '本地存储' },
              { value: 's3', label: '对象存储' },
            ]"
          />
          <NumberBox
            v-model:Value="recycleSize"
            Header="每次回收空间 (MiB)"
            AutomationProperties.Name="每次回收空间 (MiB)"
            :Minimum="1"
            :Maximum="1048576"
            SpinButtonPlacementMode="Inline"
          />
        </div>
        <p class="secondary-text">本地容量设为 0 时使用磁盘可用空间。</p>
        <p class="secondary-text">所有可用位置都放不下新图片时，系统会从最早的普通图片开始回收。</p>
      </section>
      <section ref="bucketList" class="surface-card form-stack">
        <div class="section-toolbar bucket-toolbar">
          <h2>对象存储</h2>
          <WinButton
            label="添加存储桶"
            icon="add"
            :disabled="saving || loading || data.buckets.length >= 32"
            @click="addBucket"
          />
        </div>
        <p class="secondary-text" v-if="!data.buckets.length">
          可添加多个提供商的 S3 兼容存储桶。当前仅使用本地存储。
        </p>
        <p class="secondary-text" v-else>
          按列表顺序写入已启用的桶，配额不足时跳到下一个。停用不会影响旧图。
        </p>
        <div v-for="(bucket, index) in data.buckets" :key="rowKey(bucket)" class="bucket-row">
          <div class="bucket-heading">
            <span class="bucket-number">{{ index + 1 }}</span>
            <div class="bucket-name">
              <strong>{{ bucket.label || bucket.bucket || '新存储桶' }}</strong>
              <small class="secondary-text">{{
                [bucket.label && bucket.bucket, bucket.endpoint].filter(Boolean).join(' · ') || '尚未填写端点'
              }}</small>
            </div>
            <div class="row-actions">
              <ToggleSwitch
                v-model:IsOn="bucket.enabled"
                :MinWidth="100"
                :aria-label="`启用存储桶 ${index + 1}`"
                OnContent="已启用"
                OffContent="已停用"
              />
              <WinButton
                v-if="data.buckets.length > 1"
                label="上移"
                subtle
                :disabled="saving || index === 0"
                @click="move(index, -1)"
              />
              <WinButton
                v-if="data.buckets.length > 1"
                label="下移"
                subtle
                :disabled="saving || index === data.buckets.length - 1"
                @click="move(index, 1)"
              />
              <WinButton
                :label="active === bucket ? '收起' : '编辑'"
                :disabled="saving"
                @click="active = active === bucket ? null : bucket"
              />
            </div>
          </div>
          <div v-if="active === bucket" class="bucket-editor form-stack">
            <div class="form-grid">
              <TextBox
                v-model:Text="bucket.label"
                Header="显示名称（可选）"
                :MaxLength="80"
                aria-label="显示名称"
                PlaceholderText="例如：主图库 · R2"
              />
              <TextBox
                v-model:Text="bucket.endpoint"
                Header="S3 API 端点"
                aria-label="S3 API 端点"
                PlaceholderText="https://…r2.cloudflarestorage.com"
              />
              <TextBox v-model:Text="bucket.bucket" Header="Bucket 名称" aria-label="Bucket 名称" />
              <TextBox v-model:Text="bucket.region" Header="区域" aria-label="区域" PlaceholderText="auto" />
              <TextBox v-model:Text="bucket.prefix" Header="对象路径前缀" aria-label="对象路径前缀" />
              <NumberBox
                v-model:Value="objectLimit"
                Header="本站对象存储配额 (GiB)"
                AutomationProperties.Name="本站对象存储配额 (GiB)"
                :Minimum="0"
                :Maximum="1000000"
                SpinButtonPlacementMode="Inline"
              />
              <PasswordBox
                v-model:Password="bucket.accessKeyId"
                Header="Access Key ID"
                aria-label="Access Key ID"
                :PlaceholderText="stored ? '已保存，留空保留' : '输入 Access Key ID'"
                autocomplete="new-password"
              />
              <PasswordBox
                v-model:Password="bucket.secretAccessKey"
                Header="Secret Access Key"
                aria-label="Secret Access Key"
                :PlaceholderText="stored ? '已保存，留空保留' : '输入 Secret Access Key'"
                autocomplete="new-password"
              />
            </div>
            <p class="secondary-text">配额只统计本站图片。更换端点或桶名后，请重新填写凭据。</p>
            <ToggleSwitch
              v-model:IsOn="bucket.forcePathStyle"
              Header="使用路径式寻址"
              OnContent="路径式"
              OffContent="虚拟主机式"
            />
            <WinSelect
              v-model="bucket.accessMode"
              label="对象存储图片访问方式"
              :options="[
                { value: 'proxy', label: '服务器转发（默认）' },
                { value: 'presigned', label: '预签名 URL 直连' },
                { value: 'public', label: '自定义域名公开访问' },
              ]"
            />
            <p v-if="bucket.accessMode === 'presigned'" class="secondary-text">S3 API 端点须能被用户访问。</p>
            <template v-else-if="bucket.accessMode === 'public'">
              <TextBox
                v-model:Text="bucket.publicBaseUrl"
                Header="公开访问地址"
                aria-label="公开访问地址"
                PlaceholderText="https://images.example.com"
              />
              <p class="secondary-text">填写存储桶根目录对应的公开地址，并先启用公开读取或配置 CDN。</p>
            </template>
            <ResourceState v-if="probeError" :error="probeError" />
            <div class="row-actions">
              <WinButton label="测试对象存储连接" :disabled="saving || testing" @click="testConnection" />
              <span v-if="testing" role="status">正在测试…</span>
              <span v-else-if="checked" role="status">{{ checked }}</span>
              <WinButton
                label="移除存储桶"
                icon="delete"
                subtle
                :disabled="saving || testing"
                @click="removeBucket"
              />
            </div>
          </div>
        </div>
      </section>
      <ResourceState v-if="error" :error="error" />
      <div class="form-actions">
        <WinButton label="保存存储设置" accent :disabled="saving || loading || testing" @click="save" />
      </div>
    </template>
  </div>
</template>
<style scoped>
.storage-settings {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 20px;
  --storage-line: color-mix(in srgb, var(--text-primary) 12%, transparent);
}
.storage-settings > .surface-card,
.storage-settings h2 {
  margin-bottom: 0;
}
.storage-summary .section-toolbar {
  margin-bottom: 0;
}
.bucket-toolbar,
.bucket-toolbar h2,
.form-actions {
  margin: 0;
}
.storage-capacity,
.bucket-name {
  min-width: 0;
  overflow-wrap: anywhere;
}
.bucket-row {
  border-top: 1px solid var(--storage-line);
  padding-top: 16px;
}
.bucket-heading {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
}
.bucket-number {
  display: grid;
  place-items: center;
  min-width: 30px;
  height: 30px;
  border-radius: 50%;
  color: var(--accent-text-fill-color-primary);
  background: var(--subtle-secondary);
  font-weight: 600;
}
.bucket-name {
  flex: 1 1 175px;
  display: grid;
  gap: 4px;
}
.bucket-editor {
  padding: 20px 0 4px;
}
.form-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 16px;
}
.form-grid > * {
  width: 100%;
  min-width: 0;
}
@media (max-width: 760px) {
  .form-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}
.storage-summary h2,
.storage-summary p {
  margin: 0;
}
.storage-total {
  display: block;
  font-size: 36px;
  font-weight: 600;
  line-height: 1.3;
  margin: 8px 0 20px;
}
.storage-capacities {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 300px), 1fr));
  gap: 28px;
}
.storage-capacity-heading {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 6px 16px;
}
.storage-capacity progress,
.storage-disk progress {
  display: block;
  width: 100%;
  height: 7px;
  border: 0;
  border-radius: 8px;
  overflow: hidden;
  margin: 12px 0;
  appearance: none;
  background: var(--storage-line);
}
progress::-webkit-progress-bar {
  background: transparent;
  border-radius: 8px;
}
progress::-webkit-progress-value {
  background: var(--accent);
  border-radius: 8px;
}
progress::-moz-progress-bar {
  background: var(--accent);
}
.storage-warning {
  color: var(--SystemFillColorCautionBrush, #9d5d00);
}
progress.storage-warning::-webkit-progress-value {
  background: var(--SystemFillColorCautionBrush, #9d5d00);
}
.storage-disks {
  margin-top: 24px;
  border-top: 1px solid var(--storage-line);
  padding-top: 16px;
}
.storage-disks summary {
  cursor: pointer;
}
.storage-disk {
  margin-top: 20px;
}
.form-stack > p {
  margin: 0;
  line-height: 1.6;
}
@media (max-width: 640px) {
  .storage-total {
    font-size: 30px;
  }
  .storage-capacity-heading small {
    width: 100%;
  }
}
</style>
