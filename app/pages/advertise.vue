<script lang="ts" setup>
  import { project } from '~~/config/project'

  const localePath = useLocalePath()
  const { t } = useI18n()

  useSeoMeta({
    title: () => t('pages.advertise.title'),
    description: () => t('pages.advertise.description', { name: project.name })
  })

  useSchemaOrg(() => [
    defineBreadcrumb({
      // Breadcrumb items stay locale-relative; production-absolute URLs are reserved for canonicals.
      itemListElement: [
        { name: t('nav.home'), item: localePath('/') },
        { name: t('pages.advertise.title'), item: localePath('/advertise') }
      ]
    }),
    defineWebPage()
  ])

  const sections = computed(() => [
    {
      id: 'audience',
      title: t('pages.advertise.audienceTitle'),
      items: [
        t('pages.advertise.audienceVisits'),
        t('pages.advertise.audienceMobile'),
        t('pages.advertise.audienceTierOne')
      ]
    },
    {
      id: 'placements',
      title: t('pages.advertise.placementsTitle'),
      items: [
        t('pages.advertise.placementInFeedCard'),
        t('pages.advertise.placementHomepageFeaturedCard'),
        t('pages.advertise.placementAiCharacterMenuHybrid'),
        t('pages.advertise.placementSidebarLink'),
        t('pages.advertise.placementSocialBlog')
      ]
    },
    {
      id: 'terms',
      title: t('pages.advertise.termsTitle'),
      items: [t('pages.advertise.termsPayment'), t('pages.advertise.termsCreative')]
    }
  ])
</script>

<template>
  <main class="container mx-auto max-w-3xl flex-1 px-4 py-4 sm:px-6 lg:px-8">
    <PageHeader>
      <template #title>{{ $t('pages.advertise.title') }}</template>
      <template #text>{{ $t('pages.advertise.description', { name: project.name }) }}</template>
    </PageHeader>

    <ol class="mx-2 mt-4 space-y-4">
      <li
        v-for="section in sections"
        :key="section.id"
      >
        <ContentContainer :title="section.title">
          <ul class="mt-1 list-disc space-y-1 pl-5 text-sm text-base-content">
            <li
              v-for="item in section.items"
              :key="item"
            >
              {{ item }}
            </li>
          </ul>
        </ContentContainer>
      </li>

      <li>
        <ContentContainer
          :links="[
            {
              text: project.email,
              href: `mailto:${project.email}`,
              target: '_blank'
            }
          ]"
          :text="$t('pages.advertise.inquiryText')"
          :title="$t('pages.advertise.inquiryTitle')"
        />
      </li>
    </ol>
  </main>
</template>
