export default function () {
  const { $pocketBase } = useNuxtApp()

  const email = useState<string | null>('pocketbase-email', () => null)
  const license = useState<string | null>('pocketbase-license', () => null)
  const subscription_expires_at = useState<string | null>('pocketbase-subscription_expires_at', () => null)
  const billing_source = useState<string | null>('pocketbase-billing_source', () => null)
  const email_status = useState<string | null>('pocketbase-email_status', () => null)
  const created = useState<string | null>('pocketbase-created', () => null)

  const authModel = $pocketBase.authStore.model

  // Server state is serialized into the shared HTML payload: never put account data in it
  if (import.meta.client && $pocketBase.authStore.isValid && authModel) {
    email.value = authModel.email
    license.value = authModel.username
    subscription_expires_at.value = authModel.subscription_expires_at
    billing_source.value = authModel.billing_source || null
    email_status.value = authModel.email_status || null
    created.value = typeof authModel.created === 'string' && authModel.created ? authModel.created : null
  }

  return {
    email,
    license,
    subscription_expires_at,
    billing_source,
    email_status,
    created
  }
}
