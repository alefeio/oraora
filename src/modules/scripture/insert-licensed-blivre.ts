import type { PrismaClient } from "@/generated/prisma/client"
import { SCRIPTURE_TOPICS } from "./catalog"
import {
  BLIVRE_EDITION,
  getBlivreLicensedPassageSeeds,
  type BlivreLicensedPassageSeed,
} from "./blivre-edition"

type DbClient = PrismaClient | Parameters<Parameters<PrismaClient["$transaction"]>[0]>[0]

export type BlivreCompatibilityIssue = {
  referenceLabel: string
  kind:
    | "missing_topic"
    | "field_mismatch"
    | "inactive"
    | "unexpected_existing"
    | "extra_passage"
    | "extra_topic_link"
  detail: string
}

export type InsertLicensedBlivrePlan = {
  expected: { passages: number; topics: number; passageTopicLinks: number }
  missingTopics: string[]
  incompatibleExisting: BlivreCompatibilityIssue[]
  extraPassages: string[]
  extraTopicLinks: Array<{ referenceLabel: string; topicSlug: string }>
  wouldCreatePassages: string[]
  wouldReusePassages: string[]
  wouldCreateTopicLinks: Array<{ referenceLabel: string; topicSlug: string }>
  wouldReuseTopicLinks: Array<{ referenceLabel: string; topicSlug: string }>
  /** Igualdade exata 10+18, sem faltantes/excedentes/incompatíveis */
  catalogExactComplete: boolean
  blocked: boolean
  blockReasons: string[]
}

export type InsertLicensedBlivreResult = {
  passagesCreated: number
  passageTopicLinksCreated: number
  skippedExisting: {
    passages: number
    passageTopicLinks: number
  }
  translationCode: string
  licenseStatus: string
  plan: InsertLicensedBlivrePlan
}

function expectedCounts() {
  const seeds = getBlivreLicensedPassageSeeds()
  return {
    passages: seeds.length,
    topics: SCRIPTURE_TOPICS.length,
    passageTopicLinks: seeds.reduce((sum, p) => sum + p.topics.length, 0),
  }
}

export function expectedLicensedBlivreInsertCounts() {
  const expected = expectedCounts()
  return {
    passages: expected.passages,
    passageTopicLinks: expected.passageTopicLinks,
    topics: expected.topics,
  }
}

function authorizedPairKey(referenceLabel: string, topicSlug: string) {
  return `${referenceLabel}::${topicSlug}`
}

function passageMatchesSeed(
  existing: {
    referenceLabel: string
    book: string
    chapter: number | null
    verseStart: number | null
    verseEnd: number | null
    translationCode: string | null
    licenseStatus: string
    textBody: string | null
    active: boolean
  },
  seed: BlivreLicensedPassageSeed,
): BlivreCompatibilityIssue | null {
  if (!existing.active) {
    return {
      referenceLabel: seed.referenceLabel,
      kind: "inactive",
      detail: "passagem BLIVRE existente está inactive",
    }
  }
  const checks: Array<[string, unknown, unknown]> = [
    ["book", existing.book, seed.book],
    ["chapter", existing.chapter, seed.chapter],
    ["verseStart", existing.verseStart, seed.verseStart],
    ["verseEnd", existing.verseEnd, seed.verseEnd],
    ["translationCode", existing.translationCode, seed.translationCode],
    ["licenseStatus", existing.licenseStatus, seed.licenseStatus],
    ["textBody", existing.textBody?.trim() ?? null, seed.textBody],
  ]
  for (const [field, got, want] of checks) {
    if (got !== want) {
      return {
        referenceLabel: seed.referenceLabel,
        kind: "field_mismatch",
        detail: `${field} divergente (existente ≠ canônico)`,
      }
    }
  }
  return null
}

/** Plano compartilhado por dry-run e apply — mesma validação. */
export async function planLicensedBlivreInsert(
  prisma: DbClient,
): Promise<InsertLicensedBlivrePlan> {
  const seeds = getBlivreLicensedPassageSeeds()
  const expected = expectedCounts()
  const authorizedLabels = new Set(seeds.map((s) => s.referenceLabel))
  const authorizedPairs = new Set(
    seeds.flatMap((s) => s.topics.map((topicSlug) => authorizedPairKey(s.referenceLabel, topicSlug))),
  )

  const topics = await prisma.scriptureTopic.findMany({ select: { id: true, slug: true } })
  const topicBySlug = new Map(topics.map((t) => [t.slug, t]))

  const requiredTopicSlugs = SCRIPTURE_TOPICS.map((t) => t.slug)
  const missingTopicSet = new Set<string>(
    requiredTopicSlugs.filter((slug) => !topicBySlug.has(slug)),
  )

  const incompatibleExisting: BlivreCompatibilityIssue[] = []
  const wouldCreatePassages: string[] = []
  const wouldReusePassages: string[] = []
  const wouldCreateTopicLinks: Array<{ referenceLabel: string; topicSlug: string }> = []
  const wouldReuseTopicLinks: Array<{ referenceLabel: string; topicSlug: string }> = []

  for (const seed of seeds) {
    for (const topicSlug of seed.topics) {
      if (!topicBySlug.has(topicSlug)) {
        missingTopicSet.add(topicSlug)
      }
    }

    const existing = await prisma.scripturePassage.findUnique({
      where: {
        referenceLabel_translationCode: {
          referenceLabel: seed.referenceLabel,
          translationCode: seed.translationCode,
        },
      },
    })

    let passageId: string | null = null
    if (existing) {
      const issue = passageMatchesSeed(existing, seed)
      if (issue) {
        incompatibleExisting.push(issue)
      } else {
        wouldReusePassages.push(seed.referenceLabel)
        passageId = existing.id
      }
    } else {
      wouldCreatePassages.push(seed.referenceLabel)
    }

    for (const topicSlug of seed.topics) {
      const topic = topicBySlug.get(topicSlug)
      if (!topic) {
        incompatibleExisting.push({
          referenceLabel: seed.referenceLabel,
          kind: "missing_topic",
          detail: `tópico ausente: ${topicSlug}`,
        })
        continue
      }
      if (!passageId) {
        wouldCreateTopicLinks.push({ referenceLabel: seed.referenceLabel, topicSlug })
        continue
      }
      const join = await prisma.scripturePassageTopic.findUnique({
        where: {
          passageId_topicId: { passageId, topicId: topic.id },
        },
      })
      if (join) {
        wouldReuseTopicLinks.push({ referenceLabel: seed.referenceLabel, topicSlug })
      } else {
        wouldCreateTopicLinks.push({ referenceLabel: seed.referenceLabel, topicSlug })
      }
    }
  }

  // Excedentes BLIVRE (não estão no catálogo autorizado).
  const allBlivre = await prisma.scripturePassage.findMany({
    where: { translationCode: BLIVRE_EDITION.translationCode },
    select: {
      id: true,
      referenceLabel: true,
      topicJoins: { include: { topic: { select: { slug: true } } } },
    },
  })
  const extraPassages: string[] = []
  const extraTopicLinks: Array<{ referenceLabel: string; topicSlug: string }> = []
  for (const row of allBlivre) {
    if (!authorizedLabels.has(row.referenceLabel)) {
      extraPassages.push(row.referenceLabel)
      incompatibleExisting.push({
        referenceLabel: row.referenceLabel,
        kind: "extra_passage",
        detail: "passagem BLIVRE fora do catálogo autorizado",
      })
    }
    for (const join of row.topicJoins) {
      const key = authorizedPairKey(row.referenceLabel, join.topic.slug)
      if (!authorizedPairs.has(key)) {
        extraTopicLinks.push({
          referenceLabel: row.referenceLabel,
          topicSlug: join.topic.slug,
        })
        incompatibleExisting.push({
          referenceLabel: row.referenceLabel,
          kind: "extra_topic_link",
          detail: `vínculo excedente ↔ ${join.topic.slug}`,
        })
      }
    }
  }

  const missingTopics = [...missingTopicSet].sort()
  const blockReasons: string[] = []
  if (missingTopics.length > 0) {
    blockReasons.push(`tópicos ausentes: ${missingTopics.join(",")}`)
  }
  if (incompatibleExisting.length > 0) {
    blockReasons.push(
      `registros incompatíveis/excedentes: ${incompatibleExisting
        .map((i) => `${i.referenceLabel}:${i.kind}`)
        .join(";")}`,
    )
  }
  if (expected.passages !== 10 || expected.passageTopicLinks !== 18 || expected.topics !== 10) {
    blockReasons.push(
      `contagens canônicas inesperadas passages=${expected.passages} links=${expected.passageTopicLinks} topics=${expected.topics}`,
    )
  }

  const catalogExactComplete =
    blockReasons.length === 0 &&
    wouldCreatePassages.length === 0 &&
    wouldCreateTopicLinks.length === 0 &&
    wouldReusePassages.length === expected.passages &&
    wouldReuseTopicLinks.length === expected.passageTopicLinks &&
    extraPassages.length === 0 &&
    extraTopicLinks.length === 0

  // Carga “0+0” só é válida com igualdade exata.
  if (
    wouldCreatePassages.length === 0 &&
    wouldCreateTopicLinks.length === 0 &&
    !catalogExactComplete
  ) {
    blockReasons.push(
      `inventário BLIVRE não é igualdade exata 10+18 (reusePassages=${wouldReusePassages.length}, reuseLinks=${wouldReuseTopicLinks.length}, extras=${extraPassages.length}+${extraTopicLinks.length})`,
    )
  }

  return {
    expected,
    missingTopics,
    incompatibleExisting,
    extraPassages,
    extraTopicLinks,
    wouldCreatePassages,
    wouldReusePassages,
    wouldCreateTopicLinks,
    wouldReuseTopicLinks,
    catalogExactComplete:
      blockReasons.length === 0 &&
      wouldCreatePassages.length === 0 &&
      wouldCreateTopicLinks.length === 0 &&
      wouldReusePassages.length === expected.passages &&
      wouldReuseTopicLinks.length === expected.passageTopicLinks &&
      extraPassages.length === 0 &&
      extraTopicLinks.length === 0,
    blocked: blockReasons.length > 0,
    blockReasons,
  }
}

async function assertFinalBlivreInventory(tx: DbClient): Promise<void> {
  const plan = await planLicensedBlivreInsert(tx)
  if (!plan.catalogExactComplete || plan.blocked) {
    throw new Error(
      `BLOCKED: inventário final não é igualdade exata 10+18 (${plan.blockReasons.join(" | ") || "incomplete"})`,
    )
  }
}

/**
 * DATA-03 — insert-only das 10 passagens BLIVRE + 18 vínculos.
 * Mesma validação do dry-run. Falha = rollback total (sem carga parcial).
 */
export async function insertLicensedBlivrePassagesOnly(
  prisma: PrismaClient,
): Promise<InsertLicensedBlivreResult> {
  const seeds = getBlivreLicensedPassageSeeds()
  const outerPlan = await planLicensedBlivreInsert(prisma)
  if (outerPlan.blocked) {
    throw new Error(`BLOCKED DATA-03: ${outerPlan.blockReasons.join(" | ")}`)
  }

  const result: InsertLicensedBlivreResult = {
    passagesCreated: 0,
    passageTopicLinksCreated: 0,
    skippedExisting: { passages: 0, passageTopicLinks: 0 },
    translationCode: BLIVRE_EDITION.translationCode,
    licenseStatus: BLIVRE_EDITION.licenseStatus,
    plan: outerPlan,
  }

  // Idempotente completo: igualdade exata 10+18.
  if (outerPlan.catalogExactComplete) {
    result.skippedExisting.passages = outerPlan.wouldReusePassages.length
    result.skippedExisting.passageTopicLinks = outerPlan.wouldReuseTopicLinks.length
    return result
  }

  await prisma.$transaction(
    async (tx) => {
      const plan = await planLicensedBlivreInsert(tx)
      if (plan.blocked) {
        throw new Error(`BLOCKED DATA-03 (tx): ${plan.blockReasons.join(" | ")}`)
      }
      result.plan = plan

      const topics = await tx.scriptureTopic.findMany({ select: { id: true, slug: true } })
      const topicBySlug = new Map(topics.map((t) => [t.slug, t]))

      for (const seed of seeds) {
        const existing = await tx.scripturePassage.findUnique({
          where: {
            referenceLabel_translationCode: {
              referenceLabel: seed.referenceLabel,
              translationCode: seed.translationCode,
            },
          },
        })

        let passageId: string
        if (existing) {
          const issue = passageMatchesSeed(existing, seed)
          if (issue) {
            throw new Error(`BLOCKED: ${issue.referenceLabel} ${issue.detail}`)
          }
          result.skippedExisting.passages += 1
          passageId = existing.id
        } else {
          const created = await tx.scripturePassage.create({
            data: {
              referenceLabel: seed.referenceLabel,
              book: seed.book,
              chapter: seed.chapter,
              verseStart: seed.verseStart,
              verseEnd: seed.verseEnd,
              translationCode: seed.translationCode,
              licenseStatus: seed.licenseStatus,
              textBody: seed.textBody,
              active: true,
            },
          })
          passageId = created.id
          result.passagesCreated += 1
        }

        for (const topicSlug of seed.topics) {
          const topic = topicBySlug.get(topicSlug)
          if (!topic) {
            throw new Error(`BLOCKED: tópico ausente ${topicSlug}`)
          }
          const existingJoin = await tx.scripturePassageTopic.findUnique({
            where: {
              passageId_topicId: { passageId, topicId: topic.id },
            },
          })
          if (existingJoin) {
            result.skippedExisting.passageTopicLinks += 1
          } else {
            await tx.scripturePassageTopic.create({
              data: { passageId, topicId: topic.id },
            })
            result.passageTopicLinksCreated += 1
          }
        }
      }

      await assertFinalBlivreInventory(tx)
    },
    { maxWait: 5_000, timeout: 30_000 },
  )

  return result
}
