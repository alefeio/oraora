import { describe, expect, it } from "vitest"
import {
  BLIVRE_EDITION,
  BLIVRE_PASSAGE_TEXTS,
  getBlivreLicensedPassageSeeds,
  SCRIPTURE_PASSAGES,
} from "@/modules/scripture"
import { preferLicensedSuggestions } from "@/modules/scripture/suggestions"
import {
  canExposeScriptureText,
  resolveExposedScriptureText,
} from "@/modules/scripture/text-exposure"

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

  it("documenta licença CC BY 3.0 BR do pacote obtido e uso comercial com atribuição", () => {
    expect(BLIVRE_EDITION.editionCode).toBe("porbr2018")
    expect(BLIVRE_EDITION.licenseSpdx).toBe("CC-BY-3.0-BR")
    expect(BLIVRE_EDITION.commercialUseAllowedWithAttribution).toBe(true)
    expect(BLIVRE_EDITION.sourceArchiveSha256).toMatch(/^[A-F0-9]{64}$/)
    expect(BLIVRE_EDITION.attributionFull).toContain("Diego Santos")
  })

  it("Filipenses 4:6-7 inclui intervalo e 1Ts 5:18 é o texto de gratidão", () => {
    expect(BLIVRE_PASSAGE_TEXTS["Filipenses 4:6-7"]).toMatch(/^6 /)
    expect(BLIVRE_PASSAGE_TEXTS["Filipenses 4:6-7"]).toMatch(/ 7 /)
    expect(BLIVRE_PASSAGE_TEXTS["1 Tessalonicenses 5:18"]).toMatch(/Agradecei em tudo/)
    expect(BLIVRE_PASSAGE_TEXTS["1 Tessalonicenses 5:18"]).not.toMatch(/Orai sem cessar/)
  })
})

describe("scripture text exposure gate", () => {
  it("só expõe licensed e public_domain", () => {
    expect(canExposeScriptureText("licensed")).toBe(true)
    expect(canExposeScriptureText("public_domain")).toBe(true)
    expect(canExposeScriptureText("reference_only")).toBe(false)
    expect(canExposeScriptureText("mystery")).toBe(false)
    expect(
      resolveExposedScriptureText({ licenseStatus: "reference_only", textBody: "segredo" }),
    ).toBeNull()
    expect(
      resolveExposedScriptureText({ licenseStatus: "licensed", textBody: "  texto  " }),
    ).toBe("texto")
  })
})

describe("preferLicensedSuggestions", () => {
  it("deduplica por referenceLabel priorizando edição com texto", () => {
    const result = preferLicensedSuggestions([
      {
        id: "ref",
        referenceLabel: "Salmo 23:1",
        book: "Salmo",
        chapter: 23,
        verseStart: 1,
        verseEnd: null,
        translationCode: "",
        licenseStatus: "reference_only",
        textBody: null,
        topic: "Espiritual",
      },
      {
        id: "lic",
        referenceLabel: "Salmo 23:1",
        book: "Salmo",
        chapter: 23,
        verseStart: 1,
        verseEnd: null,
        translationCode: "BLIVRE",
        licenseStatus: "licensed",
        textBody: "O SENHOR é meu pastor, nada me faltará.",
        topic: "Espiritual",
      },
    ])
    expect(result).toHaveLength(1)
    expect(result[0]?.id).toBe("lic")
    expect(result[0]?.textBody).toMatch(/pastor/)
  })
})
