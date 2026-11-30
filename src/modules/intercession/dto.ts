import { resolveExposedScriptureText } from "@/modules/scripture/text-exposure"
import { BLIVRE_EDITION } from "@/modules/scripture/blivre-edition"

type Passage = {
  id: string
  referenceLabel: string
  book?: string | null
  chapter?: number | null
  verseStart?: number | null
  verseEnd?: number | null
  translationCode?: string | null
  licenseStatus: string
  textBody: string | null
} | null

type Validation = {
  outcome: string
  effects: unknown
  rationale: string | null
  decidedAt: Date | null
  policyVersion: number
} | null

type PrayerRow = {
  id: string
  requestId: string
  intercessorId: string
  beneficiaryId: string
  medium: string
  body: string
  status: string
  createdAt: Date
  scripturePassage: Passage
  validation: Validation
}

function translationLabel(code: string | null | undefined): string | null {
  if (!code) return null
  if (code === BLIVRE_EDITION.translationCode) return BLIVRE_EDITION.attributionShort
  return code
}

/** DTO do intercessor / admin — não inclui dados privados do beneficiário. */
export function toPrayerDto(row: PrayerRow) {
  return {
    id: row.id,
    requestId: row.requestId,
    medium: row.medium,
    body: row.body,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
    scripture: row.scripturePassage
      ? {
          id: row.scripturePassage.id,
          referenceLabel: row.scripturePassage.referenceLabel,
          book: row.scripturePassage.book ?? null,
          chapter: row.scripturePassage.chapter ?? null,
          verseStart: row.scripturePassage.verseStart ?? null,
          verseEnd: row.scripturePassage.verseEnd ?? null,
          translationCode: row.scripturePassage.translationCode || null,
          translationLabel: translationLabel(row.scripturePassage.translationCode),
          licenseStatus: row.scripturePassage.licenseStatus,
          textBody: resolveExposedScriptureText({
            referenceLabel: row.scripturePassage.referenceLabel,
            translationCode: row.scripturePassage.translationCode,
            licenseStatus: row.scripturePassage.licenseStatus,
            textBody: row.scripturePassage.textBody,
          }),
        }
      : null,
    validation: row.validation
      ? {
          outcome: row.validation.outcome,
          effects: row.validation.effects,
          rationale: row.validation.rationale,
          decidedAt: row.validation.decidedAt?.toISOString() ?? null,
          policyVersion: row.validation.policyVersion,
        }
      : null,
  }
}

export type PrayerDto = ReturnType<typeof toPrayerDto>
