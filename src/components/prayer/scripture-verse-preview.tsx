import { BLIVRE_EDITION } from "@/modules/scripture/blivre-edition"
import { canExposeScriptureText } from "@/modules/scripture/text-exposure"

export type ScriptureVersePreviewPassage = {
  referenceLabel: string
  book?: string | null
  chapter?: number | null
  verseStart?: number | null
  verseEnd?: number | null
  translationCode?: string | null
  licenseStatus: string
  textBody: string | null
  historicalRecovery?: boolean
}

function formatLocation(passage: ScriptureVersePreviewPassage): string {
  if (passage.chapter == null || passage.verseStart == null) {
    return passage.referenceLabel
  }
  const end =
    passage.verseEnd != null && passage.verseEnd !== passage.verseStart
      ? `-${passage.verseEnd}`
      : ""
  const book = passage.book?.trim() || passage.referenceLabel.split(/\s+\d/)[0] || ""
  return `${book} ${passage.chapter}:${passage.verseStart}${end}`
}

function translationName(code: string | null | undefined): string | null {
  if (!code) return null
  if (code === BLIVRE_EDITION.translationCode) return BLIVRE_EDITION.attributionShort
  return code
}

/** Card discreto com texto integral autorizado da passagem selecionada. */
export function ScriptureVersePreview({
  passage,
}: {
  passage: ScriptureVersePreviewPassage
}) {
  const exposed = canExposeScriptureText({
    referenceLabel: passage.referenceLabel,
    translationCode: passage.translationCode,
    licenseStatus: passage.licenseStatus,
    textBody: passage.textBody,
  })
  const translation = translationName(passage.translationCode)

  return (
    <aside
      className="rounded-[var(--radius-lg)] border border-border bg-surface-sage-soft/70 px-4 py-4 sm:px-5"
      aria-live="polite"
    >
      <p className="text-xs font-semibold tracking-wide text-text-secondary uppercase">
        {formatLocation(passage)}
        {translation ? ` · ${translation}` : ""}
        {passage.historicalRecovery ? " · seleção anterior" : ""}
      </p>
      {exposed ? (
        <>
          <p className="mt-2 text-sm leading-6 text-text-primary sm:text-[0.95rem]">
            {passage.textBody}
          </p>
          <p className="mt-3 text-xs leading-5 text-text-muted">
            Esta Palavra acompanhará sua oração.
          </p>
        </>
      ) : (
        <p className="mt-2 text-sm leading-6 text-text-secondary">
          Apenas a referência está disponível para esta passagem. O texto integral não está
          autorizado para exibição.
        </p>
      )}
    </aside>
  )
}
