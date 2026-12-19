/// <reference path="../pb_data/types.d.ts" />

/**
 * Records the first sign-in of each user with each method in `login_events` (unique per user and method). Key
 * retirement is decided from this data, so it is written here, where a client can't skip it, and no client may create
 * rows (the create rule stays closed).
 */
onRecordAuthRequest((e) => {
  e.next()

  // Only real sign-ins: auth-refresh and impersonation have no method
  let method = ''

  if (e.authMethod === 'password') {
    method = 'key'
  } else if (e.authMethod === 'otp') {
    // The app labels the email button's sign-ins; anything else is a typed code
    method = e.requestInfo().query['via'] === 'link' ? 'link' : 'otp'
  }

  if (!method || !e.record) {
    return
  }

  try {
    const userId = e.record.id

    try {
      e.app.findFirstRecordByFilter('login_events', 'user = {:user} && method = {:method}', { user: userId, method })
      return
    } catch {
      // Not recorded yet
    }

    const collection = e.app.findCollectionByNameOrId('login_events')
    const event = new Record(collection)

    event.set('user', userId)
    event.set('method', method)
    e.app.save(event)
  } catch (error) {
    // Never fail a sign-in over analytics; a parallel first sign-in can hit the unique index
    e.app.logger().warn('login_events: could not record a sign-in', 'error', String(error), 'method', method)
  }
}, 'users')
