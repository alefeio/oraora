import { randomUUID } from "node:crypto"
import { beforeAll, describe, expect, it } from "vitest"
import { prisma } from "@/lib/db/prisma"
import { getPrayerJourneySnapshot, resolveJourneyNextAction } from "@/modules/account"
import { submitPrayer } from "@/modules/intercession/submit-prayer"
import { createPrayerRequest } from "@/modules/prayer-requests/create-request"
import { transitionOwnedPrayerRequest } from "@/modules/prayer-requests/lifecycle"
import {
  getReadablePrayerRequestById,
  listFeedPrayerRequests,
  listOwnedPrayerRequests,
} from "@/modules/prayer-requests"
import {
  createDbTestRequest,
  createDbTestUser,
  dbTestTimeout,
  getDbTestCategoryId,
} from "./db-test-helpers"

const enabled = process.env.RUN_DB_TESTS === "1"

async function publishOwnedRequest(authorId: string, categoryId: string) {
  const seedOwner = await createDbTestUser(`Seed ${randomUUID().slice(0, 6)}`)
  const seed = await createDbTestRequest(seedOwner.id, categoryId)
  await submitPrayer({
    intercessorId: authorId,
    requestId: seed.id,
    body: "Senhor, cuida desta pessoa com paz, esperança e conforto verdadeiro.",
    idempotencyKey: `life_elig_${randomUUID().slice(0, 12)}`,
  })
  return createPrayerRequest({
    authorId,
    categoryId,
    title: `Pedido lifecycle ${randomUUID().slice(0, 8)}`,
    story: "História do teste de ciclo de vida do pedido.",
    prayerNeed: "Preciso de oração e cuidado.",
    publicIdentityMode: "anonymous",
    publicLabel: "Anônimo",
    idempotencyKey: `life_pub_${randomUUID().slice(0, 12)}`,
  })
}

describe.runIf(enabled)("request lifecycle UI-06.1", () => {
  let categoryId = ""

  beforeAll(async () => {
    categoryId = await getDbTestCategoryId()
  }, dbTestTimeout)

  it(
    "titular pausa, retoma e encerra; paused/closed não recebem oração nem entram no feed",
    async () => {
      const owner = await createDbTestUser("Lifecycle Owner")
      const helper = await createDbTestUser("Lifecycle Helper")
      const created = await publishOwnedRequest(owner.id, categoryId)
      const requestId = created.prayerRequest.id

      const paused = await transitionOwnedPrayerRequest({
        requestId,
        actorUserId: owner.id,
        action: "pause",
      })
      expect(paused.prayerRequest.status).toBe("paused")
      expect(paused.reused).toBe(false)

      await expect(
        submitPrayer({
          intercessorId: helper.id,
          requestId,
          body: "Que haja força e paz neste momento de pausa do pedido.",
          idempotencyKey: `life_p_${randomUUID().slice(0, 12)}`,
        }),
      ).rejects.toMatchObject({ code: "REQUEST_PAUSED" })

      const feedWhilePaused = await listFeedPrayerRequests()
      expect(feedWhilePaused.some((r) => r.id === requestId)).toBe(false)

      const stranger = await createDbTestUser("Lifecycle Stranger")
      expect(await getReadablePrayerRequestById(requestId, { viewerUserId: stranger.id })).toBeNull()
      expect(
        (await getReadablePrayerRequestById(requestId, { viewerUserId: owner.id }))?.status,
      ).toBe("paused")

      const resumed = await transitionOwnedPrayerRequest({
        requestId,
        actorUserId: owner.id,
        action: "resume",
      })
      expect(resumed.prayerRequest.status).toBe("open")

      const prayer = await submitPrayer({
        intercessorId: helper.id,
        requestId,
        body: "Obrigado Senhor por cuidar e fortalecer esta pessoa com amor.",
        idempotencyKey: `life_ok_${randomUUID().slice(0, 12)}`,
      })
      expect(prayer.prayer.id).toBeTruthy()

      const closed = await transitionOwnedPrayerRequest({
        requestId,
        actorUserId: owner.id,
        action: "close",
        confirmClose: true,
      })
      expect(closed.prayerRequest.status).toBe("closed")

      await expect(
        submitPrayer({
          intercessorId: (await createDbTestUser("Lifecycle Late")).id,
          requestId,
          body: "Tentativa tardia após encerramento do pedido de oração.",
          idempotencyKey: `life_c_${randomUUID().slice(0, 12)}`,
        }),
      ).rejects.toMatchObject({ code: "REQUEST_CLOSED" })

      const feedAfterClose = await listFeedPrayerRequests()
      expect(feedAfterClose.some((r) => r.id === requestId)).toBe(false)

      const preserved = await prisma.prayer.findUnique({ where: { id: prayer.prayer.id } })
      expect(preserved?.status).toBe("submitted")
      expect(preserved?.requestId).toBe(requestId)

      await expect(
        transitionOwnedPrayerRequest({
          requestId,
          actorUserId: owner.id,
          action: "resume",
        }),
      ).rejects.toMatchObject({ code: "REQUEST_ALREADY_CLOSED" })

      const again = await transitionOwnedPrayerRequest({
        requestId,
        actorUserId: owner.id,
        action: "close",
        confirmClose: true,
      })
      expect(again.reused).toBe(true)
    },
    dbTestTimeout,
  )

  it(
    "terceiro e conta suspensa não modificam; removed bloqueia titular; close exige confirmação",
    async () => {
      const owner = await createDbTestUser("Lifecycle Authz Owner")
      const other = await createDbTestUser("Lifecycle Other")
      const banned = await createDbTestUser("Lifecycle Banned", "USER", true)
      const created = await publishOwnedRequest(owner.id, categoryId)
      const requestId = created.prayerRequest.id

      await expect(
        transitionOwnedPrayerRequest({
          requestId,
          actorUserId: other.id,
          action: "pause",
        }),
      ).rejects.toMatchObject({ code: "NOT_REQUEST_OWNER" })

      await expect(
        transitionOwnedPrayerRequest({
          requestId,
          actorUserId: banned.id,
          action: "pause",
        }),
      ).rejects.toMatchObject({ code: "ACCOUNT_SUSPENDED" })

      await expect(
        transitionOwnedPrayerRequest({
          requestId,
          actorUserId: owner.id,
          action: "close",
        }),
      ).rejects.toMatchObject({ code: "CLOSE_CONFIRMATION_REQUIRED" })

      await prisma.prayerRequest.update({
        where: { id: requestId },
        data: { status: "removed" },
      })
      await expect(
        transitionOwnedPrayerRequest({
          requestId,
          actorUserId: owner.id,
          action: "pause",
        }),
      ).rejects.toMatchObject({ code: "REQUEST_REMOVED" })
    },
    dbTestTimeout,
  )

  it(
    "pausa impede outro pedido; close com elegibilidade libera; close sem elegibilidade não libera",
    async () => {
      const owner = await createDbTestUser("Lifecycle Reciprocity")
      const created = await publishOwnedRequest(owner.id, categoryId)
      const requestId = created.prayerRequest.id

      await transitionOwnedPrayerRequest({
        requestId,
        actorUserId: owner.id,
        action: "pause",
      })

      await expect(
        createPrayerRequest({
          authorId: owner.id,
          categoryId,
          title: "Segundo sob pausa",
          story: "Não deve publicar enquanto pausado",
          prayerNeed: "Bloqueado",
          publicIdentityMode: "anonymous",
          publicLabel: "Anônimo",
          idempotencyKey: `life_block_${randomUUID().slice(0, 12)}`,
        }),
      ).rejects.toMatchObject({ code: "OPEN_REQUEST_EXISTS" })

      await transitionOwnedPrayerRequest({
        requestId,
        actorUserId: owner.id,
        action: "close",
        confirmClose: true,
      })

      // Sem elegibilidade aberta após consumo na publicação anterior.
      await expect(
        createPrayerRequest({
          authorId: owner.id,
          categoryId,
          title: "Sem elegibilidade",
          story: "Ainda precisa interceder",
          prayerNeed: "Bloqueado",
          publicIdentityMode: "anonymous",
          publicLabel: "Anônimo",
          idempotencyKey: `life_noelig_${randomUUID().slice(0, 12)}`,
        }),
      ).rejects.toMatchObject({ code: "ELIGIBILITY_REQUIRED" })

      const next = resolveJourneyNextAction({
        hasCurrentRequest: false,
        eligibilityStatus: "none",
        canPublish: false,
        eligibilityMessage: "",
      })
      expect(next.kind).toBe("find")

      const seedOwner = await createDbTestUser("Lifecycle Seed2")
      const seed = await createDbTestRequest(seedOwner.id, categoryId)
      await submitPrayer({
        intercessorId: owner.id,
        requestId: seed.id,
        body: "Nova intercessão legítima para reabrir o direito de pedir com cuidado.",
        idempotencyKey: `life_reelig_${randomUUID().slice(0, 12)}`,
      })

      const second = await createPrayerRequest({
        authorId: owner.id,
        categoryId,
        title: "Novo após close + elegibilidade",
        story: "Agora pode publicar de novo",
        prayerNeed: "Preciso novamente",
        publicIdentityMode: "anonymous",
        publicLabel: "Anônimo",
        idempotencyKey: `life_second_${randomUUID().slice(0, 12)}`,
      })
      expect(second.prayerRequest.status).toBe("open")
    },
    dbTestTimeout,
  )

  it(
    "concorrência submissão×pausa e submissão×encerramento; paginação determinística",
    async () => {
      const owner = await createDbTestUser("Lifecycle Race Owner")
      const helper = await createDbTestUser("Lifecycle Race Helper")
      const created = await publishOwnedRequest(owner.id, categoryId)
      const requestId = created.prayerRequest.id

      const [submitResult, pauseResult] = await Promise.allSettled([
        submitPrayer({
          intercessorId: helper.id,
          requestId,
          body: "Oração concorrente com pausa do titular neste pedido aberto.",
          idempotencyKey: `life_race_p_${randomUUID().slice(0, 12)}`,
        }),
        transitionOwnedPrayerRequest({
          requestId,
          actorUserId: owner.id,
          action: "pause",
        }),
      ])

      expect(pauseResult.status).toBe("fulfilled")
      const afterPause = await prisma.prayerRequest.findUniqueOrThrow({ where: { id: requestId } })
      expect(afterPause.status).toBe("paused")
      if (submitResult.status === "fulfilled") {
        expect(submitResult.value.prayer.requestId).toBe(requestId)
      } else {
        expect(submitResult.reason).toMatchObject({ code: "REQUEST_PAUSED" })
      }

      await transitionOwnedPrayerRequest({
        requestId,
        actorUserId: owner.id,
        action: "resume",
      })

      const helper2 = await createDbTestUser("Lifecycle Race Helper2")
      const [submit2, closeResult] = await Promise.allSettled([
        submitPrayer({
          intercessorId: helper2.id,
          requestId,
          body: "Oração concorrente com encerramento voluntário do pedido.",
          idempotencyKey: `life_race_c_${randomUUID().slice(0, 12)}`,
        }),
        transitionOwnedPrayerRequest({
          requestId,
          actorUserId: owner.id,
          action: "close",
          confirmClose: true,
        }),
      ])
      expect(closeResult.status).toBe("fulfilled")
      const afterClose = await prisma.prayerRequest.findUniqueOrThrow({ where: { id: requestId } })
      expect(afterClose.status).toBe("closed")
      if (submit2.status === "fulfilled") {
        const row = await prisma.prayer.findUniqueOrThrow({
          where: { id: submit2.value.prayer.id },
        })
        expect(row.requestId).toBe(requestId)
      } else {
        expect(submit2.reason).toMatchObject({ code: "REQUEST_CLOSED" })
      }

      const stamp = new Date()
      const a = await prisma.prayerRequest.create({
        data: {
          authorId: owner.id,
          categoryId,
          title: "Cursor A",
          story: "a",
          prayerNeed: "a",
          publicIdentityMode: "anonymous",
          publicLabel: "Anônimo",
          contentVisibility: "authenticated",
          status: "closed",
          createdAt: stamp,
          isSyntheticFixture: false,
        },
      })
      const b = await prisma.prayerRequest.create({
        data: {
          authorId: owner.id,
          categoryId,
          title: "Cursor B",
          story: "b",
          prayerNeed: "b",
          publicIdentityMode: "anonymous",
          publicLabel: "Anônimo",
          contentVisibility: "authenticated",
          status: "closed",
          createdAt: stamp,
          isSyntheticFixture: false,
        },
      })
      const page1 = await listOwnedPrayerRequests({ authorId: owner.id, limit: 1 })
      expect(page1.items).toHaveLength(1)
      expect(page1.nextCursor).toBeTruthy()
      const page2 = await listOwnedPrayerRequests({
        authorId: owner.id,
        limit: 1,
        cursor: page1.nextCursor,
      })
      expect(page2.items[0]?.id).not.toBe(page1.items[0]?.id)
      const ids = new Set([page1.items[0]!.id, page2.items[0]!.id])
      expect(ids.has(a.id) || ids.has(b.id)).toBe(true)

      const soft = await listOwnedPrayerRequests({
        authorId: owner.id,
        cursor: "not-a-valid-cursor",
      })
      expect(Array.isArray(soft.items)).toBe(true)
    },
    dbTestTimeout,
  )

  it(
    "métricas ignoram withdrawn; CTA compartilhado respeita pedido ativo",
    async () => {
      const owner = await createDbTestUser("Lifecycle Metrics")
      await publishOwnedRequest(owner.id, categoryId)

      const snap = await getPrayerJourneySnapshot(owner.id)
      expect(snap.currentRequest).not.toBeNull()
      expect(snap.nextAction.kind).toBe("follow_request")
      expect(snap.metrics.prayersDelivered).toBeGreaterThanOrEqual(1)

      const deliveredPrayer = await prisma.prayer.findFirstOrThrow({
        where: {
          intercessorId: owner.id,
          status: "submitted",
          validation: { outcome: "accepted" },
        },
      })
      await prisma.prayer.update({
        where: { id: deliveredPrayer.id },
        data: { status: "withdrawn" },
      })
      const after = await getPrayerJourneySnapshot(owner.id)
      expect(after.metrics.prayersDelivered).toBe(snap.metrics.prayersDelivered - 1)

      expect(
        resolveJourneyNextAction({
          hasCurrentRequest: true,
          eligibilityStatus: "open",
          canPublish: true,
          eligibilityMessage: "tem direito",
        }).kind,
      ).toBe("follow_request")
    },
    dbTestTimeout,
  )

  it(
    "concorrência retomada×publicação; auditoria registra from real; ban sob lock",
    async () => {
      const owner = await createDbTestUser("Lifecycle Resume Race")
      const created = await publishOwnedRequest(owner.id, categoryId)
      const requestId = created.prayerRequest.id

      await transitionOwnedPrayerRequest({
        requestId,
        actorUserId: owner.id,
        action: "pause",
      })

      // Nova elegibilidade enquanto pausado (ainda conta como ativo).
      const seedOwner = await createDbTestUser("Lifecycle Resume Seed")
      const seed = await createDbTestRequest(seedOwner.id, categoryId)
      await submitPrayer({
        intercessorId: owner.id,
        requestId: seed.id,
        body: "Intercessão legítima para testar corrida entre retomada e publicação.",
        idempotencyKey: `life_rr_${randomUUID().slice(0, 12)}`,
      })

      const [resumeResult, publishResult] = await Promise.allSettled([
        transitionOwnedPrayerRequest({
          requestId,
          actorUserId: owner.id,
          action: "resume",
        }),
        createPrayerRequest({
          authorId: owner.id,
          categoryId,
          title: "Não deve publicar sob pedido ativo",
          story: "Corrida retomada vs publicação",
          prayerNeed: "Bloqueado",
          publicIdentityMode: "anonymous",
          publicLabel: "Anônimo",
          idempotencyKey: `life_rr_pub_${randomUUID().slice(0, 12)}`,
        }),
      ])

      expect(resumeResult.status).toBe("fulfilled")
      if (publishResult.status === "fulfilled") {
        throw new Error("publicação não deveria vencer com pedido ativo")
      }
      expect(publishResult.reason).toMatchObject({ code: "OPEN_REQUEST_EXISTS", status: 409 })

      const audit = await prisma.auditEvent.findFirst({
        where: { action: "prayer_request.resumed", subjectId: requestId },
        orderBy: { createdAt: "desc" },
      })
      const meta = audit?.metadata as { from?: string; to?: string } | null
      expect(meta?.from).toBe("paused")
      expect(meta?.to).toBe("open")

      await prisma.user.update({ where: { id: owner.id }, data: { banned: true } })
      await expect(
        transitionOwnedPrayerRequest({
          requestId,
          actorUserId: owner.id,
          action: "pause",
        }),
      ).rejects.toMatchObject({ code: "ACCOUNT_SUSPENDED" })
    },
    dbTestTimeout,
  )
})

