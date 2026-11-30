import { prisma } from "@/lib/db/prisma"
import { canExposeScriptureText, resolveExposedScriptureText } from "./text-exposure"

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
      licenseStatus: p.licenseStatus,
      textBody: p.textBody,
    }),
    topic,
  }
}

function licenseRank(licenseStatus: string): number {
  if (canExposeScriptureText(licenseStatus)) return 0
  return 1
}

/**
 * Preferência por referência: edição com texto autorizável > reference_only.
 * Evita opções duplicadas no seletor.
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
    const nextRank = licenseRank(item.licenseStatus)
    const curRank = licenseRank(current.licenseStatus)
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

/** Sugestões por categoria. Texto só se licenseStatus explicitamente autorizável. */
export async function listScriptureSuggestions(input?: {
  categoryId?: string
  categorySlug?: string
}): Promise<ScriptureSuggestionDto[]> {
  let categoryId = input?.categoryId
  if (!categoryId && input?.categorySlug) {
    const category = await prisma.prayerRequestCategory.findUnique({
      where: { slug: input.categorySlug },
    })
    categoryId = category?.id
  }

  if (!categoryId) {
    const passages = await prisma.scripturePassage.findMany({
      where: { active: true },
      orderBy: { referenceLabel: "asc" },
      take: 40,
    })
    return preferLicensedSuggestions(passages.map((p) => toSuggestionDto(p, null)))
  }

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

  return preferLicensedSuggestions(suggestions)
}
