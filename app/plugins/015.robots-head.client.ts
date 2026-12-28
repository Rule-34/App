import { defineNuxtPlugin, injectHead } from '#imports'

export default defineNuxtPlugin({
  name: 'robots-head',
  parallel: true,
  setup() {
    const head = injectHead()
    let updatedDuringRender = false

    head.hooks.hook('entries:updated', () => {
      if (head._domUpdatePromise) {
        updatedDuringRender = true
      }
    })

    // Unhead only registers a DOM removal side effect for an SSR tag once a client entry renders it.
    // Navigating away from an SSR-noindexed empty page before the first client render leaves the SSR
    // `<meta name="robots">` in `<head>` and in `elMap` untracked.
    head.hooks.hook('dom:rendered', ({ renders }) => {
      const hasRobotsMeta = renders.some(
        ({ shouldRender, tag }) =>
          shouldRender &&
          tag.tag === 'meta' &&
          typeof tag.props.name === 'string' &&
          tag.props.name.toLowerCase() === 'robots'
      )

      if (!hasRobotsMeta) {
        const staleTags = [...document.head.querySelectorAll('meta[name="robots" i]')]

        if (staleTags.length > 0) {
          const removed = new Set<Element>(staleTags)

          for (const tag of staleTags) {
            tag.remove()
          }

          // Clear Unhead's cached DOM reference so a later navigation back to an empty page
          // creates and appends a fresh element instead of reusing the detached node.
          const elMap = head._dom?.elMap
          if (elMap) {
            for (const [key, element] of elMap) {
              if (element instanceof Element && removed.has(element)) {
                elMap.delete(key)
              }
            }
          }
        }
      }

      if (updatedDuringRender) {
        updatedDuringRender = false
        const inFlight = head._domUpdatePromise

        if (inFlight) {
          void inFlight.finally(() => {
            head.dirty = true
            void head.hooks.callHook('entries:updated', head)
          })
        }
      }
    })
  }
})
