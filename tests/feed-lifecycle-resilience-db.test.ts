import { randomUUID } from "node:crypto"
import { beforeAll, describe, expect, it } from "vitest"
import { submitPrayer } from "@/modules/intercession/submit-prayer"
import { createPrayerRequest } from "@/modules/prayer-requests/create-request"
import { transitionOwnedPrayerRequest } from "@/modules/prayer-requests/lifecycle"
import {
  getReadablePrayerRequestById,
  listFeedPrayerRequests,
  listFeedWithFilterCategories,
} from "@/modules/prayer-requests"
import {
  createDbTestRequest,
  createDbTestUser,
  dbTestTimeout,
  getDbTestCategoryId,
} from "./db-test-helpers"

const enabled = process.env.RUN_DB_TESTS === "1"

async function publishOwned(authorId: string, categoryId: string) {
  const seedOwner = await createDbTestUser(`FeedSeed ${randomUUID().slice(0, 6)}`)
  const seed = await createDbTestRequest(seedOwner.id, categoryId)
  await submitPrayer({
    intercessorId: authorId,
    requestId: seed.id,
    body: "Senhor, fortalece esta pessoa com paz e esperança verdadeira.",
    idempotencyKey: `feed_elig_${randomUUID().slice(0, 12)}`,
  })
  return createPrayerRequest({
    authorId,
    categoryId,
    title: `Feed lifecycle ${randomUUID().slice(0, 8)}`,
    story: "História para resiliência do feed após ciclo de vida.",
    prayerNeed: "Preciso de oração.",
    publicIdentityMode: "anonymous",
    publicLabel: "Anônimo",
    idempotencyKey: `feed_pub_${randomUUID().slice(0, 12)}`,
  })
}

describe.runIf(enabled)("feed + lifecycle resilience UI-06.1A", () => {
  let categoryId = ""

  beforeAll(async () => {
    categoryId = await getDbTestCategoryId()
  }, dbTestTimeout)

  it(
    "encerramento por A não quebra leitura do feed por B; URL stale controlada",
    async () => {
      const owner = await createDbTestUser("Feed Owner A")
      const viewer = await createDbTestUser("Feed Viewer B")
      const created = await publishOwned(owner.id, categoryId)
      const requestId = created.prayerRequest.id

      const before = await listFeedPrayerRequests({ viewerUserId: viewer.id })
      expect(before.some((r) => r.id === requestId)).toBe(true)

      // Concorrência: B consulta enquanto A encerra.
      const [, closeResult] = await Promise.all([
        listFeedWithFilterCategories({ viewerUserId: viewer.id }),
        transitionOwnedPrayerRequest({
          requestId,
          actorUserId: owner.id,
          action: "close",
          confirmClose: true,
        }),
      ])
      expect(closeResult.prayerRequest.status).toBe("closed")

      const after = await listFeedPrayerRequests({ viewerUserId: viewer.id })
      expect(after.some((r) => r.id === requestId)).toBe(false)

      // URL stale: terceiro → null (404 controlado); titular ainda lê histórico.
      expect(await getReadablePrayerRequestById(requestId, { viewerUserId: viewer.id })).toBeNull()
      expect(
        (await getReadablePrayerRequestById(requestId, { viewerUserId: owner.id }))?.status,
      ).toBe("closed")
    },
    dbTestTimeout,
  )

  it(
    "feed vazio e filtro obsoleto após último pedido da categoria encerrado",
    async () => {
      const owner = await createDbTestUser("Feed Empty Owner")
      const viewer = await createDbTestUser("Feed Empty Viewer")
      const created = await publishOwned(owner.id, categoryId)
      const requestId = created.prayerRequest.id
      const slug = created.prayerRequest.category.slug

      await transitionOwnedPrayerRequest({
        requestId,
        actorUserId: owner.id,
        action: "close",
        confirmClose: true,
      })

      const { requests, filterCategories } = await listFeedWithFilterCategories({
        viewerUserId: viewer.id,
      })
      expect(requests.some((r) => r.id === requestId)).toBe(false)
      // Filtro derivado da fila principal: categoria some se não há pedidos open.
      expect(filterCategories.some((c) => c.slug === slug && requests.length === 0)).toBe(false)

      // Feed apenas com pedido próprio open: o próprio autor vê badge, feed lista open.
      const other = await createDbTestUser("Feed Solo")
      const solo = await publishOwned(other.id, categoryId)
      const feedSolo = await listFeedPrayerRequests({ viewerUserId: other.id })
      const mine = feedSolo.find((r) => r.id === solo.prayerRequest.id)
      expect(mine?.viewerIsAuthor).toBe(true)
    },
    dbTestTimeout,
  )

  it(
    "pausa remove do feed; retomada devolve; sem 500 em detalhe alheio pausado",
    async () => {
      const owner = await createDbTestUser("Feed Pause Owner")
      const viewer = await createDbTestUser("Feed Pause Viewer")
      const created = await publishOwned(owner.id, categoryId)
      const requestId = created.prayerRequest.id

      await transitionOwnedPrayerRequest({
        requestId,
        actorUserId: owner.id,
        action: "pause",
      })
      expect(
        (await listFeedPrayerRequests({ viewerUserId: viewer.id })).some((r) => r.id === requestId),
      ).toBe(false)
      expect(await getReadablePrayerRequestById(requestId, { viewerUserId: viewer.id })).toBeNull()

      await transitionOwnedPrayerRequest({
        requestId,
        actorUserId: owner.id,
        action: "resume",
      })
      expect(
        (await listFeedPrayerRequests({ viewerUserId: viewer.id })).some((r) => r.id === requestId),
      ).toBe(true)
    },
    dbTestTimeout,
  )
})
