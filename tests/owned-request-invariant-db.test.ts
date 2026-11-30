import { randomUUID } from "node:crypto"
import { beforeAll, describe, expect, it } from "vitest"
import { createPrayerRequest } from "@/modules/prayer-requests/create-request"
import { assertCanCreatePrayerRequest } from "@/modules/prayer-requests/creation-guard"
import { submitPrayer } from "@/modules/intercession/submit-prayer"
import {
  createDbTestRequest,
  createDbTestUser,
  dbTestTimeout,
  getDbTestCategoryId,
} from "./db-test-helpers"

const enabled = process.env.RUN_DB_TESTS === "1"

describe.runIf(enabled)("single open request invariant", () => {
  let categoryId = ""

  beforeAll(async () => {
    categoryId = await getDbTestCategoryId()
  }, dbTestTimeout)

  it(
    "bloqueia segundo pedido enquanto houver open, mesmo com nova elegibilidade",
    async () => {
      const owner = await createDbTestUser("Invariant Owner")
      const helper = await createDbTestUser("Invariant Helper")
      const seedTarget = await createDbTestRequest(owner.id, categoryId)

      // Conta B ora → elegibilidade
      await submitPrayer({
        intercessorId: helper.id,
        requestId: seedTarget.id,
        body: "Senhor, cuida desta pessoa com paz e esperança verdadeira.",
        idempotencyKey: `inv1_${randomUUID().slice(0, 12)}`,
      })

      const first = await createPrayerRequest({
        authorId: helper.id,
        categoryId,
        title: "Primeiro pedido aberto",
        story: "História real do teste de invariante",
        prayerNeed: "Preciso de oração",
        publicIdentityMode: "anonymous",
        publicLabel: "Anônimo",
        idempotencyKey: `invpub1_${randomUUID().slice(0, 12)}`,
      })
      expect(first.prayerRequest.id).toBeTruthy()

      // Ora de novo → elegibilidade reabre, mas pedido ainda aberto
      const otherOwner = await createDbTestUser("Invariant Other")
      const otherRequest = await createDbTestRequest(otherOwner.id, categoryId)
      await submitPrayer({
        intercessorId: helper.id,
        requestId: otherRequest.id,
        body: "Que haja conforto e força nesta caminhada de cuidado.",
        idempotencyKey: `inv2_${randomUUID().slice(0, 12)}`,
      })

      await expect(assertCanCreatePrayerRequest({ actorUserId: helper.id })).rejects.toMatchObject({
        code: "OPEN_REQUEST_EXISTS",
        status: 409,
      })

      await expect(
        createPrayerRequest({
          authorId: helper.id,
          categoryId,
          title: "Segundo não permitido",
          story: "Não deve publicar",
          prayerNeed: "Bloqueado",
          publicIdentityMode: "anonymous",
          publicLabel: "Anônimo",
          idempotencyKey: `invpub2_${randomUUID().slice(0, 12)}`,
        }),
      ).rejects.toMatchObject({ code: "OPEN_REQUEST_EXISTS", status: 409 })
    },
    dbTestTimeout,
  )
})
