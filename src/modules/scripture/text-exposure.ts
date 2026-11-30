import {
  BLIVRE_PASSAGE_TEXTS,
  BLIVRE_TRANSLATION_CODE,
} from "./blivre-edition"

/**
 * Proveniência para exposição de textBody nesta carga:
 * translationCode BLIVRE + referência do catálogo + texto canônico + licenseStatus=licensed.
 * Status “licensed” isolado NÃO autoriza exposição.
 */
export type ScriptureTextProvenanceInput = {
  referenceLabel: string
  translationCode?: string | null
  licenseStatus: string
  textBody: string | null
}

export function matchesBlivreCanonicalText(
  referenceLabel: string,
  textBody: string | null | undefined,
): boolean {
  const canonical = BLIVRE_PASSAGE_TEXTS[referenceLabel]
  if (!canonical) return false
  const body = textBody?.trim()
  if (!body) return false
  return body === canonical
}

export function hasBlivreProvenance(input: ScriptureTextProvenanceInput): boolean {
  if (input.licenseStatus !== "licensed") return false
  if ((input.translationCode ?? "").trim() !== BLIVRE_TRANSLATION_CODE) return false
  return matchesBlivreCanonicalText(input.referenceLabel, input.textBody)
}

/** Exposição autorizada somente com proveniência BLIVRE verificada. */
export function canExposeScriptureText(input: ScriptureTextProvenanceInput): boolean {
  return hasBlivreProvenance(input)
}

export function resolveExposedScriptureText(
  input: ScriptureTextProvenanceInput,
): string | null {
  if (!hasBlivreProvenance(input)) return null
  return input.textBody!.trim()
}
