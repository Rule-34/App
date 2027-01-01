<script lang="ts" setup>
  import { ArrowTopRightOnSquareIcon, FaceSmileIcon, PencilSquareIcon } from '@heroicons/vue/24/outline'
  import { project } from '~~/config/project'

  defineProps<{
    close: () => void
  }>()
</script>

<template>
  <div class="relative">
    <div
      aria-hidden="true"
      class="pointer-events-none absolute inset-x-0 top-0 h-44 bg-gradient-to-br from-primary-500/20 via-accent-500/10 to-transparent blur-2xl"
    />

    <div class="relative z-10">
      <!-- Header -->
      <div>
        <div
          class="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-gradient-to-br from-primary-800 via-primary-700 to-accent-700 shadow-lg ring-2 shadow-primary-500/30 ring-base-0/15"
        >
          <FaceSmileIcon
            aria-hidden="true"
            class="h-7 w-7 text-base-0"
          />
        </div>

        <div class="mt-3 text-center sm:mt-5">
          <HeadlessDialogTitle
            as="h3"
            class="text-xl leading-7 font-bold tracking-tight text-base-0 sm:text-2xl sm:leading-8"
          >
            {{ $t('modals.review.title', { name: project.shortName }) }}
          </HeadlessDialogTitle>

          <div class="mt-2">
            <p class="mx-auto max-w-md text-sm leading-6 text-pretty text-base-content">
              {{ $t('modals.review.description') }}
            </p>
          </div>
        </div>
      </div>

      <!-- Actions -->
      <div class="mx-auto mt-8 flex max-w-sm flex-col gap-2">
        <NuxtLink
          class="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-primary-800 via-primary-700 to-accent-700 px-5 py-3 text-center text-base font-bold text-base-0 shadow-lg ring-1 shadow-primary-500/25 ring-base-0/20 transition-all duration-200 ring-inset hover:from-primary-900 hover:via-primary-800 hover:to-accent-800 hover:shadow-primary-500/35 focus-visible:focus-outline-util active:scale-[.98]"
          :to="`https://www.trustpilot.com/evaluate/${project.urls.production.hostname}`"
          rel="nofollow noopener noreferrer"
          target="_blank"
        >
          <PencilSquareIcon
            aria-hidden="true"
            class="h-5 w-5 shrink-0"
          />
          <span>{{ $t('modals.review.reviewUs') }} Trustpilot</span>
          <ArrowTopRightOnSquareIcon
            aria-hidden="true"
            class="h-5 w-5 shrink-0"
          />
        </NuxtLink>

        <button
          class="inline-flex min-h-11 w-full items-center justify-center rounded-xl px-3 py-2 text-sm font-medium text-base-content transition-colors hover:bg-base-0/10 hover:text-base-0 focus-visible:focus-outline-util"
          type="button"
          @click="close()"
        >
          {{ $t('common.close') }}
        </button>
      </div>
    </div>
  </div>
</template>
