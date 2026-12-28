import { url } from '@nuxt/test-utils'
import { popunderProviders, pushAdProviders } from '../app/composables/useAdvertisements'
import { seedLocalStorage, type TrackedPage } from './helper'

const mailTool = 'https://mailcoach.akbal.dev/**'
const adScripts = [...popunderProviders, ...pushAdProviders].map(({ id }) => id)
export const email = 'visitor@gmail.com'
export const dayInMs = 24 * 60 * 60 * 1000

/** A fake mail tool: it records each sign-up and redirects like the real one. Nothing reaches the live service. */
export async function fakeMailTool(page: TrackedPage) {
  const signUps: URLSearchParams[] = []

  await page.context().route(mailTool, async (route) => {
    const fields = new URLSearchParams(route.request().postData() ?? '')
    signUps.push(fields)
    await route.fulfill({
      status: 302,
      headers: { location: fields.get('redirect_after_subscription_pending') ?? url('/') }
    })
  })

  return signUps
}

export function signedUp(page: TrackedPage, address: string, ageMs = 0) {
  return seedLocalStorage(page, {
    'newsletter-signup': JSON.stringify({ email: address, sentAt: Date.now() - ageMs })
  })
}

export async function signUpOnHomePage(page: TrackedPage, path: string) {
  // Stub the home page's live ad scripts so tests do not hit ad networks or fail on third-party CORS errors
  await page.route(
    (requestUrl) =>
      adScripts.some((id) =>
        id.startsWith('https://') ? requestUrl.href === id : requestUrl.pathname + requestUrl.search === id
      ),
    (route) => route.fulfill({ status: 200, contentType: 'text/javascript', body: '' })
  )

  await page.goto(url(path), { waitUntil: 'networkidle' })
  await page.locator('#newsletter input[type="email"]').fill(email)

  const [tab] = await Promise.all([
    page.context().waitForEvent('page'),
    page.locator('#newsletter button[type="submit"]').click()
  ])

  return tab
}
