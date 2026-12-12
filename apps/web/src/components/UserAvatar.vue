<script setup lang="ts">
import { RouterLink } from 'vue-router'
import { PersonPicture } from 'winuionweb'
withDefaults(defineProps<{ uid: string; name: string; url?: string | null; size?: number }>(), { size: 40 })
</script>
<template>
  <RouterLink
    class="user-avatar-link"
    :to="`/users/${uid}`"
    :aria-label="`查看 ${name} 的用户空间`"
    @click.stop
    @pointerdown.stop
  >
    <PersonPicture :DisplayName="name" :ProfilePicture="url || undefined" :Width="size" :Height="size" />
  </RouterLink>
</template>
