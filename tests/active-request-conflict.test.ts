import { describe, expect, it } from "vitest"
import { isActiveOwnedRequestUniqueViolation } from "@/modules/prayer-requests/active-request-conflict"

describe("isActiveOwnedRequestUniqueViolation", () => {
  it("reconhece nome do índice na mensagem", () => {
    expect(
      isActiveOwnedRequestUniqueViolation(
        new Error(
          'Unique constraint failed on the fields: (`authorId`) prayer_request_one_active_per_author',
        ),
      ),
    ).toBe(true)
  })

  it("reconhece P2002 em PrayerRequest/authorId", () => {
    expect(
      isActiveOwnedRequestUniqueViolation({
        code: "P2002",
        meta: { modelName: "PrayerRequest", target: ["authorId"] },
        message: "Unique constraint failed",
      }),
    ).toBe(true)
  })

  it("não confunde com outros uniques", () => {
    expect(
      isActiveOwnedRequestUniqueViolation({
        code: "P2002",
        meta: { modelName: "PrayerRequest", target: ["fixtureKey"] },
        message: "Unique constraint failed",
      }),
    ).toBe(false)
    expect(
      isActiveOwnedRequestUniqueViolation({
        code: "P2002",
        meta: { modelName: "User", target: ["email"] },
        message: "Unique constraint failed",
      }),
    ).toBe(false)
    expect(isActiveOwnedRequestUniqueViolation(new Error("password authentication failed"))).toBe(
      false,
    )
  })
})
