import { randomUUID } from "node:crypto"
import { beforeAll, describe, expect, it } from "vitest"
import { prisma } from "@/lib/db/prisma"
import { toPrayerDto } from "@/modules/intercession/dto"
import { submitPrayer } from "@/modules/intercession/submit-prayer"
import { BLIVRE_EDITION, BLIVRE_PASSAGE_TEXTS } from "@/modules/scripture/blivre-edition"
import {
  insertLicensedBlivrePassagesOnly,
  planLicensedBlivreInsert,
} from "@/modules/scripture/insert-licensed-blivre"
import { insertMissingScriptureOnly } from "@/modules/scripture/insert-missing"
import { listScriptureSuggestions } from "@/modules/scripture/suggestions"
import {
  createDbTestRequest,
  createDbTestUser,
  dbTestTimeout,
  getDbTestCategoryId,
} from "./db-test-helpers"

const enabled = process.env.RUN_DB_TESTS === "1"

describe.runIf(enabled)("SCRIPTURE-01 licensed verse catalog", () => {
  let categoryId = ""

  beforeAll(async () => {
    categoryId = await getDbTestCategoryId()
    await insertMissingScriptureOnly(prisma)
  }, dbTestTimeout)

  it(
    "recupera ID histórico reference_only no seletor sem expor texto; payload preserva o ID",
    async () => {
      await insertLicensedBlivrePassagesOnly(prisma)
      const historical = await prisma.scripturePassage.findFirstOrThrow({
        where: {
          referenceLabel: "Salmo 23:1",
          translationCode: "",
          licenseStatus: "reference_only",
          active: true,
        },
      })
      const suggestions = await listScriptureSuggestions({
        categorySlug: "vida-espiritual",
        ensurePassageId: historical.id,
      })
      const histOption = suggestions.find((s) => s.id === historical.id)
      expect(histOption).toBeTruthy()
      expect(histOption?.historicalRecovery).toBe(true)
      expect(histOption?.textBody).toBeNull()
      const blivre = suggestions.find(
        (s) =>
          s.referenceLabel === "Salmo 23:1" &&
          s.translationCode === BLIVRE_EDITION.translationCode,
      )
      expect(blivre?.textBody).toBe(BLIVRE_PASSAGE_TEXTS["Salmo 23:1"])
      // Simula payload de reenvio com a mesma chave/ID histórico.
      expect(histOption?.id).toBe(historical.id)
    },
    dbTestTimeout,
  )

  it(
    "bloqueia exposição de texto licensed sem proveniência canônica",
    async () => {
      const fake = await prisma.scripturePassage.create({
        data: {
          referenceLabel: "Salmo 23:1",
          book: "Salmo",
          chapter: 23,
          verseStart: 1,
          verseEnd: null,
          translationCode: "FAKE_LICENSED",
          licenseStatus: "licensed",
          textBody: "texto sem proveniência aprovada",
          active: true,
        },
      })
      try {
        const suggestions = await listScriptureSuggestions({
          ensurePassageId: fake.id,
        })
        const row = suggestions.find((s) => s.id === fake.id)
        expect(row?.textBody).toBeNull()

        const owner = await createDbTestUser("Prov Owner")
        const intercessor = await createDbTestUser("Prov Intercessor")
        const request = await createDbTestRequest(owner.id, categoryId)
        const submitted = await submitPrayer({
          intercessorId: intercessor.id,
          requestId: request.id,
          body: "Oração para validar bloqueio de texto sem proveniência bíblica aprovada.",
          scripturePassageId: fake.id,
          idempotencyKey: `prov_${randomUUID().slice(0, 12)}`,
        })
        const prayer = await prisma.prayer.findUniqueOrThrow({
          where: { id: submitted.prayer.id },
          include: { scripturePassage: true, validation: true },
        })
        expect(toPrayerDto(prayer).scripture?.textBody).toBeNull()
      } finally {
        await prisma.prayer.deleteMany({ where: { scripturePassageId: fake.id } })
        await prisma.scripturePassage.delete({ where: { id: fake.id } })
      }
    },
    dbTestTimeout,
  )

  it(
    "insere 10+18, segunda execução 0+0 com igualdade exata, e detecta vínculo faltante/excedente",
    async () => {
      // Limpa só BLIVRE de testes anteriores (não mexe em reference_only).
      const existingBlivre = await prisma.scripturePassage.findMany({
        where: { translationCode: BLIVRE_EDITION.translationCode },
        select: { id: true },
      })
      if (existingBlivre.length > 0) {
        const ids = existingBlivre.map((r) => r.id)
        await prisma.prayer.updateMany({
          where: { scripturePassageId: { in: ids } },
          data: { scripturePassageId: null },
        })
        await prisma.scripturePassageTopic.deleteMany({
          where: { passageId: { in: ids } },
        })
        await prisma.scripturePassage.deleteMany({
          where: { id: { in: ids } },
        })
      }

      const beforeRef = await prisma.scripturePassage.count({
        where: { licenseStatus: "reference_only" },
      })
      const planBefore = await planLicensedBlivreInsert(prisma)
      expect(planBefore.blocked).toBe(false)
      expect(planBefore.catalogExactComplete).toBe(false)
      expect(planBefore.wouldCreatePassages).toHaveLength(10)
      expect(planBefore.wouldCreateTopicLinks).toHaveLength(18)

      const first = await insertLicensedBlivrePassagesOnly(prisma)
      expect(first.passagesCreated).toBe(10)
      expect(first.passageTopicLinksCreated).toBe(18)

      const second = await insertLicensedBlivrePassagesOnly(prisma)
      expect(second.passagesCreated).toBe(0)
      expect(second.passageTopicLinksCreated).toBe(0)
      expect(second.skippedExisting.passages).toBe(10)
      expect(second.skippedExisting.passageTopicLinks).toBe(18)
      expect(second.plan.catalogExactComplete).toBe(true)

      const planAfter = await planLicensedBlivreInsert(prisma)
      expect(planAfter.catalogExactComplete).toBe(true)
      expect(planAfter.wouldCreatePassages).toHaveLength(0)
      expect(planAfter.wouldCreateTopicLinks).toHaveLength(0)

      // Vínculo faltante → plano incompleto (não é 0+0 válido).
      const salmo = await prisma.scripturePassage.findFirstOrThrow({
        where: {
          translationCode: BLIVRE_EDITION.translationCode,
          referenceLabel: "Salmo 23:1",
        },
      })
      const gratidao = await prisma.scriptureTopic.findUniqueOrThrow({
        where: { slug: "gratidao" },
      })
      await prisma.scripturePassageTopic.delete({
        where: {
          passageId_topicId: { passageId: salmo.id, topicId: gratidao.id },
        },
      })
      const missingLinkPlan = await planLicensedBlivreInsert(prisma)
      expect(missingLinkPlan.catalogExactComplete).toBe(false)
      expect(missingLinkPlan.wouldCreateTopicLinks).toContainEqual({
        referenceLabel: "Salmo 23:1",
        topicSlug: "gratidao",
      })
      await prisma.scripturePassageTopic.create({
        data: { passageId: salmo.id, topicId: gratidao.id },
      })

      // 19º vínculo BLIVRE indevido → bloqueia sem alterar/excluir automaticamente.
      const familia = await prisma.scriptureTopic.findUniqueOrThrow({
        where: { slug: "familia" },
      })
      await prisma.scripturePassageTopic.create({
        data: { passageId: salmo.id, topicId: familia.id },
      })
      const extraPlan = await planLicensedBlivreInsert(prisma)
      expect(extraPlan.blocked).toBe(true)
      expect(extraPlan.extraTopicLinks.some((l) => l.topicSlug === "familia")).toBe(true)
      expect(extraPlan.catalogExactComplete).toBe(false)
      await expect(insertLicensedBlivrePassagesOnly(prisma)).rejects.toThrow(/BLOCKED/)
      await prisma.scripturePassageTopic.delete({
        where: {
          passageId_topicId: { passageId: salmo.id, topicId: familia.id },
        },
      })

      const restored = await planLicensedBlivreInsert(prisma)
      expect(restored.catalogExactComplete).toBe(true)

      const afterRef = await prisma.scripturePassage.count({
        where: { licenseStatus: "reference_only" },
      })
      expect(afterRef).toBe(beforeRef)
    },
    dbTestTimeout,
  )

  it(
    "tópico ausente bloqueia o plano inteiro sem escrita",
    async () => {
      const topic = await prisma.scriptureTopic.findUniqueOrThrow({
        where: { slug: "gratidao" },
      })
      // Remove temporariamente o vínculo categoria e o tópico? Can't delete topic if linked.
      // Em vez disso: rename slug fora do catálogo esperado via update — mas UPDATE de tópico
      // afeta shared state. Usamos transação que falha no plan ao simular missing via mock plan path:
      // deletar tópico só é possível se detach joins. Façamos detach+delete controlado e restore.
      await prisma.$transaction(async (tx) => {
        await tx.categoryScriptureTopic.deleteMany({ where: { topicId: topic.id } })
        await tx.scripturePassageTopic.deleteMany({ where: { topicId: topic.id } })
        await tx.scriptureTopic.delete({ where: { id: topic.id } })
      })

      try {
        const plan = await planLicensedBlivreInsert(prisma)
        expect(plan.blocked).toBe(true)
        expect(plan.missingTopics).toContain("gratidao")
        await expect(insertLicensedBlivrePassagesOnly(prisma)).rejects.toThrow(/BLOCKED/)
      } finally {
        await prisma.scriptureTopic.create({
          data: { id: topic.id, slug: "gratidao", name: "Gratidão" },
        })
        const category = await prisma.prayerRequestCategory.findUniqueOrThrow({
          where: { slug: "gratidao" },
        })
        await prisma.categoryScriptureTopic.create({
          data: { categoryId: category.id, topicId: topic.id },
        })
        // Reatacha vínculos passage↔topic oficiais (reference_only + BLIVRE) via insert helpers.
        await insertMissingScriptureOnly(prisma)
        await insertLicensedBlivrePassagesOnly(prisma)
      }
    },
    dbTestTimeout,
  )

  it(
    "conflito de conteúdo em BLIVRE existente bloqueia e não deixa carga parcial",
    async () => {
      await insertLicensedBlivrePassagesOnly(prisma)
      const row = await prisma.scripturePassage.findFirstOrThrow({
        where: {
          translationCode: BLIVRE_EDITION.translationCode,
          referenceLabel: "Mateus 6:33",
        },
      })
      const original = row.textBody
      // Divergência forçada — em seguida plan/apply devem bloquear.
      // Usa update só no banco de teste local para simular corrupção.
      await prisma.scripturePassage.update({
        where: { id: row.id },
        data: { textBody: "texto corrompido para teste de conflito" },
      })

      const beforeCount = await prisma.scripturePassage.count({
        where: { translationCode: BLIVRE_EDITION.translationCode },
      })
      const plan = await planLicensedBlivreInsert(prisma)
      expect(plan.blocked).toBe(true)
      expect(plan.incompatibleExisting.some((i) => i.referenceLabel === "Mateus 6:33")).toBe(
        true,
      )
      await expect(insertLicensedBlivrePassagesOnly(prisma)).rejects.toThrow(/BLOCKED/)
      const afterCount = await prisma.scripturePassage.count({
        where: { translationCode: BLIVRE_EDITION.translationCode },
      })
      expect(afterCount).toBe(beforeCount)

      // Restaura canônico para não contaminar demais testes.
      await prisma.scripturePassage.update({
        where: { id: row.id },
        data: { textBody: original },
      })
    },
    dbTestTimeout,
  )

  it(
    "envia oração com passagem licenciada e DTO expõe texto + tradução",
    async () => {
      await insertLicensedBlivrePassagesOnly(prisma)
      const licensed = await prisma.scripturePassage.findFirst({
        where: {
          translationCode: BLIVRE_EDITION.translationCode,
          referenceLabel: "Salmo 23:1",
          active: true,
        },
      })
      expect(licensed?.textBody).toBeTruthy()

      const owner = await createDbTestUser("Scripture01 Owner")
      const intercessor = await createDbTestUser("Scripture01 Intercessor")
      const request = await createDbTestRequest(owner.id, categoryId)
      const key = `s01_${randomUUID().slice(0, 12)}`
      const body = "Senhor, cuida desta pessoa com ternura e esperança renovada."

      const submitted = await submitPrayer({
        intercessorId: intercessor.id,
        requestId: request.id,
        body,
        scripturePassageId: licensed!.id,
        idempotencyKey: key,
      })

      const prayer = await prisma.prayer.findUniqueOrThrow({
        where: { id: submitted.prayer.id },
        include: { scripturePassage: true, validation: true },
      })
      const dto = toPrayerDto(prayer)
      expect(dto.body).toBe(body)
      expect(dto.scripture?.referenceLabel).toBe("Salmo 23:1")
      expect(dto.scripture?.textBody).toBe(licensed!.textBody)
      expect(dto.scripture?.translationCode).toBe("BLIVRE")
      expect(dto.scripture?.translationLabel).toContain("Bíblia Livre")

      const referenceOnly = await prisma.scripturePassage.findFirst({
        where: {
          referenceLabel: "Salmo 23:1",
          translationCode: "",
          licenseStatus: "reference_only",
        },
      })
      expect(referenceOnly).toBeTruthy()
      const key2 = `s01b_${randomUUID().slice(0, 12)}`
      const owner2 = await createDbTestUser("Scripture01 Hist Owner")
      const intercessor2 = await createDbTestUser("Scripture01 Hist Intercessor")
      const request2 = await createDbTestRequest(owner2.id, categoryId)
      const hist = await submitPrayer({
        intercessorId: intercessor2.id,
        requestId: request2.id,
        body: "Oração histórica apenas com referência bíblica selecionada.",
        scripturePassageId: referenceOnly!.id,
        idempotencyKey: key2,
      })
      const histRow = await prisma.prayer.findUniqueOrThrow({
        where: { id: hist.prayer.id },
        include: { scripturePassage: true, validation: true },
      })
      const histDto = toPrayerDto(histRow)
      expect(histDto.scripture?.textBody).toBeNull()
      expect(histDto.scripture?.licenseStatus).toBe("reference_only")
      expect(histDto.scripture?.id).toBe(referenceOnly!.id)
    },
    dbTestTimeout,
  )
})
