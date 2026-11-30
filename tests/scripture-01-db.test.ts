import { randomUUID } from "node:crypto"
import { beforeAll, describe, expect, it } from "vitest"
import { prisma } from "@/lib/db/prisma"
import { toPrayerDto } from "@/modules/intercession/dto"
import { submitPrayer } from "@/modules/intercession/submit-prayer"
import { BLIVRE_EDITION } from "@/modules/scripture/blivre-edition"
import { insertLicensedBlivrePassagesOnly } from "@/modules/scripture/insert-licensed-blivre"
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
    "insere BLIVRE idempotente, prioriza no seletor e preserva reference_only",
    async () => {
      const beforeRef = await prisma.scripturePassage.count({
        where: { licenseStatus: "reference_only" },
      })
      const first = await insertLicensedBlivrePassagesOnly(prisma)
      const second = await insertLicensedBlivrePassagesOnly(prisma)
      expect(first.passagesCreated).toBeGreaterThan(0)
      expect(second.passagesCreated).toBe(0)
      expect(second.skippedExisting.passages).toBe(10)

      const afterRef = await prisma.scripturePassage.count({
        where: { licenseStatus: "reference_only" },
      })
      expect(afterRef).toBe(beforeRef)

      const suggestions = await listScriptureSuggestions({ categorySlug: "sofrimento-emocional" })
      const labels = suggestions.map((s) => s.referenceLabel)
      expect(new Set(labels).size).toBe(labels.length)
      const withText = suggestions.filter((s) => s.textBody)
      expect(withText.length).toBeGreaterThan(0)
      expect(withText.every((s) => s.licenseStatus === "licensed")).toBe(true)
      expect(withText.every((s) => s.translationCode === BLIVRE_EDITION.translationCode)).toBe(
        true,
      )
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

      // Histórico: oração ligada a reference_only não ganha texto.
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
    },
    dbTestTimeout,
  )
})
