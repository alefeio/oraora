import { headers } from "next/headers"
import { redirect } from "next/navigation"
import { auth } from "@/lib/auth/auth"
import { isAdminRole } from "@/lib/auth/policy"
import { failure } from "@/lib/api/http"
import { prisma } from "@/lib/db/prisma"
import {
  isTransientPrismaPostgresError,
  SERVERLESS_CONNECT_RETRY,
  withTransientDbRetry,
} from "@/lib/db/transient"

export class SessionStoreUnavailableError extends Error {
  readonly code = "SESSION_STORE_UNAVAILABLE"

  constructor(message = "Armazenamento de sessão temporariamente indisponível.") {
    super(message)
    this.name = "SessionStoreUnavailableError"
  }
}

export type SessionReadResult =
  | { status: "authenticated"; session: NonNullable<Awaited<ReturnType<typeof auth.api.getSession>>> }
  | { status: "anonymous" }
  | { status: "unavailable"; cause: unknown }

function isVercelRuntime() {
  return Boolean(process.env.VERCEL || process.env.VERCEL_ENV)
}

/**
 * Lê a sessão distinguindo ausência válida de indisponibilidade do banco.
 * Não interpreta falha transitória de DB como logout.
 * Sem cache compartilhado entre usuários.
 */
export async function resolveSession(): Promise<SessionReadResult> {
  const requestHeaders = await headers()
  const retry = isVercelRuntime()
    ? SERVERLESS_CONNECT_RETRY
    : { budgetMs: 6_000, delayMs: 300, maxAttempts: 3, attemptTimeoutMs: 2_500 }

  try {
    const session = await withTransientDbRetry(
      () =>
        auth.api.getSession({
          headers: requestHeaders,
        }),
      {
        ...retry,
        probeLabel: "auth.getSession",
      },
    )
    if (!session) return { status: "anonymous" }
    return { status: "authenticated", session }
  } catch (error) {
    if (isTransientPrismaPostgresError(error)) {
      console.error("session_store_unavailable", {
        name: error instanceof Error ? error.name : "Error",
        // Sem userId / cookie / token.
        hint: error instanceof Error ? error.message.slice(0, 120) : "unknown",
      })
      return { status: "unavailable", cause: error }
    }
    console.error("session_read_unexpected", {
      name: error instanceof Error ? error.name : "Error",
    })
    throw error
  }
}

/** Compat: retorna sessão ou null. Lança SessionStoreUnavailableError se o store falhar. */
export async function readSession() {
  const result = await resolveSession()
  if (result.status === "unavailable") {
    throw new SessionStoreUnavailableError()
  }
  if (result.status === "anonymous") return null
  return result.session
}

export async function requireUser() {
  const result = await resolveSession()
  if (result.status === "unavailable") {
    redirect("/temporariamente-indisponivel")
  }
  if (result.status === "anonymous") redirect("/login")
  return result.session
}

export async function requireUserApi() {
  const result = await resolveSession()
  if (result.status === "unavailable") {
    return {
      session: null,
      error: failure(503, "Serviço temporariamente indisponível. Tente novamente em instantes.", {
        code: "SESSION_STORE_UNAVAILABLE",
      }),
    }
  }
  if (result.status === "anonymous") {
    return { session: null, error: failure(401, "Não autorizado.") }
  }
  return { session: result.session, error: null }
}

export async function requireAdminApi() {
  const gated = await requireUserApi()
  if (gated.error || !gated.session) return gated

  try {
    const actor = await prisma.user.findUnique({
      where: { id: gated.session.user.id },
      select: { role: true, banned: true },
    })
    if (!actor || actor.banned || !isAdminRole(actor.role)) {
      return { session: null, error: failure(403, "Acesso negado.") }
    }
    return { session: gated.session, error: null }
  } catch (error) {
    if (isTransientPrismaPostgresError(error)) {
      return {
        session: null,
        error: failure(503, "Serviço temporariamente indisponível. Tente novamente em instantes.", {
          code: "SESSION_STORE_UNAVAILABLE",
        }),
      }
    }
    throw error
  }
}
