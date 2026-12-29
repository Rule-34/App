export default defineNuxtPlugin({
  name: 'premium-cloud-sync',
  dependsOn: ['pocketbase'],
  setup(nuxtApp) {
    const { $pocketBase } = useNuxtApp()

    if (!$pocketBase.authStore.isValid) {
      return
    }

    onNuxtReady(() => {
      void nuxtApp.runWithContext(() => usePremiumCloudSync().initializeInBackground())
    })
  }
})
