import type PocketBase from 'pocketbase'

export function usePocketbaseState() {
  return {
    isValid: useState<boolean>('pocketbase-is-valid', () => false),
    email: useState<string | null>('pocketbase-email', () => null),
    license: useState<string | null>('pocketbase-license', () => null),
    subscription_expires_at: useState<string | null>('pocketbase-subscription_expires_at', () => null),
    billing_source: useState<string | null>('pocketbase-billing_source', () => null),
    email_status: useState<string | null>('pocketbase-email_status', () => null),
    created: useState<string | null>('pocketbase-created', () => null)
  }
}

export type PocketbaseAccountState = ReturnType<typeof usePocketbaseState>

export function syncPocketbaseState(pb: PocketBase, state: PocketbaseAccountState) {
  const authModel = pb.authStore.model

  // Server state is serialized into the shared HTML payload: never put account data in it
  if (!import.meta.client || !pb.authStore.isValid || !authModel) {
    state.isValid.value = false
    state.email.value = null
    state.license.value = null
    state.subscription_expires_at.value = null
    state.billing_source.value = null
    state.email_status.value = null
    state.created.value = null
    return
  }

  state.isValid.value = true
  state.email.value = authModel.email ?? null
  state.license.value = authModel.username ?? null
  state.subscription_expires_at.value = authModel.subscription_expires_at ?? null
  state.billing_source.value = authModel.billing_source || null
  state.email_status.value = authModel.email_status || null
  state.created.value = typeof authModel.created === 'string' && authModel.created ? authModel.created : null
}

export default function () {
  const { $pocketBase } = useNuxtApp()
  const state = usePocketbaseState()

  if (import.meta.client) {
    syncPocketbaseState($pocketBase, state)
  }

  return state
}
