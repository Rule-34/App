<script lang="ts" setup>
  import { Toaster } from 'vue-sonner'
  import 'vue-sonner/style.css'

  const { markToasterReady, markToasterUnmounted } = useLazyToast()

  onMounted(markToasterReady)
  onBeforeUnmount(markToasterUnmounted)
</script>

<template>
  <Toaster
    :expand="true"
    close-button
    data-sentry-mask
    position="top-center"
    theme="dark"
  />
</template>
