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

type OwnedCursor = { createdAt: Date; id: string }

function encodeOwnedCursor(createdAt: Date, id: string) {
  return `${createdAt.toISOString()}|${id}`
}

function parseOwnedCursor(raw: string | null | undefined): OwnedCursor | null {
  if (!raw?.trim()) return null
  const sep = raw.lastIndexOf("|")
  if (sep <= 0) {
    throw new DomainError("Cursor de paginação inválido.", "INVALID_CURSOR", 400)
  }
  const iso = raw.slice(0, sep)
  const id = raw.slice(sep + 1).trim()
  const createdAt = new Date(iso)
  if (!id || Number.isNaN(createdAt.getTime())) {
    throw new DomainError("Cursor de paginação inválido.", "INVALID_CURSOR", 400)
  }
  return { createdAt, id }
}

/**
 * Pedidos de titularidade exclusiva do autor autenticado.
 * Paginação determinística: createdAt desc, id desc.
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
  let cursor: OwnedCursor | null = null
  try {
    cursor = parseOwnedCursor(input.cursor)
  } catch (error) {
    if (error instanceof DomainError && error.code === "INVALID_CURSOR") {
      cursor = null
    } else {
      throw error
    }
  }

  const rows = await prisma.prayerRequest.findMany({
    where: {
      authorId: input.authorId,
      isSyntheticFixture: false,
      ...(cursor
        ? {
            OR: [
              { createdAt: { lt: cursor.createdAt } },
              { createdAt: cursor.createdAt, id: { lt: cursor.id } },
            ],
          }
        : {}),
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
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
  const last = page[page.length - 1]
  const next = rows.length > limit && last ? encodeOwnedCursor(last.createdAt, last.id) : null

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
