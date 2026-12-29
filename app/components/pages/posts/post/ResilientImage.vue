<script lang="ts" setup>
  import {
    cleanMediaUrl,
    getImageCandidatePlan,
    getMediaReferrerPolicy,
    isDomainDirectBlocked,
    onDomainHealthChange,
    recordDirectFailure,
    recordDirectSuccess
  } from '~/assets/js/media-resilience'

  export interface ResilientImageProps {
    src: string | null | undefined
    alt: string
    useImgproxy?: boolean
    width?: number
    height?: number
    loading?: 'eager' | 'lazy'
    decoding?: 'async' | 'sync' | 'auto'
    fetchPriority?: 'high' | 'low' | 'auto'
    preload?: boolean | { fetchPriority: 'high' | 'low' | 'auto' }
    sizes?: string | Record<string, string>
    imgClass?: string
    imgStyle?: string
  }

  const props = defineProps<ResilientImageProps>()

  const emit = defineEmits<{
    load: []
    error: []
  }>()

  const { hasPremiumAccess } = useUserData()
  const firstPartyHosts = useFirstPartyHosts()

  type MediaElementRef = HTMLElement | { $el?: Element } | null
  const mediaElement = shallowRef<MediaElementRef>(null)

  const rawSrc = computed(() => cleanMediaUrl(props.src) ?? '')
  const domainHealthVersion = shallowRef(0)

  // A failed direct request only counts against the domain breaker once a fallback candidate succeeds:
  // if every fallback fails too, the file is likely missing (404) rather than a direct-load error on the host.
  let pendingDirectFailure = false
  let isUnmounted = false
  let unsubscribeHealthChange: (() => void) | null = null

  const isDirectBlocked = computed(() => {
    void domainHealthVersion.value
    return isDomainDirectBlocked(rawSrc.value, 'image')
  })

  // Snapshot the imgproxy prefix and premium tail eligibility per `rawSrc`:
  // URL query changes (such as infinite scroll updating `?page=N`) can flip `props.useImgproxy` while a picture
  // is mounted, which must not shift `candidateIndex` or replace an already-loaded or in-flight image.
  const useImgproxyForSrc = shallowRef(Boolean(props.useImgproxy))
  const hadPremiumForSrc = shallowRef(hasPremiumAccess.value)

  const candidatePlan = computed(() =>
    getImageCandidatePlan({
      rawUrl: rawSrc.value,
      isPremium: hadPremiumForSrc.value || hasPremiumAccess.value,
      useImgproxy: useImgproxyForSrc.value
    })
  )

  function getInitialCandidateIndex(): number {
    const { candidates, useImgproxyAtZero } = candidatePlan.value
    return !useImgproxyAtZero && isDomainDirectBlocked(rawSrc.value, 'image') && candidates.length > 1 ? 1 : 0
  }

  const candidateIndex = shallowRef(getInitialCandidateIndex())
  const hasLoaded = shallowRef(false)
  const hasExhausted = shallowRef(false)
  const hasFailedOnce = shallowRef(false)

  const isUsingImgproxy = computed(() => candidatePlan.value.useImgproxyAtZero && candidateIndex.value === 0)
  const isDirectRequest = computed(() => candidateIndex.value === candidatePlan.value.directCandidateIndex)
  const currentSrc = computed(() => candidatePlan.value.candidates[candidateIndex.value] ?? rawSrc.value)
  const referrerPolicy = computed(() => getMediaReferrerPolicy(currentSrc.value, firstPartyHosts))
  const effectiveLoading = computed(() => (hasFailedOnce.value ? 'eager' : props.loading))
  const effectivePreload = computed(() => (hasFailedOnce.value ? false : props.preload))

  const pictureImgAttrs = computed(() => ({
    class: props.imgClass,
    style: props.imgStyle,
    referrerpolicy: referrerPolicy.value,
    ...(props.fetchPriority ? { fetchpriority: props.fetchPriority } : {})
  }))

  function confirmPendingDirectFailure() {
    if (!pendingDirectFailure) {
      return
    }

    pendingDirectFailure = false
    recordDirectFailure(rawSrc.value, 'image')
  }

  /** Moves to the next candidate, skipping the origin when the breaker says it is blocked. */
  function advanceToNextCandidate(): boolean {
    const { candidates, directCandidateIndex } = candidatePlan.value
    let next = candidateIndex.value + 1

    if (next === directCandidateIndex && isDomainDirectBlocked(rawSrc.value, 'image')) {
      next += 1
    }

    if (next >= candidates.length) {
      return false
    }

    candidateIndex.value = next
    return true
  }

  function handleImageFailure() {
    if (isUnmounted || hasExhausted.value) {
      return
    }

    hasFailedOnce.value = true

    if (isDirectRequest.value && !isDomainDirectBlocked(rawSrc.value, 'image')) {
      pendingDirectFailure = true
    }

    if (advanceToNextCandidate()) {
      return
    }

    hasExhausted.value = true
    emit('error')
  }

  function onImageError(payload: string | Event) {
    if (isUnmounted || hasExhausted.value) {
      return
    }

    if (!(payload instanceof Event)) {
      hasExhausted.value = true
      emit('error')
      return
    }

    const target = payload.target as HTMLElement | null
    const isImageTag = target instanceof HTMLImageElement || target?.tagName === 'IMG'
    const imageTarget = isImageTag ? (target as HTMLImageElement) : null

    if (!imageTarget?.src) {
      return
    }

    handleImageFailure()
  }

  function onImageLoad() {
    if (isUnmounted) {
      return
    }

    hasLoaded.value = true

    if (isDirectRequest.value && rawSrc.value) {
      pendingDirectFailure = false
      recordDirectSuccess(rawSrc.value, 'image')
    } else {
      confirmPendingDirectFailure()
    }

    emit('load')
  }

  // When the domain breaker trips while cards are mounted, pending direct requests move on to the first fallback
  watch(isDirectBlocked, (blocked) => {
    if (blocked && !hasLoaded.value && !hasExhausted.value && isDirectRequest.value) {
      hasFailedOnce.value = true

      if (!advanceToNextCandidate()) {
        hasExhausted.value = true
        emit('error')
      }
    }
  })

  watch(rawSrc, () => {
    useImgproxyForSrc.value = Boolean(props.useImgproxy)
    hadPremiumForSrc.value = hasPremiumAccess.value
    candidateIndex.value = getInitialCandidateIndex()
    hasLoaded.value = false
    hasExhausted.value = false
    hasFailedOnce.value = false
    pendingDirectFailure = false
  })

  function getImageElement(): HTMLImageElement | null {
    const value = mediaElement.value
    const element = value instanceof HTMLElement ? value : value?.$el instanceof HTMLElement ? value.$el : null

    if (element instanceof HTMLImageElement) {
      return element
    }

    if (element instanceof HTMLPictureElement) {
      return element.querySelector('img')
    }

    return null
  }

  /**
   * Handle SSR images that finished loading or failed before Vue hydrated.
   */
  onMounted(() => {
    unsubscribeHealthChange = onDomainHealthChange(() => {
      domainHealthVersion.value += 1
    })

    if (hasLoaded.value || hasExhausted.value) {
      return
    }

    const img = getImageElement()
    if (!img || !img.complete) {
      return
    }

    if (img.naturalWidth > 0) {
      onImageLoad()
      return
    }

    if (img.currentSrc || img.getAttribute('src')) {
      handleImageFailure()
    }
  })

  onBeforeUnmount(() => {
    isUnmounted = true

    if (unsubscribeHealthChange) {
      unsubscribeHealthChange()
      unsubscribeHealthChange = null
    }

    // Cancel any pending image requests - https://stackoverflow.com/a/28060352
    getImageElement()?.removeAttribute('src')
  })
</script>

<template>
  <NuxtPicture
    v-if="isUsingImgproxy"
    :key="currentSrc"
    ref="mediaElement"
    :alt="alt"
    :decoding="decoding"
    :height="height"
    :img-attrs="pictureImgAttrs as any"
    :loading="effectiveLoading"
    :preload="effectivePreload"
    :sizes="sizes"
    :src="currentSrc"
    :width="width"
    provider="imgproxy"
    @error="onImageError"
    @load="onImageLoad"
  />

  <NuxtImg
    v-else-if="currentSrc"
    :key="currentSrc"
    ref="mediaElement"
    :alt="alt"
    :class="imgClass"
    :decoding="decoding"
    :fetchpriority="fetchPriority"
    :height="height"
    :loading="effectiveLoading"
    :preload="effectivePreload"
    :referrerpolicy="referrerPolicy"
    :src="currentSrc"
    :style="imgStyle"
    :width="width"
    @error="onImageError"
    @load="onImageLoad"
  />
</template>
