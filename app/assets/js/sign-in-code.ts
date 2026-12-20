import { cloneDeepWith } from 'es-toolkit'

const codeName = '(?:o|%[46]f)(?:t|%[57]4)(?:p|%[57]0)'
const idSuffix = '(?:i|%[46]9)(?:d|%[46]4)'
const licenseName = '(?:l|%[46]c)(?:i|%[46]9)(?:c|%[46]3)(?:e|%[46]5)(?:n|%[46]e)(?:s|%[57]3)(?:e|%[46]5)'

const signInParam = new RegExp(`((?:^|[?&#])(?:${codeName}(?:${idSuffix})?|${licenseName})=)[^&#\\s"']*`, 'gi')
const signInSecretParam = new RegExp(`(?:^|[?&#])(?:${codeName}${idSuffix}|${licenseName})=`, 'i')
const isCodeName = (name: unknown) => {
  if (typeof name !== 'string') return false

  try {
    const normalized = decodeURIComponent(name).toLowerCase()
    return normalized === 'otp' || normalized === 'otpid' || normalized === 'license'
  } catch {
    return false
  }
}

export const hasSignInCodeInUrl = (url: string) => signInSecretParam.test(url)

export const isSignInSecretName = (name: unknown) => isCodeName(name)

export const scrubSignInCode = (text: string) => text.replace(signInParam, '$1[Filtered]')

export const scrubDeep = <T>(value: T): T =>
  cloneDeepWith(value, (entry, key) => {
    if (isCodeName(key) && entry) return '[Filtered]'
    if (typeof entry === 'string') return scrubSignInCode(entry)
    if (Array.isArray(entry) && entry.length === 2 && isCodeName(entry[0])) return [entry[0], '[Filtered]']
    if (entry instanceof Error) return entry
  })
