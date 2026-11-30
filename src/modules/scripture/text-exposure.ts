/**
 * Gate de exposição de textBody.
 * Apenas status explicitamente permitidos — nunca “tudo exceto reference_only”.
 */
const EXPOSABLE_LICENSE_STATUSES = new Set(["licensed", "public_domain"])

export function canExposeScriptureText(licenseStatus: string | null | undefined): boolean {
  if (!licenseStatus) return false
  return EXPOSABLE_LICENSE_STATUSES.has(licenseStatus)
}

export function resolveExposedScriptureText(input: {
  licenseStatus: string
  textBody: string | null
}): string | null {
  if (!canExposeScriptureText(input.licenseStatus)) return null
  const body = input.textBody?.trim()
  return body ? body : null
}
