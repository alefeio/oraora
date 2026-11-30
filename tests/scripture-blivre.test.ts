import { describe, expect, it } from "vitest"
import {
  BLIVRE_EDITION,
  BLIVRE_PASSAGE_TEXTS,
  EXPECTED_PORBR2018_USFX_SHA256,
  getBlivreLicensedPassageSeeds,
  hasBlivreProvenance,
  mergeEnsuredSuggestion,
  preferLicensedSuggestions,
  resolveExposedScriptureText,
  SCRIPTURE_PASSAGES,
  verifyBlivreEditionCredits,
  verifyBlivrePassageTextsAgainstUsfx,
  verifyLocalBlivrePackage,
} from "@/modules/scripture"
import type { ScriptureSuggestionDto } from "@/modules/scripture"

function suggestion(
  partial: Partial<ScriptureSuggestionDto> & Pick<ScriptureSuggestionDto, "id" | "referenceLabel">,
): ScriptureSuggestionDto {
  return {
    book: "Salmo",
    chapter: 23,
    verseStart: 1,
    verseEnd: null,
    translationCode: null,
    licenseStatus: "reference_only",
    textBody: null,
    topic: null,
    ...partial,
  }
}

describe("SCRIPTURE-01 BLIVRE edition", () => {
  it("tem exatamente as 10 passagens do catálogo com texto não vazio", () => {
    const seeds = getBlivreLicensedPassageSeeds()
    expect(seeds).toHaveLength(SCRIPTURE_PASSAGES.length)
    expect(seeds).toHaveLength(10)
    for (const seed of seeds) {
      expect(seed.translationCode).toBe("BLIVRE")
      expect(seed.licenseStatus).toBe("licensed")
      expect(seed.textBody.trim().length).toBeGreaterThan(10)
      expect(BLIVRE_PASSAGE_TEXTS[seed.referenceLabel]).toBe(seed.textBody)
    }
  })

  it("documenta licença CC BY 3.0 BR e SHA do pacote obtido", () => {
    expect(BLIVRE_EDITION.editionCode).toBe("porbr2018")
    expect(BLIVRE_EDITION.licenseSpdx).toBe("CC-BY-3.0-BR")
    expect(BLIVRE_EDITION.commercialUseAllowedWithAttribution).toBe(true)
    expect(BLIVRE_EDITION.sourceArchiveSha256).toBe(EXPECTED_PORBR2018_USFX_SHA256)
    expect(BLIVRE_EDITION.attributionFull).toContain("Diego Santos")
  })

  it("valida créditos e textos quando o pacote local está presente", () => {
    const local = verifyLocalBlivrePackage()
    if (local.packagePresent) {
      expect(local.sha256Ok).toBe(true)
      expect(local.creditsOk).toBe(true)
      expect(local.textsOk).toBe(true)
      expect(local.remoteApplyReady).toBe(true)
    } else {
      const credits = verifyBlivreEditionCredits(
        "Bíblia Livre Diego Santos Mario Sérgio Marco Teles fevereiro de 2018 Creative Commons Atribuição 3.0 Brasil",
      )
      expect(credits.ok).toBe(true)
      expect(verifyBlivrePassageTextsAgainstUsfx("").ok).toBe(false)
      expect(local.remoteApplyReady).toBe(false)
    }
  })
})

describe("scripture text provenance gate", () => {
  it("exige BLIVRE + texto canônico; licensed isolado não basta", () => {
    const label = "Salmo 23:1"
    const canonical = BLIVRE_PASSAGE_TEXTS[label]!
    expect(
      hasBlivreProvenance({
        referenceLabel: label,
        translationCode: "BLIVRE",
        licenseStatus: "licensed",
        textBody: canonical,
      }),
    ).toBe(true)
    expect(
      resolveExposedScriptureText({
        referenceLabel: label,
        translationCode: "BLIVRE",
        licenseStatus: "licensed",
        textBody: "texto adulterado",
      }),
    ).toBeNull()
    expect(
      resolveExposedScriptureText({
        referenceLabel: label,
        translationCode: "OTHER",
        licenseStatus: "licensed",
        textBody: canonical,
      }),
    ).toBeNull()
    expect(
      resolveExposedScriptureText({
        referenceLabel: label,
        translationCode: "",
        licenseStatus: "reference_only",
        textBody: canonical,
      }),
    ).toBeNull()
    expect(
      resolveExposedScriptureText({
        referenceLabel: label,
        translationCode: "BLIVRE",
        licenseStatus: "public_domain",
        textBody: canonical,
      }),
    ).toBeNull()
  })
})

describe("preferLicensedSuggestions + historical merge", () => {
  it("deduplica priorizando BLIVRE e anexa ID histórico reference_only", () => {
    const preferred = preferLicensedSuggestions([
      suggestion({
        id: "ref",
        referenceLabel: "Salmo 23:1",
        translationCode: "",
        licenseStatus: "reference_only",
        textBody: null,
        topic: "Espiritual",
      }),
      suggestion({
        id: "lic",
        referenceLabel: "Salmo 23:1",
        translationCode: "BLIVRE",
        licenseStatus: "licensed",
        textBody: BLIVRE_PASSAGE_TEXTS["Salmo 23:1"]!,
        topic: "Espiritual",
      }),
    ])
    expect(preferred).toHaveLength(1)
    expect(preferred[0]?.id).toBe("lic")

    const merged = mergeEnsuredSuggestion(
      preferred,
      suggestion({
        id: "ref",
        referenceLabel: "Salmo 23:1",
        translationCode: "",
        licenseStatus: "reference_only",
        textBody: null,
        historicalRecovery: true,
      }),
    )
    expect(merged).toHaveLength(2)
    expect(merged.map((m) => m.id).sort()).toEqual(["lic", "ref"])
    expect(merged.find((m) => m.id === "ref")?.textBody).toBeNull()
    expect(merged.find((m) => m.id === "ref")?.historicalRecovery).toBe(true)
  })
})
