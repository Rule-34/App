<script lang="ts" setup>
  import {
    appendAffiliateSubid,
    getActiveSponsoredPartners,
    trackAffiliateClick,
    type SponsoredPartner
  } from '~/composables/useAdvertisements'
  import { project } from '~~/config/project'

  const { t } = useI18n()
  const localePath = useLocalePath()
  const { isFree } = useUserData()
  const countryBucket = useCountryBucket()

  const activeSponsoredPartners = getActiveSponsoredPartners()

  function buildSponsoredPartnerUrl(partner: SponsoredPartner) {
    return appendAffiliateSubid(partner.sponsored.href, 'other_sites', partner.subidParam)
  }

  function onSponsoredPartnerClick(partner: SponsoredPartner) {
    trackAffiliateClick(partner.key, 'other_sites', countryBucket.value)
  }

  useSeoMeta({
    title: computed(() => t('pages.otherSites.title')),
    description: computed(() => t('pages.otherSites.description', { name: project.name }))
  })

  useSchemaOrg([
    defineBreadcrumb({
      itemListElement: [
        { name: t('nav.home'), item: localePath('/') },
        { name: t('pages.otherSites.title'), item: localePath('/other-sites') }
      ]
    })
  ])
</script>

<template>
  <main class="container mx-auto max-w-3xl flex-1 px-4 py-4 sm:px-6 lg:px-8">
    <PageHeader>
      <template #title>{{ $t('pages.otherSites.title') }}</template>
      <template #text>{{ $t('pages.otherSites.text', { name: project.name }) }}</template>
    </PageHeader>

    <ol class="mx-2 mt-4 space-y-4">
      <li>
        <ContentContainer
          :links="[
            {
              text: 'hentaiporn.app',
              href: `https://hentaiporn.app/?utm_source=${project.urls.production.hostname}&utm_medium=friends`,
              target: '_blank'
            }
          ]"
          :text="$t('pages.otherSites.hentaiPornText', { name: project.name })"
          :title="$t('pages.otherSites.hentaiPorn')"
        />
      </li>

      <li>
        <ContentContainer
          :links="[
            {
              text: 'theporndude.com',
              href: 'https://theporndude.com',
              target: '_blank'
            }
          ]"
          :text="$t('pages.otherSites.thePornDudeText')"
          :title="$t('pages.otherSites.thePornDude')"
        />
      </li>
    </ol>

    <section
      v-if="isFree && activeSponsoredPartners.length > 0"
      aria-labelledby="sponsored-partners-heading"
      class="mx-2 mt-8 border-t border-base-0/20 pt-6"
      data-testid="sponsored-partners"
    >
      <div class="mb-4 flex items-center gap-2">
        <h2
          id="sponsored-partners-heading"
          class="text-base font-semibold tracking-wide text-base-content-highlight"
        >
          {{ t('pages.otherSites.sponsoredPartners') }}
        </h2>

        <span class="rounded-full border border-base-0/20 px-2 py-0.5 text-xs font-medium text-base-content">
          {{ t('pages.otherSites.sponsoredLabel') }}
        </span>
      </div>

      <ol class="space-y-4">
        <li
          v-for="partner in activeSponsoredPartners"
          :key="partner.key"
        >
          <ContentContainer
            :links="[
              {
                text: partner.sponsored.linkText,
                href: buildSponsoredPartnerUrl(partner),
                target: '_blank',
                rel: 'sponsored nofollow noopener',
                onClick: () => onSponsoredPartnerClick(partner)
              }
            ]"
            :text="t(partner.sponsored.descriptionKey)"
            :title="partner.name"
            as="h3"
          />
        </li>
      </ol>
    </section>
  </main>
</template>
