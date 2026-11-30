import { SCRIPTURE_PASSAGES } from "./catalog"

/**
 * Edição Bíblia Livre (BLIVRE) — porbr2018 — textos das 10 passagens do catálogo.
 *
 * Fonte obtida: eBible.org USFX zip `porbr2018_usfx.zip`
 * SHA-256: C123195C7988B85D3687E240D8872CF822EA76952E3F3DF11B86A7394996B8EE
 * Licença no pacote obtido (copr.htm / metadata): CC BY 3.0 Brasil.
 * (Redistribuidores podem citar CC BY 4.0; documentamos a licença do arquivo efetivo.)
 *
 * Textos extraídos do USFX com notas de rodapé removidas; sem adaptação editorial.
 */
export const BLIVRE_TRANSLATION_CODE = "BLIVRE" as const

export const BLIVRE_EDITION = {
  name: "Bíblia Livre",
  shortName: "BLIVRE",
  translationCode: BLIVRE_TRANSLATION_CODE,
  editionCode: "porbr2018",
  authors: ["Diego Santos", "Mario Sérgio", "Marco Teles"] as const,
  versionDate: "2018-02",
  licenseName: "Creative Commons Atribuição 3.0 Brasil",
  licenseSpdx: "CC-BY-3.0-BR",
  licenseUrl: "https://creativecommons.org/licenses/by/3.0/br/",
  sourceUrl: "https://ebible.org/porbr2018/",
  copyrightUrl: "https://ebible.org/porbr2018/copr.htm",
  detailsUrl: "https://ebible.org/find/details.php?id=porbr2018",
  projectUrl: "http://sites.google.com/site/biblialivre/",
  commercialUseAllowedWithAttribution: true,
  licenseStatus: "licensed" as const,
  sourceArchive: "porbr2018_usfx.zip",
  sourceArchiveSha256: "C123195C7988B85D3687E240D8872CF822EA76952E3F3DF11B86A7394996B8EE",
  attributionShort: "Bíblia Livre (BLIVRE)",
  attributionFull:
    "Texto bíblico: Bíblia Livre (BLIVRE), Copyright © Diego Santos, Mario Sérgio e Marco Teles — fevereiro de 2018. Licença Creative Commons Atribuição 3.0 Brasil (https://creativecommons.org/licenses/by/3.0/br/). Fonte: https://ebible.org/porbr2018/",
} as const

/** Textos integrais verificados no USFX porbr2018 (10 passagens do catálogo). */
export const BLIVRE_PASSAGE_TEXTS: Readonly<Record<string, string>> = {
  "Isaías 41:10":
    "Não temas, porque eu estou contigo; não te assombres, porque eu sou teu Deus. Eu te fortaleço, te ajudo, e te sustento com a minha mão direita de justiça.",
  "Salmo 46:1": "Deus é nosso refúgio e fortaleza, um socorro bem presente na angústia.",
  "Filipenses 4:6-7":
    "6 Não estejais ansiosos por coisa alguma; mas em tudo, por meio de orações e súplicas com ações de gratidão, sejam os vossos pedidos conhecidos por Deus; 7 e a paz de Deus, que excede todo entendimento, guardará os vossos corações e as vossas mentes em Cristo Jesus.",
  "Salmo 34:18":
    "O SENHOR está perto dos quebrantados de coração, e salva os contritos de espírito.",
  "Romanos 12:12":
    "Alegrai-vos na esperança. Sede pacientes na aflição. Perseverai na oração.",
  "Colossenses 3:23":
    "E tudo quanto fizerdes, fazei de coração, como para o Senhor, e não para as pessoas.",
  "Mateus 6:33":
    "Mas buscai primeiramente o reino de Deus e sua justiça, e todas essas coisas vos serão acrescentadas.",
  "Salmo 23:1": "O SENHOR é meu pastor, nada me faltará.",
  "1 Tessalonicenses 5:18":
    "Agradecei em tudo, pois essa é a vontade de Deus em Cristo Jesus para vós mesmos.",
  "Tiago 5:16":
    "Confessai as vossas culpas uns aos outros, e orai uns pelos outros, para que sejais curados. A oração de um justo muito pode efetuar.",
}

export type BlivreLicensedPassageSeed = {
  referenceLabel: string
  book: string
  chapter: number
  verseStart: number
  verseEnd: number | null
  topics: readonly string[]
  textBody: string
  translationCode: typeof BLIVRE_TRANSLATION_CODE
  licenseStatus: "licensed"
}

/** Espelha o catálogo de referências com texto BLIVRE — sem ampliar o conjunto. */
export function getBlivreLicensedPassageSeeds(): BlivreLicensedPassageSeed[] {
  return SCRIPTURE_PASSAGES.map((passage) => {
    const textBody = BLIVRE_PASSAGE_TEXTS[passage.referenceLabel]
    if (!textBody) {
      throw new Error(`BLIVRE: texto ausente para ${passage.referenceLabel}`)
    }
    return {
      referenceLabel: passage.referenceLabel,
      book: passage.book,
      chapter: passage.chapter,
      verseStart: passage.verseStart,
      verseEnd: "verseEnd" in passage ? (passage.verseEnd ?? null) : null,
      topics: passage.topics,
      textBody,
      translationCode: BLIVRE_TRANSLATION_CODE,
      licenseStatus: "licensed" as const,
    }
  })
}
