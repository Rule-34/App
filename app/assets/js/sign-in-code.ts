/** Query and fragment parameters that carry the emailed sign-in code (`?otpId=…&otp=…` or `#otpId=…&otp=…`). */
const signInCodeParam = /([?&#](?:otpId|otp)=)[^&#\s"']*/g

/** Replaces sign-in code values in any URL or text, so they never reach Sentry or analytics. */
export function scrubSignInCode(text: string): string {
  return text.replace(signInCodeParam, '$1[Filtered]')
}
