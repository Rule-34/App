import { useLocalStorage } from '@vueuse/core'

export function useLocalState<T>(key: string, initialValue: T) {
  const state = useState<T>(key, () => initialValue)
  const isStateHydrated = useState<boolean>(`${key}-is-hydrated`, () => false)

  let hasStoredValue = false

  const storedValue = useLocalStorage(key, initialValue, {
    writeDefaults: false,
    listenToStorageChanges: false,
    mergeDefaults: (value) => {
      hasStoredValue = true
      return value
    }
  })

  if (
    //
    import.meta.client &&
    !isStateHydrated.value &&
    hasStoredValue
  ) {
    state.value = storedValue.value

    isStateHydrated.value = true
  }

  // Watch state and update localStorage if it changes
  // TODO: optimally, only one watch should be used for any number of useLocalState calls
  watch(state, (newValue) => {
    storedValue.value = newValue
  })

  return state
}
