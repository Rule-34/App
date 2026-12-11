# Images, video and Fluid Player

Read before changing image/video delivery, media proxies, referrer policy or Fluid Player layout. Linked from the root [AGENTS.md](../AGENTS.md), which keeps the short rules; this file has the full detail.

## Images

A custom `imgproxy` provider is registered for `<NuxtImg>` (see `nuxt.config.ts` → `image.providers`). Images are
deliberately generated at 1x density only (webp format) to reduce bandwidth.

- `@nuxt/image` v2 supports `preload: { fetchPriority: 'high' }`. Use the module API for image preload priority instead
  of patching rendered HTML in Nitro.
- `PostMedia` uses imgproxy for SSR post images, including local development. Non-premium SPA navigations keep the direct
  image path; validate image delivery in an environment where imgproxy can resolve the source URL.
- Gelbooru media is routed through Cloudflare Worker media proxies before imgproxy because Gelbooru rate-limits the VM
  egress IP. Worker fetches must use clean upstream headers instead of forwarding inbound `CF-*`, `X-Forwarded-*`,
  `X-Real-IP`, cookies, or authorization headers; leaked caller metadata can make imgproxy fetches return `429`.

- `<video>` has no `referrerpolicy` attribute, so videos follow the page policy. By agreement e621 gets the origin
  referrer and no other booru does: `useBooruReferrerPolicy` (called once in `app/app.vue`) renders a single
  `<meta name="referrer">`, `origin` on `/posts/e621.net` routes and `no-referrer` everywhere else. A meta tag, unlike a
  route-rule header, follows client-side navigation, and it must never be removed because removing a referrer meta does
  not revert the policy. Give it no `key`: the SSR tag has none, so the client would append a duplicate. Post media
  sets its own per-element policy (`getMediaReferrerPolicy`) and favicons (third-party) are pinned to `no-referrer`;
  our own scripts and the ad scripts are not.

## Fluid Player layout

- Fluid wraps the `<video>` in an inline-block `.fluid_video_wrapper` and sets `overflow: hidden` plus `roundedCorners`
  (any CSS radius string at runtime) inline. `PostMedia` lifts the clip so the context menu can escape and sets
  `vertical-align: top`; without it the wrapper sits on the text baseline and adds a ~6px gap, shifting content when the
  upgrade happens. Check layout shift with a `PerformanceObserver` or Lighthouse.
