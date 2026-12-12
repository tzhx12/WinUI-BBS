<script setup lang="ts">
import { ref } from 'vue'
import { NumberBox, TextBox } from 'winuionweb'
import { api, uploadForm } from '../../api'
import { useResource } from '../../composables/useResource'
import { useSite } from '../../site'
import PageHeader from '../../components/ui/PageHeader.vue'
import ResourceState from '../../components/ui/ResourceState.vue'
import WinButton from '../../components/ui/WinButton.vue'
import { imageCropPresets } from '../../imageCrop'
import ImageCropDialog from '../../components/ui/ImageCropDialog.vue'
import UpdateSettingsPanel from '../../components/UpdateSettingsPanel.vue'
defineOptions({ inheritAttrs: false })
const site = useSite()
const { data, loading, error, saving, run } = useResource(
  () =>
    api<{
      site_title: string
      site_icon_url: string
      site_url: string
      registration_enabled: boolean
      registration_mode: 'open' | 'invite'
      trash_retention_days: number
    }>('/api/admin/settings', { token: site.token.value }),
  {
    site_title: site.settings.title,
    site_icon_url: site.settings.icon,
    site_url: site.settings.url,
    registration_enabled: true,
    registration_mode: 'open' as 'open' | 'invite',
    trash_retention_days: 30,
  },
)
const cropper = ref<InstanceType<typeof ImageCropDialog> | null>(null)
async function save() {
  if (
    await run(
      () =>
        api('/api/admin/settings', {
          method: 'PATCH',
          token: site.token.value,
          body: {
            siteTitle: data.value.site_title,
            siteUrl: data.value.site_url,
            trashRetentionDays: data.value.trash_retention_days,
          },
        }),
      '站点设置已保存',
    )
  )
    site.updateSettings({
      title: data.value.site_title,
      icon: data.value.site_icon_url,
      url: data.value.site_url,
    })
}
async function upload(file: File) {
  if (
    await run(async () => {
      const result = await api<{ url: string }>('/api/admin/site-icon', {
        method: 'POST',
        token: site.token.value,
        body: uploadForm(file),
      })
      data.value.site_icon_url = result.url
      site.updateSettings({ title: site.settings.title, icon: result.url })
    }, '站点图标已更新')
  )
    cropper.value?.close()
}
async function reset() {
  if (
    await run(
      () => api('/api/admin/site-icon', { method: 'DELETE', token: site.token.value }),
      '已恢复默认图标',
    )
  ) {
    data.value.site_icon_url = ''
    site.updateSettings({ title: site.settings.title, icon: '' })
  }
}
</script>
<template>
  <div class="page-scroll">
    <div class="page-content settings-page">
      <PageHeader title="站点设置"
        ><WinButton label="保存设置" accent :disabled="saving" @click="save" /></PageHeader
      ><ResourceState :loading="loading" :error="error" />
      <section v-if="!loading" class="surface-card">
        <h2>基本信息</h2>
        <div class="setting-row">
          <TextBox v-model:Text="data.site_title" Header="站点名称" aria-label="站点名称" :MaxLength="64" />
        </div>
        <TextBox
          v-model:Text="data.site_url"
          Header="站点 URL"
          PlaceholderText="https://forum.example.com"
          aria-label="站点 URL"
        />
        <div class="setting-row">
          <div>
            <h3>站点图标</h3>
            <p class="secondary-text">用于应用标题栏和浏览器标签页。</p>
          </div>
          <img class="site-icon-preview" :src="data.site_icon_url || '/brand-mark.png'" alt="当前站点图标" />
        </div>
        <div class="row-actions">
          <WinButton label="上传图标" icon="upload" :disabled="saving" @click="cropper?.choose()" /><WinButton
            label="恢复默认"
            :disabled="saving || !data.site_icon_url"
            @click="reset"
          />
        </div>
      </section>
      <section v-if="!loading" class="surface-card form-stack">
        <h2>回收站</h2>
        <NumberBox
          v-model:Value="data.trash_retention_days"
          Header="帖子保留天数"
          :Minimum="1"
          :Maximum="3650"
          SpinButtonPlacementMode="Inline"
          AutomationProperties.Name="帖子保留天数"
        />
        <p class="field-hint">更改适用于之后删除的帖子。</p>
      </section>
      <UpdateSettingsPanel />
      <ImageCropDialog
        ref="cropper"
        v-bind="imageCropPresets.categoryIcon"
        title="裁剪站点图标"
        primary="保存图标"
        :busy="saving"
        :error="error"
        @selected="error = ''"
        @confirm="upload"
      />
    </div>
  </div>
</template>
