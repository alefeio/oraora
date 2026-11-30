import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { createHash } from "node:crypto"
import { execFileSync } from "node:child_process"
import { BLIVRE_EDITION, BLIVRE_PASSAGE_TEXTS, getBlivreLicensedPassageSeeds } from "./blivre-edition"

export const EXPECTED_PORBR2018_USFX_SHA256 =
  "C123195C7988B85D3687E240D8872CF822EA76952E3F3DF11B86A7394996B8EE"

const USFX_BOOK_BY_LABEL: Record<string, { book: string; chapter: number; vs: number; ve: number }> =
  {
    "Isaías 41:10": { book: "ISA", chapter: 41, vs: 10, ve: 10 },
    "Salmo 46:1": { book: "PSA", chapter: 46, vs: 1, ve: 1 },
    "Filipenses 4:6-7": { book: "PHP", chapter: 4, vs: 6, ve: 7 },
    "Salmo 34:18": { book: "PSA", chapter: 34, vs: 18, ve: 18 },
    "Romanos 12:12": { book: "ROM", chapter: 12, vs: 12, ve: 12 },
    "Colossenses 3:23": { book: "COL", chapter: 3, vs: 23, ve: 23 },
    "Mateus 6:33": { book: "MAT", chapter: 6, vs: 33, ve: 33 },
    "Salmo 23:1": { book: "PSA", chapter: 23, vs: 1, ve: 1 },
    "1 Tessalonicenses 5:18": { book: "1TH", chapter: 5, vs: 18, ve: 18 },
    "Tiago 5:16": { book: "JAS", chapter: 5, vs: 16, ve: 16 },
  }

function cleanVerseChunk(chunk: string): string {
  return chunk
    .replace(/<f\b[\s\S]*?<\/f>/g, "")
    .replace(/<[^>]+>/g, "")
    .replace(/\s+/g, " ")
    .trim()
}

function extractVerseText(
  bookXml: string,
  bookId: string,
  chapter: number,
  verse: number,
): string | null {
  const needle = `bcv="${bookId}.${chapter}.${verse}"`
  const bcvAt = bookXml.indexOf(needle)
  if (bcvAt < 0) return null
  const afterOpen = bookXml.indexOf("/>", bcvAt)
  if (afterOpen < 0) return null
  const contentStart = afterOpen + 2
  const ve = bookXml.indexOf("<ve", contentStart)
  const chunk =
    ve >= 0 ? bookXml.slice(contentStart, ve) : bookXml.slice(contentStart, contentStart + 800)
  return cleanVerseChunk(chunk)
}

function extractPassageFromUsfx(xml: string, label: string): string | null {
  const meta = USFX_BOOK_BY_LABEL[label]
  if (!meta) return null
  const bookRe = new RegExp(`<book id="${meta.book}">([\\s\\S]*?)</book>`, "i")
  const bookMatch = xml.match(bookRe)
  if (!bookMatch) return null
  const parts: string[] = []
  for (let v = meta.vs; v <= meta.ve; v++) {
    const vt = extractVerseText(bookMatch[1]!, meta.book, meta.chapter, v)
    if (!vt) return null
    parts.push(meta.vs !== meta.ve ? `${v} ${vt}` : vt)
  }
  return parts.join(" ")
}

export function verifyBlivreEditionCredits(coprHtml: string): {
  ok: boolean
  missing: string[]
} {
  const required = [
    "Bíblia Livre",
    "Diego Santos",
    "Mario Sérgio",
    "Marco Teles",
    "fevereiro de 2018",
    "Creative Commons Atribuição 3.0 Brasil",
  ]
  const missing = required.filter((needle) => !coprHtml.includes(needle))
  return { ok: missing.length === 0, missing }
}

export function verifyBlivrePassageTextsAgainstUsfx(usfxXml: string): {
  ok: boolean
  mismatches: Array<{ referenceLabel: string; detail: string }>
} {
  const mismatches: Array<{ referenceLabel: string; detail: string }> = []
  for (const seed of getBlivreLicensedPassageSeeds()) {
    const fromXml = extractPassageFromUsfx(usfxXml, seed.referenceLabel)
    if (!fromXml) {
      mismatches.push({ referenceLabel: seed.referenceLabel, detail: "ausente no USFX" })
      continue
    }
    if (fromXml !== seed.textBody || fromXml !== BLIVRE_PASSAGE_TEXTS[seed.referenceLabel]) {
      mismatches.push({
        referenceLabel: seed.referenceLabel,
        detail: "texto canônico ≠ USFX",
      })
    }
  }
  return { ok: mismatches.length === 0, mismatches }
}

export function sha256File(filePath: string): string {
  const buf = fs.readFileSync(filePath)
  return createHash("sha256").update(buf).digest("hex").toUpperCase()
}

export type BlivrePackageCheck = {
  packagePresent: boolean
  sha256Ok: boolean | null
  sha256Actual: string | null
  creditsOk: boolean | null
  textsOk: boolean | null
  details: string[]
  /** true somente quando ZIP presente e SHA/créditos/textos === true */
  remoteApplyReady: boolean
}

/** Avalia artefatos já carregados (testes / pós-extração do ZIP verificado). */
export function evaluateBlivreSourceArtifacts(input: {
  packagePresent: boolean
  sha256Actual: string | null
  coprHtml: string | null
  usfxXml: string | null
}): BlivrePackageCheck {
  const details: string[] = []
  const sha256Ok =
    input.sha256Actual == null
      ? null
      : input.sha256Actual.toUpperCase() === EXPECTED_PORBR2018_USFX_SHA256

  if (!input.packagePresent) {
    details.push("pacote ZIP ausente")
  } else if (sha256Ok === true) {
    details.push("SHA-256 porbr2018_usfx.zip confere")
  } else if (sha256Ok === false) {
    details.push(`SHA-256 divergente: ${input.sha256Actual}`)
  } else {
    details.push("SHA-256 não calculado")
  }

  let creditsOk: boolean | null = null
  if (input.coprHtml == null) {
    details.push("copr.htm ausente")
  } else {
    const credits = verifyBlivreEditionCredits(input.coprHtml)
    creditsOk = credits.ok
    details.push(
      credits.ok
        ? "créditos copr.htm conferem"
        : `créditos ausentes: ${credits.missing.join(",")}`,
    )
  }

  let textsOk: boolean | null = null
  if (input.usfxXml == null) {
    details.push("USFX XML ausente")
  } else {
    const texts = verifyBlivrePassageTextsAgainstUsfx(input.usfxXml)
    textsOk = texts.ok
    details.push(
      texts.ok
        ? "10 textos canônicos = USFX"
        : `mismatches: ${texts.mismatches.map((m) => m.referenceLabel).join(",")}`,
    )
  }

  details.push(
    `edição registrada: ${BLIVRE_EDITION.editionCode} / ${BLIVRE_EDITION.licenseSpdx}`,
  )

  const remoteApplyReady =
    input.packagePresent && sha256Ok === true && creditsOk === true && textsOk === true

  return {
    packagePresent: input.packagePresent,
    sha256Ok,
    sha256Actual: input.sha256Actual,
    creditsOk,
    textsOk,
    details,
    remoteApplyReady,
  }
}

function extractVerifiedZipArtifacts(zipPath: string): { coprHtml: string; usfxXml: string } {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "blivre-verify-"))
  try {
    execFileSync("tar", ["-xf", zipPath, "-C", tmp], { stdio: ["ignore", "pipe", "pipe"] })
    const candidates = {
      copr: [
        path.join(tmp, "copr.htm"),
        path.join(tmp, "usfx", "copr.htm"),
      ],
      usfx: [
        path.join(tmp, "porbr2018_usfx.xml"),
        path.join(tmp, "usfx", "porbr2018_usfx.xml"),
      ],
    }
    const coprPath = candidates.copr.find((p) => fs.existsSync(p))
    const usfxPath = candidates.usfx.find((p) => fs.existsSync(p))
    if (!coprPath || !usfxPath) {
      // Busca recursiva leve
      const walk = (dir: string, acc: string[] = []): string[] => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name)
          if (entry.isDirectory()) walk(full, acc)
          else acc.push(full)
        }
        return acc
      }
      const files = walk(tmp)
      const foundCopr = files.find((f) => path.basename(f).toLowerCase() === "copr.htm")
      const foundUsfx = files.find((f) => path.basename(f).toLowerCase() === "porbr2018_usfx.xml")
      if (!foundCopr || !foundUsfx) {
        throw new Error("BLOCKED: ZIP verificado sem copr.htm ou porbr2018_usfx.xml")
      }
      return {
        coprHtml: fs.readFileSync(foundCopr, "utf8"),
        usfxXml: fs.readFileSync(foundUsfx, "utf8"),
      }
    }
    return {
      coprHtml: fs.readFileSync(coprPath, "utf8"),
      usfxXml: fs.readFileSync(usfxPath, "utf8"),
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
}

/**
 * Verifica o pacote local.
 * Para apply remoto: exige ZIP presente e extrai XML/copr do próprio ZIP hasheado.
 */
export function verifyLocalBlivrePackage(
  repoRoot = process.cwd(),
  options: { requireForRemoteApply?: boolean } = {},
): BlivrePackageCheck {
  const zipPath = path.join(repoRoot, "tmp-blivre", "porbr2018_usfx.zip")
  const packagePresent = fs.existsSync(zipPath)

  if (options.requireForRemoteApply) {
    if (!packagePresent) {
      return evaluateBlivreSourceArtifacts({
        packagePresent: false,
        sha256Actual: null,
        coprHtml: null,
        usfxXml: null,
      })
    }
    const sha256Actual = sha256File(zipPath)
    if (sha256Actual !== EXPECTED_PORBR2018_USFX_SHA256) {
      return evaluateBlivreSourceArtifacts({
        packagePresent: true,
        sha256Actual,
        coprHtml: null,
        usfxXml: null,
      })
    }
    const extracted = extractVerifiedZipArtifacts(zipPath)
    return evaluateBlivreSourceArtifacts({
      packagePresent: true,
      sha256Actual,
      coprHtml: extracted.coprHtml,
      usfxXml: extracted.usfxXml,
    })
  }

  // Modo local/diagnóstico: ZIP opcional; se existir, valida a partir do ZIP.
  if (!packagePresent) {
    const usfxPath = path.join(repoRoot, "tmp-blivre", "usfx", "porbr2018_usfx.xml")
    const coprPath = path.join(repoRoot, "tmp-blivre", "usfx", "copr.htm")
    return evaluateBlivreSourceArtifacts({
      packagePresent: false,
      sha256Actual: null,
      coprHtml: fs.existsSync(coprPath) ? fs.readFileSync(coprPath, "utf8") : null,
      usfxXml: fs.existsSync(usfxPath) ? fs.readFileSync(usfxPath, "utf8") : null,
    })
  }

  const sha256Actual = sha256File(zipPath)
  if (sha256Actual !== EXPECTED_PORBR2018_USFX_SHA256) {
    return evaluateBlivreSourceArtifacts({
      packagePresent: true,
      sha256Actual,
      coprHtml: null,
      usfxXml: null,
    })
  }
  const extracted = extractVerifiedZipArtifacts(zipPath)
  return evaluateBlivreSourceArtifacts({
    packagePresent: true,
    sha256Actual,
    coprHtml: extracted.coprHtml,
    usfxXml: extracted.usfxXml,
  })
}

/** Interrompe apply remoto se fonte não estiver integralmente aprovada. */
export function assertBlivreSourceReadyForRemoteApply(repoRoot = process.cwd()): BlivrePackageCheck {
  const check = verifyLocalBlivrePackage(repoRoot, { requireForRemoteApply: true })
  if (!check.remoteApplyReady) {
    throw new Error(
      `BLOCKED: fonte BLIVRE incompleta/divergente antes da conexão remota (${check.details.join("; ")})`,
    )
  }
  return check
}
