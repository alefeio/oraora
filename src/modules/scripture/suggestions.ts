import { prisma } from "@/lib/db/prisma"
import { hasBlivreProvenance, resolveExposedScriptureText } from "./text-exposure"

export type ScriptureSuggestionDto = {
  id: string
  referenceLabel: string
  book: string
  chapter: number | null
  verseStart: number | null
  verseEnd: number | null
  translationCode: string | null
  licenseStatus: string
  textBody: string | null
  topic: string | null
  /** true quando anexado para preservar ID histórico fora do ranking preferido */
  historicalRecovery?: boolean
}

type PassageRow = {
  id: string
  referenceLabel: string
  book: string
  chapter: number | null
  verseStart: number | null
  verseEnd: number | null
  translationCode: string | null
  licenseStatus: string
  textBody: string | null
  active: boolean
}

function toSuggestionDto(
  p: PassageRow,
  topic: string | null,
  extras?: { historicalRecovery?: boolean },
): ScriptureSuggestionDto {
  return {
    id: p.id,
    referenceLabel: p.referenceLabel,
    book: p.book,
    chapter: p.chapter,
    verseStart: p.verseStart,
    verseEnd: p.verseEnd,
    translationCode: p.translationCode || null,
    licenseStatus: p.licenseStatus,
    textBody: resolveExposedScriptureText({
      referenceLabel: p.referenceLabel,
      translationCode: p.translationCode,
      licenseStatus: p.licenseStatus,
      textBody: p.textBody,
    }),
    topic,
    ...(extras?.historicalRecovery ? { historicalRecovery: true } : {}),
  }
}

function licenseRank(item: ScriptureSuggestionDto): number {
  return hasBlivreProvenance({
    referenceLabel: item.referenceLabel,
    translationCode: item.translationCode,
    licenseStatus: item.licenseStatus,
    textBody: item.textBody,
  })
    ? 0
    : 1
}

/**
 * Preferência por referência: edição com proveniência BLIVRE > reference_only.
 * Evita opções duplicadas no seletor — exceto quando ensurePassageId anexa histórico.
 */
export function preferLicensedSuggestions(
  items: ScriptureSuggestionDto[],
): ScriptureSuggestionDto[] {
  const bestByLabel = new Map<string, ScriptureSuggestionDto>()
  for (const item of items) {
    const current = bestByLabel.get(item.referenceLabel)
    if (!current) {
      bestByLabel.set(item.referenceLabel, item)
      continue
    }
    const nextRank = licenseRank(item)
    const curRank = licenseRank(current)
    if (nextRank < curRank) {
      bestByLabel.set(item.referenceLabel, item)
      continue
    }
    if (nextRank === curRank && item.textBody && !current.textBody) {
      bestByLabel.set(item.referenceLabel, item)
    }
  }
  return [...bestByLabel.values()].sort((a, b) =>
    a.referenceLabel.localeCompare(b.referenceLabel, "pt-BR"),
  )
}

/** Anexa passagem histórica se o ID restaurado não estiver na lista preferida. */
export function mergeEnsuredSuggestion(
  preferred: ScriptureSuggestionDto[],
  ensured: ScriptureSuggestionDto | null,
): ScriptureSuggestionDto[] {
  if (!ensured) return preferred
  if (preferred.some((item) => item.id === ensured.id)) return preferred
  return [...preferred, { ...ensured, historicalRecovery: true }]
}

export async function getScriptureSuggestionById(
  id: string,
): Promise<ScriptureSuggestionDto | null> {
  const passage = await prisma.scripturePassage.findFirst({
    where: { id, active: true },
  })
  if (!passage) return null
  return toSuggestionDto(passage, null, { historicalRecovery: true })
}

/** Sugestões por categoria. Texto só com proveniência BLIVRE. */
export async function listScriptureSuggestions(input?: {
  categoryId?: string
  categorySlug?: string
  ensurePassageId?: string | null
}): Promise<ScriptureSuggestionDto[]> {
  let categoryId = input?.categoryId
  if (!categoryId && input?.categorySlug) {
    const category = await prisma.prayerRequestCategory.findUnique({
      where: { slug: input.categorySlug },
    })
    categoryId = category?.id
  }

  let preferred: ScriptureSuggestionDto[]

  if (!categoryId) {
    const passages = await prisma.scripturePassage.findMany({
      where: { active: true },
      orderBy: { referenceLabel: "asc" },
      take: 40,
    })
    preferred = preferLicensedSuggestions(passages.map((p) => toSuggestionDto(p, null)))
  } else {
    const links = await prisma.categoryScriptureTopic.findMany({
      where: { categoryId },
      include: {
        topic: {
          include: {
            passages: {
              include: { passage: true },
            },
          },
        },
      },
    })

    const seen = new Set<string>()
    const suggestions: ScriptureSuggestionDto[] = []
    for (const link of links) {
      for (const join of link.topic.passages) {
        const p = join.passage
        if (!p.active || seen.has(p.id)) continue
        seen.add(p.id)
        suggestions.push(toSuggestionDto(p, link.topic.name))
      }
    }
    preferred = preferLicensedSuggestions(suggestions)
  }

  const ensureId = input?.ensurePassageId?.trim() || null
  if (!ensureId) return preferred

  const ensured = await getScriptureSuggestionById(ensureId)
  return mergeEnsuredSuggestion(preferred, ensured)
}
