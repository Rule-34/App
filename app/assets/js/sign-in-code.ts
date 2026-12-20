import { cloneDeepWith } from 'es-toolkit'

const codeName = '(?:o|%[46]f)(?:t|%[57]4)(?:p|%[57]0)'
const idSuffix = '(?:i|%[46]9)(?:d|%[46]4)'

const signInParam = new RegExp(`((?:^|[?&#])(?:${codeName}(?:${idSuffix})?)=)[^&#\\s"']*`, 'gi')
const signInSecretParam = new RegExp(`(?:^|[?&#])(?:${codeName}${idSuffix})=`, 'i')
const isCodeName = (name: unknown) => name === 'otp' || name === 'otpId'

export const hasSignInCodeInUrl = (url: string) => signInSecretParam.test(url)

export const scrubSignInCode = (text: string) => text.replace(signInParam, '$1[Filtered]')

export const scrubDeep = <T>(value: T): T =>
  cloneDeepWith(value, (entry, key) => {
    if (isCodeName(key) && entry) return '[Filtered]'
    if (typeof entry === 'string') return scrubSignInCode(entry)
    if (Array.isArray(entry) && entry.length === 2 && isCodeName(entry[0])) return [entry[0], '[Filtered]']
    if (entry instanceof Error) return entry
  })
