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
  detail: string
}

export type InsertLicensedBlivrePlan = {
  expected: { passages: number; topics: number; passageTopicLinks: number }
  missingTopics: string[]
  incompatibleExisting: BlivreCompatibilityIssue[]
  wouldCreatePassages: string[]
  wouldReusePassages: string[]
  wouldCreateTopicLinks: Array<{ referenceLabel: string; topicSlug: string }>
  wouldReuseTopicLinks: Array<{ referenceLabel: string; topicSlug: string }>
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
        // Passagem ainda será criada (se não bloqueada): vínculo faltante.
        if (!existing || !passageMatchesSeed(existing, seed)) {
          wouldCreateTopicLinks.push({ referenceLabel: seed.referenceLabel, topicSlug })
        }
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

  const missingTopics = [...missingTopicSet].sort()
  const blockReasons: string[] = []
  if (missingTopics.length > 0) {
    blockReasons.push(`tópicos ausentes: ${missingTopics.join(",")}`)
  }
  if (incompatibleExisting.length > 0) {
    blockReasons.push(
      `registros incompatíveis: ${incompatibleExisting
        .map((i) => `${i.referenceLabel}:${i.kind}`)
        .join(";")}`,
    )
  }
  if (expected.passages !== 10 || expected.passageTopicLinks !== 18 || expected.topics !== 10) {
    blockReasons.push(
      `contagens canônicas inesperadas passages=${expected.passages} links=${expected.passageTopicLinks} topics=${expected.topics}`,
    )
  }

  return {
    expected,
    missingTopics: [...new Set(missingTopics)].sort(),
    incompatibleExisting,
    wouldCreatePassages,
    wouldReusePassages,
    wouldCreateTopicLinks,
    wouldReuseTopicLinks,
    blocked: blockReasons.length > 0,
    blockReasons,
  }
}

async function assertFinalBlivreInventory(tx: DbClient): Promise<void> {
  const seeds = getBlivreLicensedPassageSeeds()
  const expected = expectedCounts()
  const rows = await tx.scripturePassage.findMany({
    where: { translationCode: BLIVRE_EDITION.translationCode },
  })
  if (rows.length !== expected.passages) {
    throw new Error(
      `BLOCKED: inventário BLIVRE com ${rows.length} passagens; esperado ${expected.passages}`,
    )
  }
  for (const seed of seeds) {
    const row = rows.find((r) => r.referenceLabel === seed.referenceLabel)
    if (!row) {
      throw new Error(`BLOCKED: passagem BLIVRE ausente após insert: ${seed.referenceLabel}`)
    }
    const issue = passageMatchesSeed(row, seed)
    if (issue) {
      throw new Error(`BLOCKED: ${issue.referenceLabel} ${issue.detail}`)
    }
  }

  const topics = await tx.scriptureTopic.findMany({ select: { id: true, slug: true } })
  const topicBySlug = new Map(topics.map((t) => [t.slug, t]))
  let linkCount = 0
  for (const seed of seeds) {
    const row = rows.find((r) => r.referenceLabel === seed.referenceLabel)!
    for (const topicSlug of seed.topics) {
      const topic = topicBySlug.get(topicSlug)
      if (!topic) {
        throw new Error(`BLOCKED: tópico ${topicSlug} ausente na asserção final`)
      }
      const join = await tx.scripturePassageTopic.findUnique({
        where: { passageId_topicId: { passageId: row.id, topicId: topic.id } },
      })
      if (!join) {
        throw new Error(
          `BLOCKED: vínculo ausente ${seed.referenceLabel}↔${topicSlug} antes do commit`,
        )
      }
      linkCount += 1
    }
  }
  if (linkCount !== expected.passageTopicLinks) {
    throw new Error(
      `BLOCKED: ${linkCount} vínculos BLIVRE; esperado ${expected.passageTopicLinks}`,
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

  // Idempotente completo: nada a fazer.
  if (
    outerPlan.wouldCreatePassages.length === 0 &&
    outerPlan.wouldCreateTopicLinks.length === 0
  ) {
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
