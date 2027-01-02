<script setup>
  import { project } from '~~/config/project'

  const { t } = useI18n()

  useHead({
    titleTemplate: (titleChunk) => {
      return titleChunk ? `${titleChunk} | ${project.name}` : t('seo.title')
    }
  })

  useBooruReferrerPolicy()

  // These meta tags will only be added during server-side rendering
  if (import.meta.server) {
    useSeoMeta({
      description: computed(() => t('seo.description')),
      keywords: computed(() => t('seo.keywords')),
      // Not the request origin: prerendered pages are built without a visitor, where it is localhost
      ogImage: new URL('/social.jpg', project.urls.production).href,
      ogImageWidth: 1200,
      ogImageHeight: 630
    })
  }
</script>

<template>
  <VitePwaManifest />

  <NuxtLoadingIndicator
    :height="5"
    :throttle="250"
  />

  <NuxtRouteAnnouncer />

  <NuxtLayout>
    <NuxtPage />
  </NuxtLayout>
</template>
