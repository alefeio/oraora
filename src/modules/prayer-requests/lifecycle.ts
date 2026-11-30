import { prisma } from "@/lib/db/prisma"
import { recordAuditEvent } from "@/lib/security/audit"
import { DomainError, PrayerNotAllowedError, PrayerNotFoundError } from "@/modules/intercession/errors"
import { lockIntercessorUser, lockPrayerRequest } from "@/modules/reciprocity/eligibility"
import { toPublicPrayerRequestDto } from "./public-dto"

export type RequestLifecycleAction = "pause" | "resume" | "close"

const TRANSITIONS: Record<RequestLifecycleAction, { from: string[]; to: string; audit: string }> = {
  pause: { from: ["open"], to: "paused", audit: "prayer_request.paused" },
  resume: { from: ["paused"], to: "open", audit: "prayer_request.resumed" },
  close: { from: ["open", "paused"], to: "closed", audit: "prayer_request.closed" },
}

export type TransitionOwnedPrayerRequestInput = {
  requestId: string
  actorUserId: string
  action: RequestLifecycleAction
  /** Obrigatório e true para encerrar — confirmação explícita. */
  confirmClose?: boolean
}

/**
 * Transições de status pelo titular: pause / resume / close.
 * Idempotente se o pedido já está no estado alvo.
 * Não altera elegibilidade. Não apaga orações.
 */
export async function transitionOwnedPrayerRequest(input: TransitionOwnedPrayerRequestInput) {
  const actor = await prisma.user.findUnique({ where: { id: input.actorUserId } })
  if (!actor || actor.banned) {
    throw new PrayerNotAllowedError("Conta indisponível.", "ACCOUNT_SUSPENDED")
  }

  const rule = TRANSITIONS[input.action]
  if (!rule) {
    throw new DomainError("Ação de ciclo de vida inválida.", "INVALID_LIFECYCLE_ACTION")
  }

  if (input.action === "close" && input.confirmClose !== true) {
    throw new DomainError(
      "Confirme o encerramento do pedido para continuar.",
      "CLOSE_CONFIRMATION_REQUIRED",
      400,
    )
  }

  const existing = await prisma.prayerRequest.findUnique({
    where: { id: input.requestId },
    include: { category: true },
  })
  if (!existing || existing.isSyntheticFixture) throw new PrayerNotFoundError("Pedido não encontrado.")
  if (existing.authorId !== input.actorUserId) {
    throw new PrayerNotAllowedError("Você não pode alterar este pedido.", "NOT_REQUEST_OWNER")
  }
  if (existing.status === "removed") {
    throw new PrayerNotAllowedError(
      "Este pedido foi retirado e não pode ser alterado.",
      "REQUEST_REMOVED",
    )
  }
  if (existing.status === "closed" && input.action !== "close") {
    throw new DomainError(
      "Pedido encerrado não pode ser reaberto.",
      "REQUEST_ALREADY_CLOSED",
      409,
    )
  }

  if (existing.status === rule.to) {
    return {
      prayerRequest: toPublicPrayerRequestDto(existing, { viewerUserId: input.actorUserId }),
      reused: true as const,
    }
  }

  if (!rule.from.includes(existing.status)) {
    throw new DomainError(
      `Transição ${existing.status} → ${rule.to} não permitida.`,
      "INVALID_STATUS_TRANSITION",
      409,
    )
  }

  try {
    const updated = await prisma.$transaction(async (tx) => {
      // Ordem canônica: usuário → pedido.
      await lockIntercessorUser(tx, input.actorUserId)
      await lockPrayerRequest(tx, input.requestId)

      // Revalidação sob lock: conta suspensa após a leitura pré-TX.
      const lockedActor = await tx.user.findUnique({
        where: { id: input.actorUserId },
        select: { banned: true },
      })
      if (!lockedActor || lockedActor.banned) {
        throw new PrayerNotAllowedError("Conta indisponível.", "ACCOUNT_SUSPENDED")
      }

      const lockedRequest = await tx.prayerRequest.findUniqueOrThrow({
        where: { id: input.requestId },
      })
      if (lockedRequest.authorId !== input.actorUserId) {
        throw new PrayerNotAllowedError("Você não pode alterar este pedido.", "NOT_REQUEST_OWNER")
      }
      if (lockedRequest.status === "removed") {
        throw new PrayerNotAllowedError(
          "Este pedido foi retirado e não pode ser alterado.",
          "REQUEST_REMOVED",
        )
      }
      if (lockedRequest.status === rule.to) {
        return { reused: true as const, rowId: lockedRequest.id, fromStatus: lockedRequest.status }
      }
      if (lockedRequest.status === "closed" && input.action !== "close") {
        throw new DomainError(
          "Pedido encerrado não pode ser reaberto.",
          "REQUEST_ALREADY_CLOSED",
          409,
        )
      }
      if (!rule.from.includes(lockedRequest.status)) {
        throw new DomainError(
          `Transição ${lockedRequest.status} → ${rule.to} não permitida.`,
          "INVALID_STATUS_TRANSITION",
          409,
        )
      }

      const fromStatus = lockedRequest.status

      const won = await tx.prayerRequest.updateMany({
        where: {
          id: input.requestId,
          authorId: input.actorUserId,
          status: fromStatus,
          isSyntheticFixture: false,
        },
        data: { status: rule.to },
      })

      if (won.count !== 1) {
        const current = await tx.prayerRequest.findUniqueOrThrow({
          where: { id: input.requestId },
        })
        if (current.status === rule.to && current.authorId === input.actorUserId) {
          return { reused: true as const, rowId: current.id, fromStatus: current.status }
        }
        throw new DomainError(
          `Transição ${current.status} → ${rule.to} não permitida.`,
          "INVALID_STATUS_TRANSITION",
          409,
        )
      }

      await recordAuditEvent(
        {
          actorType: "user",
          actorUserId: input.actorUserId,
          action: rule.audit,
          subjectType: "prayer_request",
          subjectId: input.requestId,
          metadata: {
            // Estado anterior real sob lock (não a leitura pré-TX).
            from: fromStatus,
            to: rule.to,
          },
        },
        tx,
      )

      return { reused: false as const, rowId: input.requestId, fromStatus }
    })

    const row = await prisma.prayerRequest.findUniqueOrThrow({
      where: { id: updated.rowId },
      include: { category: true },
    })
    return {
      prayerRequest: toPublicPrayerRequestDto(row, { viewerUserId: input.actorUserId }),
      reused: updated.reused,
    }
  } catch (error) {
    if (error instanceof DomainError) throw error
    const current = await prisma.prayerRequest.findUnique({
      where: { id: input.requestId },
      include: { category: true },
    })
    if (current?.status === rule.to && current.authorId === input.actorUserId) {
      return {
        prayerRequest: toPublicPrayerRequestDto(current, { viewerUserId: input.actorUserId }),
        reused: true as const,
      }
    }
    throw error
  }
}

/** Status que ainda aceitam novas orações. */
export function requestAcceptsPrayers(status: string) {
  return status === "open"
}
