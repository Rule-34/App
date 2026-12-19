import withNuxt from './.nuxt/eslint.config.mjs'

export default withNuxt(
  {
    ignores: [
      '.nuxt/**',
      '.output/**',
      'coverage/**',
      'dist/**',
      'node_modules/**',
      'assets/lib/rule-34-shared-resources/**',
      'app/assets/lib/rule-34-shared-resources/**',
      'public/js/**',
      'API/**',
      'R34-premium-ab-test/**',
      'Universal-Booru-Wrapper/**'
    ]
  },
  {
    rules: {
      // Prettier owns Vue/HTML formatting, including void-element closing style.
      'vue/html-self-closing': 'off',

      // Vue 3 fragments are valid and used throughout the app.
      'vue/no-multiple-template-root': 'off',

      'no-restricted-globals': [
        'error',
        {
          name: 'localStorage',
          message: 'Use useLocalStorage or useStorage from @vueuse/core instead of raw localStorage.'
        },
        {
          name: 'sessionStorage',
          message: 'Use useSessionStorage or useStorage from @vueuse/core instead of raw sessionStorage.'
        }
      ],

      'no-restricted-properties': [
        'error',
        {
          object: 'window',
          property: 'localStorage',
          message: 'Use useLocalStorage or useStorage from @vueuse/core instead of window.localStorage.'
        },
        {
          object: 'window',
          property: 'sessionStorage',
          message: 'Use useSessionStorage or useStorage from @vueuse/core instead of window.sessionStorage.'
        },
        {
          object: 'globalThis',
          property: 'localStorage',
          message: 'Use useLocalStorage or useStorage from @vueuse/core instead of globalThis.localStorage.'
        },
        {
          object: 'globalThis',
          property: 'sessionStorage',
          message: 'Use useSessionStorage or useStorage from @vueuse/core instead of globalThis.sessionStorage.'
        },
        {
          object: 'window',
          property: 'addEventListener',
          message: 'Use useEventListener from @vueuse/core instead of window.addEventListener.'
        },
        {
          object: 'window',
          property: 'removeEventListener',
          message: 'Use useEventListener from @vueuse/core instead of window.removeEventListener.'
        },
        {
          object: 'document',
          property: 'addEventListener',
          message: 'Use useEventListener from @vueuse/core instead of document.addEventListener.'
        },
        {
          object: 'document',
          property: 'removeEventListener',
          message: 'Use useEventListener from @vueuse/core instead of document.removeEventListener.'
        },
        {
          object: 'globalThis',
          property: 'addEventListener',
          message: 'Use useEventListener from @vueuse/core instead of globalThis.addEventListener.'
        },
        {
          object: 'globalThis',
          property: 'removeEventListener',
          message: 'Use useEventListener from @vueuse/core instead of globalThis.removeEventListener.'
        }
      ]
    }
  },
  {
    // PocketBase JSVM hooks (CommonJS, PocketBase globals); not part of the Nuxt bundle
    files: ['pocketbase/pb_hooks/**/*.js'],
    languageOptions: {
      sourceType: 'commonjs',
      globals: {
        __hooks: 'readonly',
        $app: 'readonly',
        $security: 'readonly',
        BadRequestError: 'readonly',
        cronAdd: 'readonly',
        DynamicModel: 'readonly',
        onRecordAuthRequest: 'readonly',
        onMailerRecordOTPSend: 'readonly',
        onRecordAuthWithOTPRequest: 'readonly',
        onRecordRequestOTPRequest: 'readonly',
        Record: 'readonly',
        routerUse: 'readonly',
        TooManyRequestsError: 'readonly'
      }
    }
  }
)
