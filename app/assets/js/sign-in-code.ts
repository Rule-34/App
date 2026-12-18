const codeName = '(?:o|%[46]f)(?:t|%[57]4)(?:p|%[57]0)'
const idSuffix = '(?:i|%[46]9)(?:d|%[46]4)'
const licenseName = '(?:l|%[46]c)(?:i|%[46]9)(?:c|%[46]3)(?:e|%[46]5)(?:n|%[46]e)(?:s|%[57]3)(?:e|%[46]5)'

const signInParam = new RegExp(`((?:^|[?&#])(?:${codeName}(?:${idSuffix})?|${licenseName})=)[^&#\\s"']*`, 'gi')
const signInSecretParam = new RegExp(`(?:^|[?&#])(?:${codeName}${idSuffix}|${licenseName})=`, 'i')
const isCodeName = (name: unknown) => name === 'otp' || name === 'otpId' || name === 'license'

export const hasSignInCodeInUrl = (url: string) => signInSecretParam.test(url)

export const scrubSignInCode = (text: string) => text.replace(signInParam, '$1[Filtered]')

function scrub<T>(value: T, copies: Map<object, unknown>): T {
  if (typeof value === 'string') return scrubSignInCode(value) as T

  const isArray = Array.isArray(value)
  if (isArray && value.length === 2 && isCodeName(value[0])) return [value[0], '[Filtered]'] as T
  if (!isArray && Object.prototype.toString.call(value) !== '[object Object]') return value

  const known = copies.get(value as object)
  if (known) return known as T

  const copy = (isArray ? [] : {}) as Record<string, unknown>
  copies.set(value as object, copy)
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    copy[key] = isCodeName(key) && entry ? '[Filtered]' : scrub(entry, copies)
  }

  return copy as T
}

export const scrubDeep = <T>(value: T): T => scrub(value, new Map())
