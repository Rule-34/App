export default defineEventHandler((event) => {
  setHeader(event, 'cache-control', 'no-store')

  return {
    turnstileSiteKey: useRuntimeConfig(event).public.turnstileSiteKey
  }
})
