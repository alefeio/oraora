import type { PrismaClient } from "@/generated/prisma/client"
import { BLIVRE_EDITION, getBlivreLicensedPassageSeeds } from "./blivre-edition"

export type InsertLicensedBlivreResult = {
  passagesCreated: number
  passageTopicLinksCreated: number
  skippedExisting: {
    passages: number
    passageTopicLinks: number
  }
  translationCode: string
  licenseStatus: string
}

/**
 * DATA-03 — insert-only das 10 passagens BLIVRE licenciadas + vínculos temáticos.
 * Não atualiza/exclui registros reference_only existentes.
 * Idempotente via unique (referenceLabel, translationCode=BLIVRE).
 */
export async function insertLicensedBlivrePassagesOnly(
  prisma: PrismaClient,
): Promise<InsertLicensedBlivreResult> {
  const seeds = getBlivreLicensedPassageSeeds()
  const result: InsertLicensedBlivreResult = {
    passagesCreated: 0,
    passageTopicLinksCreated: 0,
    skippedExisting: { passages: 0, passageTopicLinks: 0 },
    translationCode: BLIVRE_EDITION.translationCode,
    licenseStatus: BLIVRE_EDITION.licenseStatus,
  }

  await prisma.$transaction(
    async (tx) => {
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
          if (!topic) continue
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
    },
    { maxWait: 5_000, timeout: 20_000 },
  )

  return result
}

export function expectedLicensedBlivreInsertCounts() {
  const seeds = getBlivreLicensedPassageSeeds()
  return {
    passages: seeds.length,
    passageTopicLinks: seeds.reduce((sum, p) => sum + p.topics.length, 0),
  }
}
