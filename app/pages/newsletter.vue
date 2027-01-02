<script lang="ts" setup>
  import { EnvelopeIcon } from '@heroicons/vue/24/outline'
  import { useTimestamp } from '@vueuse/core'
  import { getMailbox } from '~/assets/js/mailbox'

  const resendCooldownMs = 60 * 1000
  const sender = 'news@r34.app'

  // Standalone: the default layout brings the navigation and dialogs. No ads either, the buttons must open the mailbox
  definePageMeta({ layout: false })

  const { t } = useI18n()
  const localePath = useLocalePath()
  const route = useRoute()

  const state = computed(() =>
    route.query.state === 'already' || route.query.state === 'confirmed' ? route.query.state : 'pending'
  )
  const title = computed(() => t(`pages.newsletter.confirmation.${state.value}Title`))

  useSeoMeta({ title, robots: 'noindex, nofollow' })

  const signup = useNewsletterSignup()
  const mailbox = computed(() => signup.value && getMailbox(signup.value.email))

  const now = useTimestamp({ interval: 1000 })
  const isCoolingDown = computed(() => !!signup.value && now.value - signup.value.sentAt < resendCooldownMs)

  /** Splits a translation around one value, so the value can be styled */
  const around = (key: string, placeholder: string) => t(key, { [placeholder]: '\n' }).split('\n')

  const sentTo = computed(() => around('pages.newsletter.confirmation.sentTo', 'email'))
  const spamText = computed(() => around('pages.newsletter.confirmation.spamText', 'sender'))

  // Full page loads: ad scripts of the home page must never stay in the same document as this page
  const homeUrl = computed(() => localePath('/'))
</script>

<template>
  <div class="relative min-h-dvh overflow-hidden">
    <div
      aria-hidden="true"
      class="absolute inset-x-0 -top-15 h-80 bg-linear-to-l from-[#7775D6] to-[#E935C1] opacity-25 blur-[60px]"
    />

    <main class="relative mx-auto max-w-md px-6 pt-18 pb-8 text-center">
      <h1 class="text-[28px] leading-tight font-bold tracking-tight text-base-content-highlight">
        {{ title }}
      </h1>

      <template v-if="state === 'pending'">
        <!-- Masked: the address must not reach session recordings -->
        <p
          class="mt-3"
          data-matomo-mask
          data-sentry-mask
        >
          <template v-if="signup">
            {{ sentTo[0] }}<b class="font-semibold wrap-anywhere text-base-content-highlight">{{ signup.email }}</b
            >{{ sentTo[1] }}
          </template>

          <template v-else>{{ t('pages.newsletter.confirmation.sent') }}</template>
        </p>

        <a
          v-if="mailbox"
          :href="mailbox.url"
          class="mt-6 flex min-h-13 items-center justify-center gap-2.5 rounded-lg bg-base-content-highlight px-4 py-2 text-[17px] font-semibold text-black hover:opacity-90 focus-visible:focus-outline-util"
          rel="noopener noreferrer"
          target="_blank"
        >
          <EnvelopeIcon
            aria-hidden="true"
            class="h-6 w-6"
          />
          {{ t('pages.newsletter.confirmation.openMailbox', { provider: mailbox.name }) }}
        </a>

        <p class="mt-6 rounded-lg border border-base-0/20 px-4 py-3.5 text-left text-[15px]">
          <b class="font-semibold text-base-content-highlight">{{ t('pages.newsletter.confirmation.spamTitle') }}</b>
          {{ spamText[0] }}<b class="font-semibold text-base-content-highlight">{{ sender }}</b
          >{{ spamText[1] }}
        </p>

        <div class="mt-5 flex flex-wrap justify-center gap-x-6 text-[15px] text-base-content-highlight">
          <NewsletterForm v-if="signup">
            <input
              :value="signup.email"
              data-matomo-mask
              data-sentry-block
              name="email"
              type="hidden"
            />

            <button
              :disabled="isCoolingDown"
              class="py-2 underline underline-offset-4 focus-visible:focus-outline-util disabled:cursor-default disabled:opacity-50"
              type="submit"
            >
              {{ t('pages.newsletter.confirmation.sendAgain') }}
            </button>
          </NewsletterForm>

          <a
            :href="`${homeUrl}#newsletter`"
            class="py-2 underline underline-offset-4 focus-visible:focus-outline-util"
          >
            {{ t('pages.newsletter.confirmation.changeEmail') }}
          </a>
        </div>
      </template>

      <template v-else>
        <p
          v-if="state === 'confirmed'"
          class="mt-3"
        >
          {{ t('pages.newsletter.confirmation.confirmedText') }}
        </p>

        <a
          :href="homeUrl"
          class="mt-6 flex min-h-13 items-center justify-center rounded-lg bg-base-content-highlight px-4 py-2 text-[17px] font-semibold text-black hover:opacity-90 focus-visible:focus-outline-util"
        >
          {{ t('nav.home') }}
        </a>
      </template>
    </main>
  </div>
</template>
