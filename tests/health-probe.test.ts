import { describe, expect, it } from "vitest"
import { BudgetTimeoutError, HEALTH_PROBE, withAttemptDeadline } from "@/lib/db/transient"

describe("health probe end-to-end deadline", () => {
  it("falha controlada quando a aquisição excede o teto (não fica pendurada)", async () => {
    const started = Date.now()
    await expect(
      withAttemptDeadline(
        async () =>
          new Promise(() => {
            /* hang */
          }),
        HEALTH_PROBE.attemptTimeoutMs,
      ),
    ).rejects.toBeInstanceOf(BudgetTimeoutError)
    expect(Date.now() - started).toBeLessThan(HEALTH_PROBE.attemptTimeoutMs + 800)
  }, 8_000)

  it("libera resultado tardio do probe sem acumular órfão lógico", async () => {
    const late: string[] = []
    let resolveOp: ((v: string) => void) | null = null
    const pending = withAttemptDeadline(
      () =>
        new Promise<string>((resolve) => {
          resolveOp = resolve
        }),
      40,
      {
        onLateResult: (value) => {
          late.push(value)
        },
      },
    )
    await expect(pending).rejects.toBeInstanceOf(BudgetTimeoutError)
    resolveOp!("client")
    await new Promise((r) => setTimeout(r, 30))
    expect(late).toEqual(["client"])
  })

  it("sucesso dentro do teto", async () => {
    const result = await withAttemptDeadline(async () => "ok", HEALTH_PROBE.attemptTimeoutMs)
    expect(result).toBe("ok")
  })
})

