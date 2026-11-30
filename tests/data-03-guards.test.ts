import fs from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"
import {
  assertPreviewRoleFingerprints,
  fingerprintDatabaseUrl,
  PREVIEW_DIRECT_FINGERPRINT,
  PREVIEW_POOLED_FINGERPRINT,
} from "@/lib/db/write-target"
import { classifyData03Destinations } from "@/modules/scripture/data-03-targets"
import {
  assertBlivreSourceReadyForRemoteApply,
  evaluateBlivreSourceArtifacts,
  EXPECTED_PORBR2018_USFX_SHA256,
  verifyBlivreZipBytes,
  verifyLocalBlivrePackage,
} from "@/modules/scripture/source-verification"

describe("DATA-03 source guards (ZIP nativo)", () => {
  it("bloqueia fonte ausente ou com SHA/créditos/textos null/false", () => {
    const missing = evaluateBlivreSourceArtifacts({
      packagePresent: false,
      sha256Actual: null,
      coprHtml: null,
      usfxXml: null,
    })
    expect(missing.remoteApplyReady).toBe(false)

    const badSha = evaluateBlivreSourceArtifacts({
      packagePresent: true,
      sha256Actual: "0".repeat(64),
      coprHtml:
        "Bíblia Livre Diego Santos Mario Sérgio Marco Teles fevereiro de 2018 Creative Commons Atribuição 3.0 Brasil",
      usfxXml: "<book id='PSA'></book>",
    })
    expect(badSha.sha256Ok).toBe(false)
    expect(badSha.remoteApplyReady).toBe(false)
  })

  it("exige ZIP presente para apply remoto (interrompe se ausente)", () => {
    expect(() =>
      assertBlivreSourceReadyForRemoteApply("C:\\path\\that\\does\\not\\exist\\oraora"),
    ).toThrow(/BLOCKED: fonte BLIVRE/)
  })

  it("valida o pacote oficial com leitor ZIP (sem tar) quando presente", () => {
    const zipPath = path.join(process.cwd(), "tmp-blivre", "porbr2018_usfx.zip")
    if (!fs.existsSync(zipPath)) {
      expect(verifyLocalBlivrePackage().remoteApplyReady).toBe(false)
      return
    }
    const bytes = fs.readFileSync(zipPath)
    const fromBytes = verifyBlivreZipBytes(bytes)
    expect(fromBytes.sha256Actual).toBe(EXPECTED_PORBR2018_USFX_SHA256)
    expect(fromBytes.sha256Ok).toBe(true)
    expect(fromBytes.creditsOk).toBe(true)
    expect(fromBytes.textsOk).toBe(true)
    expect(fromBytes.remoteApplyReady).toBe(true)

    const fromPath = verifyLocalBlivrePackage(process.cwd(), { requireForRemoteApply: true })
    expect(fromPath.remoteApplyReady).toBe(true)
    expect(fromPath.sha256Actual).toBe(fromBytes.sha256Actual)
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
        directFingerprint: PREVIEW_DIRECT_FINGERPRINT,
        runtimeFingerprint: PREVIEW_POOLED_FINGERPRINT,
      }),
    ).not.toThrow()
  })
})

describe("DATA-03 destination classification (sem rede)", () => {
  const localUrl = "postgresql://intercessao:intercessao@127.0.0.1:55433/intercessao_test"
  const remoteDirect = "postgresql://u:p@db.prisma.io:5432/postgres?sslmode=require"
  const remotePooled = "postgresql://u:p@pooled.db.prisma.io:5432/postgres?sslmode=require"

  it("modo local exige direct e runtime locais autorizados", () => {
    const ok = classifyData03Destinations("local", {
      DIRECT_URL: localUrl,
      RUNTIME_DATABASE_URL: localUrl,
      DATABASE_URL: localUrl,
    })
    expect(ok.ok).toBe(true)
    expect(ok.direct.authorizedLocal).toBe(true)
    expect(ok.runtime.authorizedLocal).toBe(true)
  })

  it("bloqueia combinação local/remoto e remoto/local", () => {
    const localRemote = classifyData03Destinations("local", {
      DIRECT_URL: localUrl,
      RUNTIME_DATABASE_URL: remotePooled,
      DATABASE_URL: localUrl,
    })
    expect(localRemote.ok).toBe(false)
    expect(localRemote.blockReasons.join(" ")).toMatch(/local \+ runtime remoto|runtime local não autorizado|runtime\.local=false/)

    const remoteLocal = classifyData03Destinations("local", {
      DIRECT_URL: remoteDirect,
      RUNTIME_DATABASE_URL: localUrl,
      DATABASE_URL: remoteDirect,
    })
    expect(remoteLocal.ok).toBe(false)
    expect(remoteLocal.blockReasons.join(" ")).toMatch(/direct remoto|direct\.local=false|local não autorizado/)
  })

  it("modo Preview exige fingerprints por papel (sem usar pooled=direct)", () => {
    // Sem rede: fingerprints reais dependem do hostname|user|path.
    const directFp = fingerprintDatabaseUrl(remoteDirect)
    const pooledFp = fingerprintDatabaseUrl(remotePooled)
    expect(directFp.fingerprint).not.toBe(pooledFp.fingerprint)

    const swapped = classifyData03Destinations("preview", {
      DIRECT_URL: remotePooled,
      RUNTIME_DATABASE_URL: remoteDirect,
      DATABASE_URL_POOLED: remoteDirect,
      DATABASE_URL: remotePooled,
    })
    expect(swapped.ok).toBe(false)

    const missingPooled = classifyData03Destinations("preview", {
      DIRECT_URL: remoteDirect,
      RUNTIME_DATABASE_URL: remoteDirect,
      DATABASE_URL: remoteDirect,
    })
    expect(missingPooled.ok).toBe(false)
    expect(missingPooled.runtime.fingerprint).toBe(missingPooled.direct.fingerprint)
  })
})
