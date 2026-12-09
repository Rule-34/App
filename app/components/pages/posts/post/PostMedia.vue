<script lang="ts" setup>
  import type { IPost, PostMediaType } from '~/assets/js/post.dto'
  import { vIntersectionObserver } from '@vueuse/components'
  import { isFluidPlayerLoaded, loadFluidPlayer, prefetchFluidPlayerWhenIdle } from '~/assets/js/fluid-player-loader'
  import { ArrowTopRightOnSquareIcon, CubeTransparentIcon, XMarkIcon } from '@heroicons/vue/20/solid'
  import {
    cleanMediaUrl,
    getCandidateSources,
    getMediaReferrerPolicy,
    isDomainDirectBlocked,
    onDomainHealthChange,
    recordDirectFailure,
    recordDirectSuccess,
    resetDomainBreaker
  } from '~/assets/js/media-resilience'

  const localePath = useLocalePath()
  const { t } = useI18n()
  const { hasPremiumAccess } = useUserData()
  const { autoplayAnimatedMedia } = useUserSettings()
  const { timesVideoHasRendered } = useEthics()
  const { wasCurrentPageSSR } = useSSRDetection()
  const { schedule: scheduleIdleTask } = useIdleTask()

  export interface PostMediaProps {
    postIndex: number

    mediaSrc: IPost['high_res_file']['url']
    mediaSrcHeight: IPost['high_res_file']['height'] | null
    mediaSrcWidth: IPost['high_res_file']['width'] | null
    mediaPosterSrc: string | null
    mediaType: PostMediaType
    mediaAlt: string

    /** Its origin only works through imgproxy, so the free preview uses it on client-side navigations too */
    premiumOnlyBooru?: boolean

    /** The post's page on its booru, where the booru's own player can play a video our page cannot */
    booruPostUrl?: string
  }

  const props = defineProps<PostMediaProps>()

  type MediaElementRef = HTMLElement | { $el?: Element } | null
  type FluidPlayerOptionsWithPlaybackRates = Partial<FluidPlayerOptions> & {
    layoutControls?: Partial<
      Omit<LayoutControls, 'controlBar'> & {
        controlBar?: Partial<LayoutControls['controlBar'] & { playbackRates: string[] }>
      }
    >
  }

  const mediaElement = shallowRef<MediaElementRef>(null)

  const rawMediaSrc = computed(() => cleanMediaUrl(props.mediaSrc) ?? '')
  const rawPosterSrc = computed(() => cleanMediaUrl(props.mediaPosterSrc) ?? '')

  const isAnimatedMedia = computed(
    () => props.mediaType === 'animated' || (props.mediaType === 'image' && /\.gif($|[?#])/i.test(rawMediaSrc.value))
  )
  const isImage = computed(() => props.mediaType === 'image' && !isAnimatedMedia.value)

  const isIndexZeroViaImgproxy = computed(
    () =>
      isImage.value &&
      (hasPremiumAccess.value || ((wasCurrentPageSSR.value || props.premiumOnlyBooru) && props.postIndex < 8))
  )

  // Index 0 renders through imgproxy for these posts. Premium then tries the origin itself (index 1) before the
  // public CDNs and our proxy; free posts skip the origin, since imgproxy already fetched it.
  const directCandidateIndex = computed(() => (isIndexZeroViaImgproxy.value ? (hasPremiumAccess.value ? 1 : -1) : 0))

  const isDirectRequest = computed(() => srcCandidateIndex.value === directCandidateIndex.value)

  const domainHealthVersion = shallowRef(0)

  // A failed direct request only counts against the domain breaker once a fallback candidate succeeds:
  // if the proxy fails too, the file is most likely gone (404) rather than the host blocking us.
  let pendingMediaDirectFailure = false
  let pendingPosterDirectFailure = false
  const hostBlockConfirmed = shallowRef(false)

  function confirmPendingMediaFailure() {
    if (!pendingMediaDirectFailure) return
    pendingMediaDirectFailure = false
    hostBlockConfirmed.value = true
    recordDirectFailure(rawMediaSrc.value, props.mediaType)
  }

  function confirmPendingPosterFailure() {
    if (!pendingPosterDirectFailure) return
    pendingPosterDirectFailure = false
    hostBlockConfirmed.value = true
    if (rawPosterSrc.value) {
      recordDirectFailure(rawPosterSrc.value, 'image')
    }
  }

  function clearPendingFailures() {
    pendingMediaDirectFailure = false
    pendingPosterDirectFailure = false
    hostBlockConfirmed.value = false
  }

  let posterProbeToken = 0
  let isUnmounted = false
  let activeProbe: HTMLImageElement | null = null
  let activeVideoProbe: HTMLVideoElement | null = null

  let unsubscribeHealthChange: (() => void) | null = null

  onMounted(() => {
    unsubscribeHealthChange = onDomainHealthChange(() => {
      domainHealthVersion.value += 1
    })
    probeVideoPoster()
  })

  const isDirectBlocked = computed(() => {
    void domainHealthVersion.value
    return isDomainDirectBlocked(rawMediaSrc.value, props.mediaType)
  })

  const isPosterDirectBlocked = computed(() => {
    void domainHealthVersion.value
    if (!rawPosterSrc.value) return false
    return isDomainDirectBlocked(rawPosterSrc.value, 'image')
  })

  const srcCandidates = computed(() => {
    const candidates = getCandidateSources({
      rawUrl: rawMediaSrc.value,
      mediaType: props.mediaType,
      isPremium: hasPremiumAccess.value
    })

    // The imgproxy attempt and the direct attempt use the same source URL
    return directCandidateIndex.value === 1 ? [candidates[0]!, ...candidates] : candidates
  })

  const posterCandidates = computed(() =>
    getCandidateSources({
      rawUrl: rawPosterSrc.value,
      mediaType: 'image',
      isPremium: hasPremiumAccess.value
    })
  )

  const getInitialSrcIndex = () =>
    !isIndexZeroViaImgproxy.value && isDirectBlocked.value && srcCandidates.value.length > 1 ? 1 : 0
  const getInitialPosterIndex = () => (isPosterDirectBlocked.value && posterCandidates.value.length > 1 ? 1 : 0)

  const srcCandidateIndex = shallowRef(getInitialSrcIndex())
  const posterCandidateIndex = shallowRef(getInitialPosterIndex())

  const localSrc = computed(() => srcCandidates.value[srcCandidateIndex.value] ?? rawMediaSrc.value)
  const localPosterSrc = computed(
    () => posterCandidates.value[posterCandidateIndex.value] ?? (rawPosterSrc.value || undefined)
  )

  const firstPartyHosts = useFirstPartyHosts()
  const mediaReferrerPolicy = computed(() => getMediaReferrerPolicy(localSrc.value, firstPartyHosts))
  const posterReferrerPolicy = computed(() => getMediaReferrerPolicy(localPosterSrc.value, firstPartyHosts))

  function probeVideoPoster() {
    if (import.meta.server || isUnmounted || !isVideo.value || !posterCandidates.value.length) {
      return
    }

    posterProbeToken += 1
    const currentToken = posterProbeToken

    stopPosterProbe()

    const candidateIdx = posterCandidateIndex.value

    function probeCandidate(idx: number) {
      if (isUnmounted || currentToken !== posterProbeToken || idx >= posterCandidates.value.length) {
        return
      }

      const candidateUrl = posterCandidates.value[idx]
      if (!candidateUrl) return

      const probe = new Image()
      activeProbe = probe
      probe.referrerPolicy = getMediaReferrerPolicy(candidateUrl, firstPartyHosts)

      probe.onload = () => {
        if (isUnmounted || currentToken !== posterProbeToken) return
        activeProbe = null
        posterCandidateIndex.value = idx
        if (idx === 0 && rawPosterSrc.value) {
          pendingPosterDirectFailure = false
          recordDirectSuccess(rawPosterSrc.value, 'image')
        } else if (idx > 0) {
          confirmPendingPosterFailure()
        }
      }

      probe.onerror = () => {
        if (isUnmounted || currentToken !== posterProbeToken) return
        activeProbe = null
        if (idx === 0 && !isPosterDirectBlocked.value && rawPosterSrc.value) {
          pendingPosterDirectFailure = true
        }
        const nextIdx = idx + 1
        if (nextIdx < posterCandidates.value.length) {
          probeCandidate(nextIdx)
          return
        }

        probeVideoSource(currentToken)
      }

      probe.src = candidateUrl
    }

    probeCandidate(candidateIdx)
  }

  function stopPosterProbe() {
    if (activeProbe) {
      activeProbe.onload = null
      activeProbe.onerror = null
      activeProbe.src = ''
      activeProbe = null
    }
  }

  function stopVideoProbe() {
    if (!activeVideoProbe) return
    activeVideoProbe.onloadedmetadata = null
    activeVideoProbe.onerror = null
    activeVideoProbe.removeAttribute('src')
    activeVideoProbe.load()
    activeVideoProbe = null
  }

  /**
   * Videos use preload="none", so a blocked file stays silent until played. Once every poster candidate has failed,
   * check the video itself (metadata only) and raise the error card right away if it cannot load either.
   * A dead poster alone must not hide a video that still plays.
   */
  function probeVideoSource(token: number) {
    const src = localSrc.value

    if (import.meta.server || isUnmounted || !isVideo.value || !src || mediaHasLoaded.value || hasError.value) {
      return
    }

    stopVideoProbe()

    const probe = document.createElement('video')
    activeVideoProbe = probe
    probe.preload = 'metadata'

    probe.onloadedmetadata = () => {
      const isStale = isUnmounted || token !== posterProbeToken || activeVideoProbe !== probe
      stopVideoProbe()

      if (isStale) return

      if (srcCandidateIndex.value > 0) {
        confirmPendingMediaFailure()
      } else if (isDirectRequest.value && rawMediaSrc.value) {
        // preload="none" never emits loadeddata, so this probe is the only direct-success signal before playback
        pendingMediaDirectFailure = false
        recordDirectSuccess(rawMediaSrc.value, props.mediaType)
      }
    }

    probe.onerror = () => {
      const isStale = isUnmounted || token !== posterProbeToken || activeVideoProbe !== probe
      stopVideoProbe()

      if (isStale || mediaHasLoaded.value || hasError.value) {
        return
      }

      if (srcCandidateIndex.value === 0 && isDirectRequest.value && !isDirectBlocked.value) {
        pendingMediaDirectFailure = true
      }

      if (srcCandidateIndex.value + 1 < srcCandidates.value.length) {
        srcCandidateIndex.value += 1
        destroyVideoPlayer()
        nextTick(() => probeVideoSource(token))
        return
      }

      error.value = new Error(t('errors.mediaLoadError'))
    }

    probe.src = src
  }

  const useIframePlayer = shallowRef(false)

  /** Moves to the next candidate, skipping the origin when the breaker says it is blocked. */
  function advanceToNextCandidate() {
    let next = srcCandidateIndex.value + 1

    if (next === directCandidateIndex.value && isDirectBlocked.value) {
      next += 1
    }

    if (next >= srcCandidates.value.length) {
      return false
    }

    srcCandidateIndex.value = next
    return true
  }

  // When the domain breaker trips while cards are mounted, pending direct requests move on to the first fallback
  watch(isDirectBlocked, (blocked) => {
    if (blocked && !mediaHasLoaded.value && !hasError.value && isDirectRequest.value) {
      if (advanceToNextCandidate() && isVideo.value) {
        reloadVideoPlayer(false)
      }
    }
  })

  watch(isPosterDirectBlocked, (blocked) => {
    if (blocked) {
      if (posterCandidateIndex.value === 0 && posterCandidates.value.length > 1) {
        posterCandidateIndex.value = 1
      }
    }
  })

  watch([() => props.mediaSrc, () => props.mediaPosterSrc], () => {
    srcCandidateIndex.value = getInitialSrcIndex()
    posterCandidateIndex.value = getInitialPosterIndex()
    useIframePlayer.value = false
    mediaHasLoaded.value = false
    error.value = null
    clearPendingFailures()
    posterProbeToken += 1
    stopVideoProbe()
    probeVideoPoster()

    // The keyed <video> is recreated for the new source, so drop the player bound to the old one
    destroyVideoPlayer()
  })

  const error = ref<Error | null>(null)
  const hasError = computed(() => error.value !== null)

  const isVideo = computed(() => props.mediaType === 'video')
  const postImageSizes = {
    sm: '400px',
    md: '768px'
  }
  const isLikelyLcpMedia = computed(() => props.postIndex === 0)
  const mediaDecoding = computed(() => (props.postIndex < 3 ? undefined : 'async'))
  const mediaFetchPriority = computed(() => (isLikelyLcpMedia.value ? 'high' : undefined))
  const mediaLoading = computed(() => (isLikelyLcpMedia.value ? 'eager' : 'lazy'))
  const mediaPreload = computed(() => (isLikelyLcpMedia.value ? { fetchPriority: 'high' as const } : false))
  const mediaSrcHeightAttribute = computed(() => props.mediaSrcHeight ?? undefined)
  const mediaSrcWidthAttribute = computed(() => props.mediaSrcWidth ?? undefined)
  const booruPostDomain = computed(() => (props.booruPostUrl ? URL.parse(props.booruPostUrl)?.hostname : undefined))
  const mediaAspectRatio = computed(() =>
    props.mediaSrcWidth && props.mediaSrcHeight ? `${props.mediaSrcWidth}/${props.mediaSrcHeight}` : undefined
  )
  const isShortMedia = computed(() => {
    if (!props.mediaSrcWidth || !props.mediaSrcHeight) {
      return false
    }

    return props.mediaSrcWidth / props.mediaSrcHeight >= 1.15
  })
  const lcpVideoPosterPreloadLinks = computed(() => {
    if (!isLikelyLcpMedia.value || !isVideo.value || !localPosterSrc.value) {
      return []
    }

    return [
      {
        rel: 'preload',
        as: 'image' as const,
        // cleanMediaUrl decodes %20 in local paths, but absolute URLs are already encoded
        href: localPosterSrc.value.startsWith('/') ? encodeURI(localPosterSrc.value) : localPosterSrc.value,
        fetchpriority: 'high' as const
      }
    ]
  })

  useHead(() => ({
    link: lcpVideoPosterPreloadLinks.value
  }))

  let videoPlayer: FluidPlayerInstance | undefined
  let videoPlayerInitPromise: Promise<void> | null = null
  let videoPlayerIdleScheduled = false
  let videoPlayerInitTimeout: number | null = null
  let hasCountedVideoRender = false

  const isAnimatedMediaLoading = ref(false)
  const isAnimatedMediaPlaying = ref(false)
  const mediaHasLoaded = ref(false)

  onMounted(() => {
    if (isVideo.value) {
      prefetchFluidPlayerWhenIdle()
    }

    const resolvedMediaElement = getResolvedMediaElement()

    if (!resolvedMediaElement) {
      return
    }

    if (isAnimatedMedia.value && autoplayAnimatedMedia.value && !isAnimatedMediaPlaying.value) {
      startPlayingAnimatedMedia()
    }
  })

  onBeforeUnmount(() => {
    isUnmounted = true

    if (unsubscribeHealthChange) {
      unsubscribeHealthChange()
      unsubscribeHealthChange = null
    }

    stopPosterProbe()
    stopVideoProbe()

    if (videoPlayerInitTimeout !== null) {
      window.clearTimeout(videoPlayerInitTimeout)
      videoPlayerInitTimeout = null
      videoPlayerIdleScheduled = false
    }

    // The video element can already be gone (error card, sandbox), so destroy before the element check
    destroyVideoPlayer()

    let finalMediaElement = getResolvedMediaElement()

    if (finalMediaElement == null) {
      return
    }

    if (isImage.value || isAnimatedMedia.value) {
      // If its a picture, get the img element
      if (finalMediaElement instanceof HTMLPictureElement) {
        finalMediaElement = finalMediaElement.querySelector('img')
      }

      if (!finalMediaElement) {
        return
      }

      // Cancel any pending media requests - https://stackoverflow.com/a/28060352
      finalMediaElement.removeAttribute('src')
    }

    //
    else if (isVideo.value) {
      getVideoElement()?.pause()
    }
  })

  function onVideoPlay(event: Event) {
    const current = (event.currentTarget || event.target) as HTMLVideoElement | null
    if (!current) {
      return
    }

    pauseOtherVideos(current)
  }

  function pauseOtherVideos(except?: HTMLVideoElement) {
    document.querySelectorAll('video').forEach((v) => {
      if (v !== except && !v.paused) {
        v.pause()
      }
    })
  }

  async function createVideoPlayer() {
    const videoElement = getVideoElement()

    if (!videoElement) {
      throw new Error('Media element not found')
    }

    if (!isVideo.value) {
      throw new Error('Media is not a video')
    }

    const fluidPlayerModule = await loadFluidPlayer()

    const initializedVideoElement = getVideoElement()

    if (isUnmounted || !initializedVideoElement) {
      return
    }

    const fluidPlayer = fluidPlayerModule.default
    const adList: NonNullable<VastOptions['adList']> = []

    const fluidPlayerOptions: FluidPlayerOptionsWithPlaybackRates = {
      layoutControls: {
        primaryColor: 'rgba(0, 0, 0, 0.7)',

        fillToContainer: true,

        // Round only the top, like the card; Fluid applies it to its wrapper and the video.
        // It takes any CSS border-radius shorthand at runtime, its typings only allow a number.
        roundedCorners: '6px 6px 0 0' as unknown as number,

        preload: 'none',

        loop: true,

        playbackRateEnabled: true,

        allowTheatre: false,

        autoRotateFullScreen: true,

        // Fix: Opening in fullscreen when searching something with "F"
        keyboardControl: false,

        controlBar: {
          autoHide: true,

          playbackRates: ['x2', 'x1.5', 'x1', 'x0.75', 'x0.5', 'x0.25']
        },

        contextMenu: {
          controls: true,

          links: [
            {
              label: t('media.removeAds'),
              href: localePath('/premium?utm_source=internal&utm_medium=player-context-menu#pricing')
            },
            {
              label: t('media.download'),
              href: localSrc.value
            }
          ]
        },

        miniPlayer: {
          enabled: false
        }
      },

      onBeforeXMLHttpRequest(request) {
        request.withCredentials = false
      },

      vastOptions: {
        adText: t('media.adText'),

        vastAdvanced: {
          /**
           * Handle empty VAST
           */
          vastVideoEndedCallback() {
            const currentVideoElement = getVideoElement()

            if (!currentVideoElement?.src.endsWith('/null')) {
              return
            }

            currentVideoElement.src = localSrc.value
            videoPlayer?.play()
          }
        },

        adList
      }
    }

    if (!hasPremiumAccess.value) {
      // Count each mounted video once, not on every fallback/retry player re-creation
      if (!hasCountedVideoRender) {
        hasCountedVideoRender = true
        timesVideoHasRendered.value++
      }

      // Only show pause roll ads every 2 videos
      if (timesVideoHasRendered.value % 2 === 0) {
        adList.push(
          // In-Video Banner
          {
            roll: 'onPauseRoll',
            vastTag:
              /**
               * ExoClick
               * Pros:
               * Cons: Low revenue (7)
               */
              'https://s.magsrv.com/splash.php?idzone=5386214'
          }
        )
      }
      //

      // Only show preroll ads after 3 videos, and every 3 videos
      if (timesVideoHasRendered.value > 3 && timesVideoHasRendered.value % 3 === 0) {
        adList.push(
          // In-Stream Video
          {
            roll: 'preRoll',
            vastTag:
              /**
               * ExoClick
               * Pros:
               * Cons: Low revenue (9)
               */
              'https://s.magsrv.com/splash.php?idzone=5386496'

            /**
             * HilltopAds
             * Pros:
             * Cons: Low revenue (4)
             */
            // 'https://ellipticaltrack.com/dCm.FXz/doGMNPv/Z-GhUX/OermX9/u-ZqUEltk/PYTgYBy/ODTZQI5oNHDDEHtdNbjLIS5eNvDhk/0uMGgu?limit=1'

            /**
             * Clickadu
             * Pros:
             * Cons:
             */
            // 'https://anewfeedliberty.com/ceef/gdt3g0/tbt/2034767/tlk.xml'

            /**
             * AdSession
             * Pros:
             * Cons:
             */
            // 'https://s.eunow4u.com/v1/vast.php?idzone=2310'
          }
        )
      }
    }

    videoPlayer = fluidPlayer(initializedVideoElement, fluidPlayerOptions)

    // Fluid clips its wrapper (overflow: hidden), which cuts off the right-click menu near the edges. Without the clip
    // the inline-block wrapper sits on the text baseline and leaves a gap under the video, so align it to the top.
    const wrapper = initializedVideoElement.closest<HTMLElement>('.fluid_video_wrapper')
    wrapper?.style.setProperty('overflow', 'visible')
    wrapper?.style.setProperty('vertical-align', 'top')

    // TODO: Handle poster error
  }

  function initializeVideoPlayer() {
    if (videoPlayer || videoPlayerInitPromise) {
      return videoPlayerInitPromise
    }

    videoPlayerInitPromise = createVideoPlayer()
      .catch((initError) => {
        // Dynamic import or player initialization failed; the native video remains usable.
        if (import.meta.dev) {
          console.error('[PostMedia] Fluid Player failed to initialize', initError)
        }
      })
      .finally(() => {
        videoPlayerInitPromise = null
      })

    return videoPlayerInitPromise
  }

  function scheduleVideoPlayerInitialization(delay = 1200, timeout = 4000) {
    if (videoPlayer || videoPlayerInitPromise) {
      return
    }

    // The deferral below only protects the cold page load. Once Fluid Player is in memory, upgrade right away
    // so videos scrolled into view never show the native player first, even if an idle upgrade is still queued
    // (its callback re-checks the player state, so it cannot initialize twice).
    if (isFluidPlayerLoaded()) {
      initializeVideoPlayer()
      return
    }

    if (videoPlayerIdleScheduled) {
      return
    }

    videoPlayerIdleScheduled = true

    videoPlayerInitTimeout = window.setTimeout(() => {
      videoPlayerInitTimeout = null

      scheduleIdleTask(() => {
        videoPlayerIdleScheduled = false

        // No viewport check on purpose: once queued, upgrade even if scrolled away, so the player never
        // visibly swaps in over the native one while the user scrolls past.
        if (isUnmounted || videoPlayer || videoPlayerInitPromise || !getVideoElement() || !isVideo.value) {
          return
        }

        initializeVideoPlayer()
      }, timeout)
    }, delay)
  }

  function destroyVideoPlayer() {
    if (!videoPlayer) {
      return
    }

    videoPlayer.destroy()
    videoPlayer = undefined
  }

  async function reloadVideoPlayer(shouldPlay: boolean = false) {
    await nextTick()
    destroyVideoPlayer()

    await nextTick()
    try {
      await initializeVideoPlayer()
    } catch {
      // Player re-creation failed
      return
    }

    if (shouldPlay) {
      await nextTick()
      videoPlayer?.play()
    }
  }

  function startPlayingAnimatedMedia() {
    isAnimatedMediaLoading.value = true
    isAnimatedMediaPlaying.value = true
  }

  function onMediaError(payload: string | Event) {
    if (hasError.value) {
      return
    }

    if (!(payload instanceof Event)) {
      error.value = new Error(t('errors.mediaLoadError'))
      return
    }

    const targetElement = payload.target as HTMLElement | null
    const isImageTag = targetElement instanceof HTMLImageElement || targetElement?.tagName === 'IMG'
    const isVideoTag = targetElement instanceof HTMLVideoElement || targetElement?.tagName === 'VIDEO'
    const target = (isImageTag || isVideoTag ? targetElement : null) as HTMLImageElement | HTMLVideoElement | null

    if (!target?.src) {
      return
    }

    // Ignore bogus /null src generated when video players reset on loop/end
    if (isVideoTag && target.src.endsWith('/null')) {
      if (localSrc.value && !localSrc.value.endsWith('/null')) {
        target.src = localSrc.value
      }
      return
    }

    // Never treat post-playback completion events on videos as media load failures
    if (isVideoTag && (target as HTMLVideoElement).ended) {
      return
    }

    // Reset loading state if there's an error with GIF
    if (isAnimatedMedia.value && isAnimatedMediaPlaying.value) {
      isAnimatedMediaLoading.value = false
    }

    if (isAnimatedMedia.value && !isAnimatedMediaPlaying.value) {
      if (posterCandidateIndex.value === 0 && !isPosterDirectBlocked.value && rawPosterSrc.value) {
        pendingPosterDirectFailure = true
      }

      if (posterCandidateIndex.value + 1 < posterCandidates.value.length) {
        posterCandidateIndex.value += 1
        return
      }

      return
    }

    // A host that already served the video is not at fault for a later stall (a loaded animated poster says nothing
    // about the GIF itself)
    if (isDirectRequest.value && !isDirectBlocked.value && !(isVideo.value && mediaHasLoaded.value)) {
      pendingMediaDirectFailure = true
    }

    if (advanceToNextCandidate()) {
      if (isVideo.value) {
        reloadVideoPlayer(true)
      }
      return
    }

    if (isVideo.value && posterCandidateIndex.value === 0 && posterCandidates.value.length > 1) {
      posterCandidateIndex.value = 1
    }

    error.value = new Error(t('errors.mediaLoadError'))
  }

  // Blame the host only when it is plausible: videos (single source, hotlink blocks are the norm),
  // a tripped breaker, or a direct failure that a fallback proxy then loaded successfully.
  const showHostBlockHint = computed(() => isVideo.value || isDirectBlocked.value || hostBlockConfirmed.value)

  function manuallyReloadMedia() {
    resetDomainBreaker(rawMediaSrc.value, props.mediaType)
    if (rawPosterSrc.value) {
      resetDomainBreaker(rawPosterSrc.value, 'image')
    }

    srcCandidateIndex.value = 0
    useIframePlayer.value = false
    mediaHasLoaded.value = false
    error.value = null
    clearPendingFailures()

    if (isVideo.value) {
      posterCandidateIndex.value = 0

      nextTick(async () => {
        probeVideoPoster()
        await reloadVideoPlayer()
        getVideoElement()?.load()
      })
    } else {
      posterCandidateIndex.value = 0
    }
  }

  function playInIframe() {
    pauseOtherVideos()
    useIframePlayer.value = true
    error.value = null
  }

  function closeIframePlayer() {
    useIframePlayer.value = false
    error.value = new Error(t('errors.mediaLoadError'))
  }

  function onIframeIntersectionObserver(entries: IntersectionObserverEntry[]) {
    if (document.fullscreenElement) {
      return
    }

    const entry = entries[0]
    if (!entry) {
      return
    }

    if (!entry.isIntersecting && useIframePlayer.value) {
      closeIframePlayer()
    }
  }

  /**
   * Stops videos when they are out of the viewport
   */
  function onVideoIntersectionObserver(entries: IntersectionObserverEntry[]) {
    // Skip on fullscreen
    if (document.fullscreenElement) {
      return
    }

    const entry = entries[0]

    if (!entry) {
      return
    }

    if (entry.isIntersecting) {
      scheduleVideoPlayerInitialization(isLikelyLcpMedia.value ? 1200 : 1600)
      return
    }

    if (videoPlayerInitTimeout !== null) {
      window.clearTimeout(videoPlayerInitTimeout)
      videoPlayerInitTimeout = null
      videoPlayerIdleScheduled = false
    }

    getVideoElement()?.pause()
    try {
      videoPlayer?.pause()
    } catch {
      // The player may already be torn down
    }
  }

  function onMediaLoad() {
    mediaHasLoaded.value = true

    const isShowingPoster = isAnimatedMedia.value && !isAnimatedMediaPlaying.value
    const isDirectCandidate = isShowingPoster ? posterCandidateIndex.value === 0 : isDirectRequest.value
    const rawTargetSrc = isShowingPoster ? rawPosterSrc.value || props.mediaPosterSrc : rawMediaSrc.value

    if (isDirectCandidate && rawTargetSrc) {
      if (isShowingPoster) {
        pendingPosterDirectFailure = false
      } else {
        pendingMediaDirectFailure = false
      }
      recordDirectSuccess(rawTargetSrc, isShowingPoster ? 'image' : props.mediaType)
    } else if (isShowingPoster) {
      confirmPendingPosterFailure()
    } else {
      confirmPendingMediaFailure()
    }

    // Clear loading state if it's a GIF
    if (isAnimatedMedia.value && isAnimatedMediaPlaying.value) {
      isAnimatedMediaLoading.value = false
    }
  }

  /**
   * Fix: Handle SSR case where media has loaded but this script hasn't run yet
   */
  onMounted(() => {
    // Only apply to regular images, not GIFs (we want GIFs to show the poster first)
    if (!isImage.value) {
      return
    }

    const mediaImageElement = getMediaImageElement()

    if (!mediaImageElement) {
      return
    }

    if (!mediaImageElement.complete) {
      return
    }

    mediaHasLoaded.value = true
  })

  function getResolvedMediaElement(): HTMLElement | null {
    const value = mediaElement.value

    if (value instanceof HTMLElement) {
      return value
    }

    if (value?.$el instanceof HTMLElement) {
      return value.$el
    }

    return null
  }

  function getMediaImageElement(): HTMLImageElement | null {
    const element = getResolvedMediaElement()

    if (element instanceof HTMLImageElement) {
      return element
    }

    if (element instanceof HTMLPictureElement) {
      return element.querySelector('img')
    }

    return null
  }

  function getVideoElement(): HTMLVideoElement | null {
    const element = getResolvedMediaElement()

    return element instanceof HTMLVideoElement ? element : null
  }
</script>

<template>
  <div :style="mediaAspectRatio ? `aspect-ratio: ${mediaAspectRatio};` : undefined">
    <template v-if="hasError">
      <div
        :class="isShortMedia ? 'px-4 py-4 sm:px-5 sm:py-4.5' : 'px-4 py-6 sm:px-6 sm:py-8'"
        :style="mediaAspectRatio ? `aspect-ratio: ${mediaAspectRatio};` : undefined"
        class="relative flex h-full min-h-[200px] w-full flex-col items-center justify-center overflow-hidden rounded-t-md bg-linear-to-b from-base-900/60 via-base-950 to-base-1000 text-center select-none"
      >
        <div
          :class="isShortMedia ? 'gap-3 sm:gap-3.5' : 'gap-4 sm:gap-5'"
          class="relative z-10 flex w-full max-w-sm flex-col items-center justify-center"
        >
          <div class="flex flex-col items-center space-y-1 text-center">
            <h3 class="text-base font-semibold tracking-wide text-base-content-highlight">
              {{ error?.message || t('errors.mediaLoadError') }}
            </h3>
            <p
              v-if="showHostBlockHint"
              class="max-w-[300px] text-xs text-base-content/80"
            >
              {{ t('media.hostBlocksDirectAccess') }}
            </p>
          </div>

          <div class="flex w-full flex-col gap-2.5">
            <!-- Premium bypasses host blocks automatically, so it is the one filled action -->
            <NuxtLink
              v-if="!hasPremiumAccess"
              :href="localePath('/premium?utm_source=internal&utm_medium=media-error#pricing')"
              class="inline-flex min-h-[40px] w-full items-center justify-center rounded-md bg-primary-700 px-4 py-2 text-center text-sm font-semibold text-base-content-highlight shadow-sm transition-colors hover:bg-primary-600 hover:hover-text-util focus-visible:focus-outline-util active:bg-primary-800"
            >
              <span>{{ t('media.getPremium') }} {{ t('media.toBypassBlocks') }}</span>
            </NuxtLink>

            <div class="flex w-full items-center gap-2.5">
              <!-- Workaround: load the file in a sandboxed frame (skips the player and its ads) -->
              <button
                v-if="rawMediaSrc"
                :class="
                  hasPremiumAccess
                    ? 'bg-primary-700 text-base-content-highlight shadow-sm hover:bg-primary-600 active:bg-primary-800'
                    : 'text-base-content ring-1 ring-base-0/20 hover:hover-bg-util'
                "
                class="inline-flex min-h-[38px] flex-1 items-center justify-center rounded-md px-3 py-1.5 text-sm transition-colors hover:hover-text-util focus-visible:focus-outline-util"
                :title="t('media.viewInSandboxHint')"
                type="button"
                @click="playInIframe"
              >
                <CubeTransparentIcon
                  class="mr-1.5 h-4 w-4 shrink-0"
                  aria-hidden="true"
                />
                <span class="truncate">{{ t('media.viewInSandbox') }}</span>
              </button>

              <a
                v-if="rawMediaSrc"
                :href="rawMediaSrc"
                class="inline-flex min-h-[38px] flex-1 items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-sm text-base-content ring-1 ring-base-0/20 transition-colors hover:hover-bg-util hover:hover-text-util focus-visible:focus-outline-util"
                rel="noopener noreferrer"
                target="_blank"
              >
                <ArrowTopRightOnSquareIcon
                  class="h-3.5 w-3.5 shrink-0 text-base-content"
                  aria-hidden="true"
                />
                <span class="truncate">{{ t('media.openNewTab') }}</span>
              </a>
            </div>

            <!-- Demoted to links on one line, so the card keeps its height -->
            <div class="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-xs">
              <button
                class="text-base-content underline hover:hover-text-util focus-visible:focus-outline-util"
                type="button"
                @click="manuallyReloadMedia"
              >
                {{ t('media.tryAgain') }}
              </button>

              <!-- Danbooru serves files with a CSP sandbox, which leaves Safari/iOS no working controls in the sandbox
                   or a new tab; the booru's own page plays them -->
              <a
                v-if="isVideo && booruPostUrl && booruPostDomain"
                :href="booruPostUrl"
                class="text-base-content underline hover:hover-text-util focus-visible:focus-outline-util"
                rel="noopener noreferrer"
                target="_blank"
              >
                {{ t('source.viewOnBooru', { domain: booruPostDomain }) }}
              </a>
            </div>
          </div>
        </div>
      </div>
    </template>

    <div
      v-else-if="useIframePlayer"
      v-intersection-observer="onIframeIntersectionObserver"
      :style="mediaAspectRatio ? `aspect-ratio: ${mediaAspectRatio};` : undefined"
      class="group relative flex h-full min-h-[200px] w-full flex-col items-center justify-center overflow-hidden rounded-t-md bg-base-950"
    >
      <button
        :aria-label="t('common.close') || 'Close'"
        class="absolute top-2.5 right-2.5 z-20 flex h-7 w-7 items-center justify-center rounded-full bg-base-950/80 text-base-content ring-1 ring-base-0/20 backdrop-blur-md transition-colors hover:bg-base-900 hover:text-base-content-highlight focus-visible:focus-outline-util"
        type="button"
        @click="closeIframePlayer"
      >
        <XMarkIcon
          class="h-4 w-4"
          aria-hidden="true"
        />
      </button>

      <!-- No allow-scripts: next to allow-same-origin it lets a file that redirects to one of our own URLs escape the
           sandbox. The cost is WebKit (Safari, iOS), whose built-in media controls need scripts, so videos play here
           in Chromium and Firefox only; the error card links to the booru's own page instead. -->
      <iframe
        :src="rawMediaSrc"
        :height="mediaSrcHeightAttribute"
        :width="mediaSrcWidthAttribute"
        :title="mediaAlt || 'Video Player'"
        class="block w-full flex-1 rounded-t-md border-0 bg-base-1000"
        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen"
        allowfullscreen
        loading="lazy"
        :referrerpolicy="getMediaReferrerPolicy(rawMediaSrc, firstPartyHosts)"
        sandbox="allow-same-origin"
      />
    </div>

    <!-- Image -->
    <!-- TODO: Fix very large images not being on screen so not loaded -->
    <div
      v-else-if="isImage"
      :class="
        !(wasCurrentPageSSR && postIndex < 8) && [
          mediaHasLoaded ? 'opacity-100' : 'opacity-0',
          'transition-opacity duration-700 ease-in-out'
        ]
      "
    >
      <NuxtPicture
        v-if="isIndexZeroViaImgproxy && srcCandidateIndex === 0"
        ref="mediaElement"
        :alt="mediaAlt"
        :decoding="mediaDecoding"
        :height="mediaSrcHeightAttribute"
        :img-attrs="
          {
            class: 'h-auto w-full rounded-t-md',
            style: mediaAspectRatio ? 'aspect-ratio: ' + mediaAspectRatio : undefined,
            fetchpriority: mediaFetchPriority,
            referrerpolicy: mediaReferrerPolicy
          } as any
        "
        :loading="mediaLoading"
        :preload="mediaPreload"
        :sizes="postImageSizes"
        :src="localSrc"
        :width="mediaSrcWidthAttribute"
        provider="imgproxy"
        @error="onMediaError"
        @load="onMediaLoad"
      />

      <NuxtImg
        v-else
        ref="mediaElement"
        :alt="mediaAlt"
        :decoding="mediaDecoding"
        :fetchpriority="mediaFetchPriority"
        :height="mediaSrcHeightAttribute"
        :loading="mediaLoading"
        :preload="mediaPreload"
        :src="localSrc"
        :style="mediaAspectRatio ? `aspect-ratio: ${mediaAspectRatio};` : undefined"
        :width="mediaSrcWidthAttribute"
        class="h-auto w-full rounded-t-md"
        :referrerpolicy="mediaReferrerPolicy"
        @error="onMediaError"
        @load="onMediaLoad"
      />
    </div>

    <!-- Animated (GIF) -->
    <div
      v-else-if="isAnimatedMedia"
      class="relative"
    >
      <NuxtImg
        ref="mediaElement"
        :alt="mediaAlt"
        :decoding="mediaDecoding"
        :fetchpriority="mediaFetchPriority"
        :height="mediaSrcHeightAttribute"
        :loading="mediaLoading"
        :preload="mediaPreload"
        :src="isAnimatedMediaPlaying ? localSrc : localPosterSrc"
        :style="mediaAspectRatio ? `aspect-ratio: ${mediaAspectRatio};` : undefined"
        :width="mediaSrcWidthAttribute"
        class="h-auto w-full rounded-t-md"
        :referrerpolicy="isAnimatedMediaPlaying ? mediaReferrerPolicy : posterReferrerPolicy"
        @error="onMediaError"
        @load="onMediaLoad"
      />

      <!-- Loading indicator for GIFs -->
      <div
        v-if="isAnimatedMediaLoading && isAnimatedMediaPlaying"
        class="absolute inset-0 flex items-center justify-center rounded-t-md bg-black/20"
      >
        <span class="sr-only"> {{ t('media.loadingMedia') }} </span>

        <span class="rounded-full bg-black/65 p-2">
          <svg
            aria-hidden="true"
            class="h-12 w-12 animate-spin text-white"
            fill="none"
            viewBox="0 0 24 24"
            xmlns="http://www.w3.org/2000/svg"
          >
            <circle
              class="opacity-25"
              cx="12"
              cy="12"
              r="10"
              stroke="currentColor"
              stroke-width="4"
            />
            <path
              class="opacity-75"
              d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
              fill="currentColor"
            />
          </svg>
        </span>
      </div>

      <!-- Play button overlay - only shown when GIF is not playing -->
      <button
        v-if="!isAnimatedMediaPlaying"
        :aria-label="t('media.play')"
        class="absolute inset-0 flex items-center justify-center rounded-t-md bg-black/20"
        type="button"
        @click="startPlayingAnimatedMedia"
      >
        <span class="rounded-full bg-black/65 p-2">
          <svg
            aria-hidden="true"
            class="h-12 w-12 text-white"
            fill="currentColor"
            viewBox="0 0 24 24"
            xmlns="http://www.w3.org/2000/svg"
          >
            <path d="M8 5v14l11-7z" />
          </svg>
        </span>
      </button>
    </div>

    <!-- Video -->
    <div
      v-else-if="isVideo"
      :key="localSrc"
    >
      <!-- TODO: Add load animation -->
      <video
        ref="mediaElement"
        v-intersection-observer="[onVideoIntersectionObserver, { rootMargin: '100px' }]"
        :height="mediaSrcHeightAttribute"
        :poster="localPosterSrc"
        :src="localSrc"
        :style="mediaAspectRatio ? `aspect-ratio: ${mediaAspectRatio};` : undefined"
        :width="mediaSrcWidthAttribute"
        class="h-auto w-full rounded-t-md"
        controls
        loop
        playsinline
        preload="none"
        @play="onVideoPlay"
        @error="onMediaError"
        @loadeddata="onMediaLoad"
        @focus="initializeVideoPlayer"
        @pointerdown="initializeVideoPlayer"
        @pointerenter="initializeVideoPlayer"
      />
    </div>
  </div>
</template>
