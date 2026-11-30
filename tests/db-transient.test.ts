import { describe, expect, it, vi } from "vitest"
import {
  BudgetTimeoutError,
  HEALTH_PROBE,
  isTransientPrismaPostgresError,
  LOCAL_CONNECT_RETRY,
  monotonicNow,
  SERVERLESS_CONNECT_RETRY,
  withAttemptDeadline,
  withTransientDbRetry,
} from "@/lib/db/transient"

describe("isTransientPrismaPostgresError", () => {
  it("reconhece falha de upstream do proxy Prisma Postgres", () => {
    expect(
      isTransientPrismaPostgresError(
        new Error("Failed to connect to upstream database. Please contact Prisma support"),
      ),
    ).toBe(true)
  })

  it("reconhece timeout exceeded when trying to connect (incidente UI-06.1A)", () => {
    expect(
      isTransientPrismaPostgresError(new Error("timeout exceeded when trying to connect")),
    ).toBe(true)
  })

  it("reconhece erro encapsulado (Prisma / Better Auth cause)", () => {
    const nested = new Error("timeout exceeded when trying to connect")
    const wrapped = new Error("FAILED_TO_GET_SESSION")
    ;(wrapped as Error & { cause?: unknown }).cause = nested
    expect(isTransientPrismaPostgresError(wrapped)).toBe(true)

    const prismaLike = {
      name: "PrismaClientKnownRequestError",
      message: "Can't reach database server",
      code: "P1001",
    }
    expect(isTransientPrismaPostgresError(prismaLike)).toBe(true)
  })

  it("não trata erro SQL permanente como transitório", () => {
    expect(isTransientPrismaPostgresError(new Error('relation "user" does not exist'))).toBe(
      false,
    )
    expect(isTransientPrismaPostgresError(new Error("password authentication failed"))).toBe(
      false,
    )
  })
})

describe("retry budgets", () => {
  it("mantém orçamento serverless abaixo do maxDuration da reconciliação (20s) e orações (25s)", () => {
    expect(SERVERLESS_CONNECT_RETRY.budgetMs).toBeLessThanOrEqual(8_000)
    expect(SERVERLESS_CONNECT_RETRY.attemptTimeoutMs).toBeLessThanOrEqual(
      SERVERLESS_CONNECT_RETRY.budgetMs,
    )
    expect(SERVERLESS_CONNECT_RETRY.budgetMs + 5_000).toBeLessThanOrEqual(20_000)
    expect(LOCAL_CONNECT_RETRY.budgetMs).toBeLessThanOrEqual(12_000)
  })

  it("health probe fica abaixo do maxDuration da rota (10s) e do orçamento de connect", () => {
    expect(HEALTH_PROBE.budgetMs).toBeLessThanOrEqual(2_500)
    expect(HEALTH_PROBE.maxAttempts).toBe(1)
    expect(HEALTH_PROBE.budgetMs).toBeLessThan(SERVERLESS_CONNECT_RETRY.budgetMs)
    expect(HEALTH_PROBE.budgetMs + 2_000).toBeLessThanOrEqual(10_000)
  })

  it("relógio padrão de duração é monotônico (performance.now)", () => {
    const a = monotonicNow()
    const b = monotonicNow()
    expect(b).toBeGreaterThanOrEqual(a)
    // Não usa Date.now — valor absoluto de epoch seria >> 1e12
    expect(a).toBeLessThan(1e12)
  })
})

describe("withAttemptDeadline late result", () => {
  it("libera resultado tardio após timeout (PoolClient simulado)", async () => {
    const late: Array<{ released: boolean }> = []
    let resolveConnect: ((value: { released: boolean; release: (x?: boolean) => void }) => void) | null =
      null

    const pending = withAttemptDeadline(
      () =>
        new Promise<{ released: boolean; release: (x?: boolean) => void }>((resolve) => {
          resolveConnect = resolve
        }),
      40,
      {
        onLateResult: (client) => {
          client.release(true)
          late.push(client)
        },
      },
    )

    await expect(pending).rejects.toBeInstanceOf(BudgetTimeoutError)

    const client = {
      released: false,
      release(force?: boolean) {
        this.released = Boolean(force) || true
      },
    }
    resolveConnect!(client)
    await new Promise((r) => setTimeout(r, 20))
    expect(late).toHaveLength(1)
    expect(late[0]!.released).toBe(true)
  })
})

describe("withTransientDbRetry", () => {
  it("repete até sucesso dentro do orçamento", async () => {
    let calls = 0
    const sleep = vi.fn(async () => undefined)
    const result = await withTransientDbRetry(
      async () => {
        calls += 1
        if (calls < 3) throw new Error("Failed to connect to upstream database")
        return "ok"
      },
      { delayMs: 10, maxAttempts: 5, budgetMs: 5_000, attemptTimeoutMs: 1_000, sleep },
    )
    expect(result).toBe("ok")
    expect(calls).toBe(3)
    expect(sleep).toHaveBeenCalled()
  })

  it("repete timeout exceeded when trying to connect", async () => {
    let calls = 0
    const sleep = vi.fn(async () => undefined)
    const result = await withTransientDbRetry(
      async () => {
        calls += 1
        if (calls < 2) throw new Error("timeout exceeded when trying to connect")
        return "recovered"
      },
      { delayMs: 5, maxAttempts: 3, budgetMs: 2_000, attemptTimeoutMs: 500, sleep },
    )
    expect(result).toBe("recovered")
    expect(calls).toBe(2)
  })

  it("não repete erros permanentes", async () => {
    let calls = 0
    await expect(
      withTransientDbRetry(async () => {
        calls += 1
        throw new Error("password authentication failed")
      }),
    ).rejects.toThrow(/password authentication failed/)
    expect(calls).toBe(1)
  })

  it("corta tentativa pendurada antes de estourar o orçamento", async () => {
    const started = Date.now()
    let calls = 0
    await expect(
      withTransientDbRetry(
        async () => {
          calls += 1
          await new Promise(() => {
            /* hang forever */
          })
          return "never"
        },
        {
          budgetMs: 150,
          delayMs: 15,
          maxAttempts: 5,
          attemptTimeoutMs: 40,
          sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
        },
      ),
    ).rejects.toThrow(/budget_exhausted/)

    const elapsed = Date.now() - started
    expect(calls).toBeGreaterThanOrEqual(1)
    expect(calls).toBeLessThanOrEqual(4)
    expect(elapsed).toBeLessThan(800)
  }, 5_000)

  it("respeita deadline com relógio simulado entre tentativas", async () => {
    let now = 0
    const sleep = vi.fn(async (ms: number) => {
      now += ms
    })
    let calls = 0

    await expect(
      withTransientDbRetry(
        async () => {
          calls += 1
          now += 45
          throw new Error("ETIMEDOUT")
        },
        {
          budgetMs: 100,
          delayMs: 20,
          maxAttempts: 10,
          attemptTimeoutMs: 80,
          sleep,
          now: () => now,
        },
      ),
    ).rejects.toThrow(/ETIMEDOUT|budget_exhausted/)

    expect(calls).toBeLessThanOrEqual(3)
    expect(now).toBeLessThanOrEqual(160)
  })

  it("libera conexões tardias em falhas repetidas com pool saturado simulado", async () => {
    const released: number[] = []
    let issued = 0
    let now = 0

    await expect(
      withTransientDbRetry(
        async () => {
          const id = ++issued
          // Simula aquisição lenta que completa depois do attemptTimeout.
          return await new Promise<{ id: number }>((resolve) => {
            setTimeout(() => resolve({ id }), 60)
          })
        },
        {
          budgetMs: 120,
          delayMs: 5,
          maxAttempts: 3,
          attemptTimeoutMs: 25,
          sleep: async (ms) => {
            now += ms
            await new Promise((r) => setTimeout(r, 0))
          },
          now: () => now + Date.now() * 0, // wall for timers; budget via attempt timeouts
          onLateResult: (value) => {
            released.push((value as { id: number }).id)
          },
        },
      ),
    ).rejects.toThrow(/budget_exhausted/)

    await new Promise((r) => setTimeout(r, 120))
    expect(released.length).toBeGreaterThanOrEqual(1)
    expect(issued).toBeGreaterThanOrEqual(1)
  }, 5_000)
})
