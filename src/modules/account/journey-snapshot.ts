import { prisma } from "@/lib/db/prisma"
import { DomainError, PrayerNotAllowedError } from "@/modules/intercession/errors"
import { findCurrentOwnedPrayerRequest } from "@/modules/prayer-requests/owned-requests"
import { getRequestEligibilitySnapshot } from "@/modules/reciprocity"

export type JourneyMetrics = {
  prayersSent: number
  prayersDelivered: number
  prayersReceived: number
  ownRequests: number
}

export type JourneyNextAction = {
  kind: "find" | "publish" | "follow_request" | "pending_review"
  label: string
  href: string
  message: string
}

export type JourneyActivityItem = {
  id: string
  kind: "prayer_sent" | "prayer_delivered" | "prayer_received" | "request_published"
  at: string
  label: string
  href: string | null
}

export type JourneySnapshot = {
  metrics: JourneyMetrics
  currentRequest: {
    id: string
    title: string
    status: string
    validPrayerCount: number
    categoryName: string
    createdAt: string
  } | null
  eligibility: Awaited<ReturnType<typeof getRequestEligibilitySnapshot>>
  nextAction: JourneyNextAction
  recentActivity: JourneyActivityItem[]
}

/**
 * Decisão compartilhada de próxima ação (jornada / pós-oração).
 * Não confunde elegibilidade aberta com possibilidade efetiva de publicar.
 */
export function resolveJourneyNextAction(input: {
  hasCurrentRequest: boolean
  eligibilityStatus: string
  canPublish: boolean
  eligibilityMessage: string
}): JourneyNextAction {
  if (input.hasCurrentRequest) {
    return {
      kind: "follow_request",
      label: "Acompanhar meu pedido",
      href: "/account/pedidos",
      message: "Você já tem um pedido em andamento. Acompanhe as orações recebidas com cuidado.",
    }
  }
  if (input.eligibilityStatus === "pending_review") {
    return {
      kind: "pending_review",
      label: "Ver orações enviadas",
      href: "/account/oracoes",
      message:
        "Estamos verificando uma interação recente para manter a comunidade segura. Acompanhe o envio na sua conta.",
    }
  }
  if (input.canPublish) {
    return {
      kind: "publish",
      label: "Compartilhar meu pedido",
      href: "/pedir",
      message: input.eligibilityMessage || "Você cuidou de alguém. Se precisar, também pode pedir.",
    }
  }
  return {
    kind: "find",
    label: "Encontrar alguém para orar",
    href: "/encontrar",
    message: "Antes de pedir uma oração, ore por alguém.",
  }
}

/**
 * Visão agregada da jornada pessoal — sem corpos de oração, sem dados de terceiros.
 */
export async function getPrayerJourneySnapshot(userId: string): Promise<JourneySnapshot> {
  const actor = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, banned: true },
  })
  if (!actor) throw new DomainError("Conta não encontrada.", "ACCOUNT_NOT_FOUND", 404)
  if (actor.banned) {
    throw new PrayerNotAllowedError("Conta indisponível.", "ACCOUNT_SUSPENDED")
  }

  const [
    prayersSent,
    prayersDelivered,
    prayersReceived,
    ownRequests,
    current,
    eligibility,
    recentSent,
    recentReceived,
    recentRequests,
  ] = await Promise.all([
    prisma.prayer.count({ where: { intercessorId: userId } }),
    prisma.prayer.count({
      where: {
        intercessorId: userId,
        status: "submitted",
        validation: { outcome: "accepted" },
      },
    }),
    prisma.prayer.count({
      where: {
        beneficiaryId: userId,
        status: "submitted",
        validation: { outcome: "accepted" },
      },
    }),
    prisma.prayerRequest.count({
      where: { authorId: userId, isSyntheticFixture: false },
    }),
    findCurrentOwnedPrayerRequest(userId),
    getRequestEligibilitySnapshot(userId),
    prisma.prayer.findMany({
      where: { intercessorId: userId },
      orderBy: { createdAt: "desc" },
      take: 8,
      select: {
        id: true,
        createdAt: true,
        status: true,
        validation: { select: { outcome: true, decidedAt: true } },
      },
    }),
    prisma.prayer.findMany({
      where: {
        beneficiaryId: userId,
        status: "submitted",
        validation: { outcome: "accepted" },
      },
      orderBy: [{ validation: { decidedAt: "desc" } }, { createdAt: "desc" }],
      take: 8,
      select: {
        id: true,
        createdAt: true,
        validation: { select: { decidedAt: true } },
      },
    }),
    prisma.prayerRequest.findMany({
      where: { authorId: userId, isSyntheticFixture: false },
      orderBy: { createdAt: "desc" },
      take: 8,
      select: { id: true, createdAt: true, title: true },
    }),
  ])

  const activity: JourneyActivityItem[] = []

  for (const row of recentSent) {
    const delivered = row.status === "submitted" && row.validation?.outcome === "accepted"
    const deliveredAt = row.validation?.decidedAt
    activity.push({
      id: `sent:${row.id}`,
      kind: delivered ? "prayer_delivered" : "prayer_sent",
      at: (delivered && deliveredAt ? deliveredAt : row.createdAt).toISOString(),
      label: delivered ? "Oração entregue" : "Oração enviada",
      href: `/oracoes/${row.id}`,
    })
  }
  for (const row of recentReceived) {
    const at = row.validation?.decidedAt ?? row.createdAt
    activity.push({
      id: `recv:${row.id}`,
      kind: "prayer_received",
      at: at.toISOString(),
      label: "Nova oração recebida",
      href: `/oracoes/${row.id}`,
    })
  }
  for (const row of recentRequests) {
    activity.push({
      id: `req:${row.id}`,
      kind: "request_published",
      at: row.createdAt.toISOString(),
      label: "Pedido publicado",
      href: `/encontrar/${row.id}`,
    })
  }

  activity.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0))
  const recentActivity = activity.slice(0, 10)

  const nextAction = resolveJourneyNextAction({
    hasCurrentRequest: Boolean(current),
    eligibilityStatus: eligibility.status,
    canPublish: eligibility.canPublish,
    eligibilityMessage: eligibility.message,
  })

  return {
    metrics: {
      prayersSent,
      prayersDelivered,
      prayersReceived,
      ownRequests,
    },
    currentRequest: current
      ? {
          id: current.id,
          title: current.title,
          status: current.status,
          validPrayerCount: current.validPrayerCount,
          categoryName: current.category.name,
          createdAt: current.createdAt.toISOString(),
        }
      : null,
    eligibility,
    nextAction,
    recentActivity,
  }
}
