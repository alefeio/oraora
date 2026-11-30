import type { Prisma, PrismaClient } from "@/generated/prisma/client"
import { prisma } from "@/lib/db/prisma"
import { DomainError, PrayerNotAllowedError } from "@/modules/intercession/errors"

type Db = PrismaClient | Prisma.TransactionClient

export type OwnedPrayerRequestItem = {
  id: string
  title: string
  status: string
  createdAt: string
  validPrayerCount: number
  categoryName: string
  categorySlug: string
  isCurrent: boolean
}

const CURRENT_STATUSES = ["open", "paused"] as const

/**
 * Pedidos de titularidade exclusiva do autor autenticado.
 */
export async function listOwnedPrayerRequests(input: {
  authorId: string
  limit?: number
  cursor?: string | null
}): Promise<{ items: OwnedPrayerRequestItem[]; nextCursor: string | null }> {
  const actor = await prisma.user.findUnique({
    where: { id: input.authorId },
    select: { id: true, banned: true },
  })
  if (!actor) throw new DomainError("Conta não encontrada.", "ACCOUNT_NOT_FOUND", 404)
  if (actor.banned) {
    throw new PrayerNotAllowedError("Conta indisponível.", "ACCOUNT_SUSPENDED")
  }

  const limit = Math.min(Math.max(input.limit ?? 20, 1), 50)
  const rows = await prisma.prayerRequest.findMany({
    where: {
      authorId: input.authorId,
      isSyntheticFixture: false,
      ...(input.cursor ? { createdAt: { lt: new Date(input.cursor) } } : {}),
    },
    orderBy: { createdAt: "desc" },
    take: limit + 1,
    select: {
      id: true,
      title: true,
      status: true,
      createdAt: true,
      validPrayerCount: true,
      category: { select: { name: true, slug: true } },
    },
  })

  const page = rows.slice(0, limit)
  const next = rows.length > limit ? page[page.length - 1]!.createdAt.toISOString() : null

  return {
    items: page.map((row) => ({
      id: row.id,
      title: row.title,
      status: row.status,
      createdAt: row.createdAt.toISOString(),
      validPrayerCount: row.validPrayerCount,
      categoryName: row.category.name,
      categorySlug: row.category.slug,
      isCurrent: (CURRENT_STATUSES as readonly string[]).includes(row.status),
    })),
    nextCursor: next,
  }
}

export async function findCurrentOwnedPrayerRequest(authorId: string) {
  return prisma.prayerRequest.findFirst({
    where: {
      authorId,
      isSyntheticFixture: false,
      status: { in: [...CURRENT_STATUSES] },
    },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      title: true,
      status: true,
      createdAt: true,
      validPrayerCount: true,
      category: { select: { name: true, slug: true } },
    },
  })
}

/** True se o autor já tem pedido open/paused (invariante de produto). */
export async function hasActiveOwnedPrayerRequest(authorId: string, db: Db = prisma) {
  const count = await db.prayerRequest.count({
    where: {
      authorId,
      isSyntheticFixture: false,
      status: { in: [...CURRENT_STATUSES] },
    },
  })
  return count > 0
}
