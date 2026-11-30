import { describe, expect, it } from "vitest"
import { SessionStoreUnavailableError } from "@/lib/auth/session"
import { isTransientPrismaPostgresError } from "@/lib/db/transient"

describe("session store resilience classification", () => {
  it("trata falha de conexão encapsulada como indisponibilidade (não logout)", () => {
    const cause = new Error("timeout exceeded when trying to connect")
    const authError = new Error("FAILED_TO_GET_SESSION")
    ;(authError as Error & { cause?: unknown }).cause = cause

    expect(isTransientPrismaPostgresError(authError)).toBe(true)
    const unavailable = new SessionStoreUnavailableError()
    expect(unavailable.code).toBe("SESSION_STORE_UNAVAILABLE")
    expect(unavailable.name).toBe("SessionStoreUnavailableError")
  })

  it("não classifica sessão ausente como transitória", () => {
    expect(isTransientPrismaPostgresError(null)).toBe(false)
    expect(isTransientPrismaPostgresError(undefined)).toBe(false)
  })
})
