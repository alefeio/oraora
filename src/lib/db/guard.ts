import { redirect } from "next/navigation"
import { failure } from "@/lib/api/http"
import { isTransientPrismaPostgresError } from "./transient"

/**
 * Para páginas RSC: falha transitória de DB → página amigável (não 500 genérico).
 */
export function redirectIfTransientDb(error: unknown, nextPath = "/encontrar"): never | void {
  if (isTransientPrismaPostgresError(error)) {
    console.error("page_db_transient", {
      name: error instanceof Error ? error.name : "Error",
      next: nextPath,
    })
    redirect(`/temporariamente-indisponivel?next=${encodeURIComponent(nextPath)}`)
  }
}

export function apiFailureIfTransient(error: unknown) {
  if (!isTransientPrismaPostgresError(error)) return null
  return failure(503, "Serviço temporariamente indisponível. Tente novamente em instantes.", {
    code: "DB_TRANSIENT",
  })
}
