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
      'vue/no-multiple-template-root': 'off'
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
