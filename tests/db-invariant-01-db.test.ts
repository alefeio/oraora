import { randomUUID } from "node:crypto"
import { beforeAll, describe, expect, it } from "vitest"
import { prisma } from "@/lib/db/prisma"
import { submitPrayer } from "@/modules/intercession/submit-prayer"
import { createPrayerRequest } from "@/modules/prayer-requests/create-request"
import { transitionOwnedPrayerRequest } from "@/modules/prayer-requests/lifecycle"
import {
  createDbTestRequest,
  createDbTestUser,
  dbTestTimeout,
  getDbTestCategoryId,
} from "./db-test-helpers"

const enabled = process.env.RUN_DB_TESTS === "1"
const INDEX = "prayer_request_one_active_per_author"

async function earnAndPublish(authorId: string, categoryId: string, title: string) {
  const seedOwner = await createDbTestUser(`InvSeed ${randomUUID().slice(0, 6)}`)
  const seed = await createDbTestRequest(seedOwner.id, categoryId)
  await submitPrayer({
    intercessorId: authorId,
    requestId: seed.id,
    body: "Senhor, fortalece esta pessoa com paz, esperança e cuidado verdadeiro.",
    idempotencyKey: `inv_elig_${randomUUID().slice(0, 12)}`,
  })
  return createPrayerRequest({
    authorId,
    categoryId,
    title,
    story: "História para invariante estrutural de pedido ativo.",
    prayerNeed: "Preciso de oração.",
    publicIdentityMode: "anonymous",
    publicLabel: "Anônimo",
    idempotencyKey: `inv_pub_${randomUUID().slice(0, 12)}`,
  })
}

describe.runIf(enabled)("DB-INVARIANT-01 partial unique index", () => {
  let categoryId = ""

  beforeAll(async () => {
    categoryId = await getDbTestCategoryId()
    const idx = await prisma.$queryRaw<Array<{ indisvalid: boolean; indisready: boolean }>>`
      SELECT i.indisvalid, i.indisready
      FROM pg_index i
      JOIN pg_class c ON c.oid = i.indexrelid
      WHERE c.relname = ${INDEX}
    `
    expect(idx.length).toBe(1)
    expect(idx[0]?.indisvalid).toBe(true)
    expect(idx[0]?.indisready).toBe(true)
  }, dbTestTimeout)

  it(
    "bloqueia segundo open/paused; permite closed/removed e autores distintos",
    async () => {
      const owner = await createDbTestUser("Invariant Owner")
      const other = await createDbTestUser("Invariant Other")
      const first = await earnAndPublish(owner.id, categoryId, "Primeiro ativo")
      expect(first.prayerRequest.status).toBe("open")

      await expect(earnAndPublish(owner.id, categoryId, "Segundo open")).rejects.toMatchObject({
        code: "OPEN_REQUEST_EXISTS",
        status: 409,
      })

      // Elegibilidade da tentativa bloqueada não deve ter sido consumida indevidamente:
      // após CLOSE, com nova elegibilidade, publica de novo.
      await transitionOwnedPrayerRequest({
        requestId: first.prayerRequest.id,
        actorUserId: owner.id,
        action: "pause",
      })
      await expect(earnAndPublish(owner.id, categoryId, "Sob paused")).rejects.toMatchObject({
        code: "OPEN_REQUEST_EXISTS",
        status: 409,
      })

      await transitionOwnedPrayerRequest({
        requestId: first.prayerRequest.id,
        actorUserId: owner.id,
        action: "close",
        confirmClose: true,
      })

      const closedAgain = await prisma.prayerRequest.create({
        data: {
          authorId: owner.id,
          categoryId,
          title: "Segundo closed manual",
          story: "c",
          prayerNeed: "c",
          publicIdentityMode: "anonymous",
          publicLabel: "Anônimo",
          contentVisibility: "authenticated",
          status: "closed",
          isSyntheticFixture: false,
        },
      })
      expect(closedAgain.status).toBe("closed")

      await prisma.prayerRequest.create({
        data: {
          authorId: owner.id,
          categoryId,
          title: "Removed não conta",
          story: "r",
          prayerNeed: "r",
          publicIdentityMode: "anonymous",
          publicLabel: "Anônimo",
          contentVisibility: "authenticated",
          status: "removed",
          isSyntheticFixture: false,
        },
      })

      const otherPub = await earnAndPublish(other.id, categoryId, "Outro autor")
      expect(otherPub.prayerRequest.status).toBe("open")

      // Fixture sintética pode coexistir com open real do mesmo author (predicado).
      const fixture = await createDbTestRequest(owner.id, categoryId)
      expect(fixture.isSyntheticFixture).toBe(true)

      const afterClose = await earnAndPublish(owner.id, categoryId, "Novo após close")
      expect(afterClose.prayerRequest.status).toBe("open")
    },
    dbTestTimeout,
  )

  it(
    "corrida de publicação: no máximo um vencedor; elegibilidade do perdedor preservada",
    async () => {
      const owner = await createDbTestUser("Invariant Race")
      const seedOwner = await createDbTestUser("Invariant Race Seed")
      const seed = await createDbTestRequest(seedOwner.id, categoryId)
      await submitPrayer({
        intercessorId: owner.id,
        requestId: seed.id,
        body: "Oração legítima para corrida de publicação sob índice parcial.",
        idempotencyKey: `inv_race_${randomUUID().slice(0, 12)}`,
      })

      const eligBefore = await prisma.requestEligibility.count({
        where: { userId: owner.id, status: "open" },
      })
      expect(eligBefore).toBe(1)

      const [a, b] = await Promise.allSettled([
        createPrayerRequest({
          authorId: owner.id,
          categoryId,
          title: "Race A",
          story: "a",
          prayerNeed: "a",
          publicIdentityMode: "anonymous",
          publicLabel: "Anônimo",
          idempotencyKey: `inv_ra_${randomUUID().slice(0, 12)}`,
        }),
        createPrayerRequest({
          authorId: owner.id,
          categoryId,
          title: "Race B",
          story: "b",
          prayerNeed: "b",
          publicIdentityMode: "anonymous",
          publicLabel: "Anônimo",
          idempotencyKey: `inv_rb_${randomUUID().slice(0, 12)}`,
        }),
      ])

      const ok = [a, b].filter((r) => r.status === "fulfilled")
      const fail = [a, b].filter((r) => r.status === "rejected")
      expect(ok.length).toBe(1)
      expect(fail.length).toBe(1)
      if (fail[0]!.status === "rejected") {
        expect(fail[0].reason).toMatchObject({ code: "OPEN_REQUEST_EXISTS", status: 409 })
      }

      const active = await prisma.prayerRequest.count({
        where: {
          authorId: owner.id,
          isSyntheticFixture: false,
          status: { in: ["open", "paused"] },
        },
      })
      expect(active).toBe(1)

      // Perdedor: elegibilidade consumida só uma vez (vencedor).
      const openElig = await prisma.requestEligibility.count({
        where: { userId: owner.id, status: "open" },
      })
      const consumed = await prisma.requestEligibility.count({
        where: { userId: owner.id, status: "consumed" },
      })
      expect(openElig).toBe(0)
      expect(consumed).toBe(1)
    },
    dbTestTimeout,
  )
})
