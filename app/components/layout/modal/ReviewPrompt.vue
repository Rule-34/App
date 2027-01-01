<script lang="ts" setup>
  import { ArrowTopRightOnSquareIcon, FaceSmileIcon } from '@heroicons/vue/24/outline'
  import { project } from '~~/config/project'

  defineProps<{
    close: () => void
  }>()
</script>

<template>
  <!-- Header -->
  <div>
    <div class="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-green-600">
      <FaceSmileIcon
        aria-hidden="true"
        class="h-6 w-6 text-green-50"
      />
    </div>

    <div class="mt-3 text-center sm:mt-5">
      <HeadlessDialogTitle
        as="h3"
        class="text-base leading-6 font-semibold text-base-content-highlight"
      >
        {{ $t('modals.review.title', { name: project.shortName }) }}
      </HeadlessDialogTitle>

      <div class="mt-2">
        <p class="text-sm text-pretty">{{ $t('modals.review.description') }}</p>
      </div>
    </div>
  </div>

  <!-- Actions -->
  <div class="mt-6 space-y-3">
    <NuxtLink
      class="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-primary-800 via-primary-700 to-accent-700 px-5 py-3 text-center text-base font-bold text-base-0 shadow-lg ring-1 shadow-primary-500/25 ring-base-0/20 transition-all duration-200 ring-inset hover:from-primary-900 hover:via-primary-800 hover:to-accent-800 hover:shadow-primary-500/35 focus-visible:focus-outline-util active:scale-[.98]"
      :to="`https://www.trustpilot.com/evaluate/${project.urls.production.hostname}`"
      rel="nofollow noopener noreferrer"
      target="_blank"
    >
      <span>{{ $t('modals.review.reviewUs') }} Trustpilot</span>
      <ArrowTopRightOnSquareIcon
        aria-hidden="true"
        class="h-5 w-5 shrink-0"
      />
    </NuxtLink>

    <button
      class="inline-flex w-full justify-center rounded-md px-3 py-2 text-sm font-semibold shadow-xs ring-1 ring-base-0/20 ring-inset hover:hover-bg-util hover:hover-text-util focus-visible:focus-outline-util"
      type="button"
      @click="close()"
    >
      {{ $t('common.close') }}
    </button>
  </div>
</template>
