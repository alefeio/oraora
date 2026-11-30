import { randomUUID } from "node:crypto"
import { beforeAll, describe, expect, it } from "vitest"
import { getPrayerJourneySnapshot } from "@/modules/account"
import { submitPrayer } from "@/modules/intercession/submit-prayer"
import { createPrayerRequest } from "@/modules/prayer-requests/create-request"
import {
  createDbTestRequest,
  createDbTestUser,
  dbTestTimeout,
  getDbTestCategoryId,
} from "./db-test-helpers"

const enabled = process.env.RUN_DB_TESTS === "1"

describe.runIf(enabled)("prayer journey snapshot", () => {
  let categoryId = ""

  beforeAll(async () => {
    categoryId = await getDbTestCategoryId()
  }, dbTestTimeout)

  it(
    "agrega métricas reais e prioriza acompanhar pedido aberto",
    async () => {
      const empty = await createDbTestUser("Journey Empty")
      const emptySnap = await getPrayerJourneySnapshot(empty.id)
      expect(emptySnap.metrics).toEqual({
        prayersSent: 0,
        prayersDelivered: 0,
        prayersReceived: 0,
        ownRequests: 0,
      })
      expect(emptySnap.nextAction.kind).toBe("find")

      const author = await createDbTestUser("Journey Author")
      const intercessor = await createDbTestUser("Journey Intercessor")
      const target = await createDbTestRequest(author.id, categoryId)

      await submitPrayer({
        intercessorId: intercessor.id,
        requestId: target.id,
        body: "Paz e cuidado para esta história com palavras significativas.",
        idempotencyKey: `jrn_${randomUUID().slice(0, 12)}`,
      })

      const afterPray = await getPrayerJourneySnapshot(intercessor.id)
      expect(afterPray.metrics.prayersSent).toBe(1)
      expect(afterPray.metrics.prayersDelivered).toBe(1)
      expect(afterPray.nextAction.kind).toBe("publish")

      await createPrayerRequest({
        authorId: intercessor.id,
        categoryId,
        title: "Pedido da jornada",
        story: "História para o dashboard",
        prayerNeed: "Ajuda",
        publicIdentityMode: "anonymous",
        publicLabel: "Anônimo",
        idempotencyKey: `jrnpub_${randomUUID().slice(0, 12)}`,
      })

      const withRequest = await getPrayerJourneySnapshot(intercessor.id)
      expect(withRequest.currentRequest?.title).toBe("Pedido da jornada")
      expect(withRequest.nextAction.kind).toBe("follow_request")
      expect(withRequest.metrics.ownRequests).toBe(1)
      expect(withRequest.recentActivity.some((a) => a.kind === "request_published")).toBe(true)

      const asBeneficiary = await getPrayerJourneySnapshot(author.id)
      expect(asBeneficiary.metrics.prayersReceived).toBe(1)
      expect(asBeneficiary.recentActivity.some((a) => a.kind === "prayer_received")).toBe(true)
    },
    dbTestTimeout,
  )
})
