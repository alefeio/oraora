import { describe, expect, it } from "vitest"
import {
  assertPreviewRoleFingerprints,
  PREVIEW_DIRECT_FINGERPRINT,
  PREVIEW_POOLED_FINGERPRINT,
} from "@/lib/db/write-target"
import {
  assertBlivreSourceReadyForRemoteApply,
  evaluateBlivreSourceArtifacts,
  EXPECTED_PORBR2018_USFX_SHA256,
} from "@/modules/scripture/source-verification"

describe("DATA-03 source guards", () => {
  it("bloqueia fonte ausente ou com SHA/créditos/textos null/false", () => {
    const missing = evaluateBlivreSourceArtifacts({
      packagePresent: false,
      sha256Actual: null,
      coprHtml: null,
      usfxXml: null,
    })
    expect(missing.remoteApplyReady).toBe(false)
    expect(missing.packagePresent).toBe(false)

    const badSha = evaluateBlivreSourceArtifacts({
      packagePresent: true,
      sha256Actual: "0".repeat(64),
      coprHtml: "Bíblia Livre Diego Santos Mario Sérgio Marco Teles fevereiro de 2018 Creative Commons Atribuição 3.0 Brasil",
      usfxXml: "<book id='PSA'></book>",
    })
    expect(badSha.sha256Ok).toBe(false)
    expect(badSha.remoteApplyReady).toBe(false)

    const partial = evaluateBlivreSourceArtifacts({
      packagePresent: true,
      sha256Actual: EXPECTED_PORBR2018_USFX_SHA256,
      coprHtml: null,
      usfxXml: null,
    })
    expect(partial.creditsOk).toBeNull()
    expect(partial.textsOk).toBeNull()
    expect(partial.remoteApplyReady).toBe(false)
  })

  it("exige ZIP presente para apply remoto (interrompe se ausente)", () => {
    expect(() =>
      assertBlivreSourceReadyForRemoteApply("C:\\path\\that\\does\\not\\exist\\oraora"),
    ).toThrow(/BLOCKED: fonte BLIVRE/)
  })
})

describe("DATA-03 preview fingerprint roles", () => {
  it("exige direct e pooled canônicos sem fallback", () => {
    expect(() =>
      assertPreviewRoleFingerprints({
        directFingerprint: PREVIEW_DIRECT_FINGERPRINT,
        runtimeFingerprint: PREVIEW_DIRECT_FINGERPRINT,
      }),
    ).toThrow(/pooled/)

    expect(() =>
      assertPreviewRoleFingerprints({
        directFingerprint: PREVIEW_POOLED_FINGERPRINT,
        runtimeFingerprint: PREVIEW_POOLED_FINGERPRINT,
      }),
    ).toThrow(/direct/)

    expect(() =>
      assertPreviewRoleFingerprints({
        directFingerprint: PREVIEW_DIRECT_FINGERPRINT,
        runtimeFingerprint: "deadbeefdeadbeef",
      }),
    ).toThrow(/pooled/)

    expect(() =>
      assertPreviewRoleFingerprints({
        directFingerprint: PREVIEW_DIRECT_FINGERPRINT,
        runtimeFingerprint: PREVIEW_POOLED_FINGERPRINT,
      }),
    ).not.toThrow()
  })
})
