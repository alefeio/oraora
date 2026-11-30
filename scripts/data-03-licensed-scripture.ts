/**
 * DATA-03 / SCRIPTURE-01 — insert-only das 10 passagens BLIVRE licenciadas.
 *
 * Uso:
 *   npx tsx scripts/data-03-licensed-scripture.ts                 # dry-run local
 *   npx tsx scripts/data-03-licensed-scripture.ts --preview --env-file=...
 *   AUTHORIZE_DATA_03=1 npx tsx scripts/data-03-licensed-scripture.ts --preview --env-file=... --apply
 *
 * Não aplica no Preview sem autorização expressa do proprietário.
 * Não atualiza/exclui registros reference_only. Sem migrations. Sem seed geral.
 */
import { config as loadEnv } from "dotenv"

const requirePreview = process.argv.includes("--preview")
const apply = process.argv.includes("--apply")
const envFileArg = process.argv.find((a) => a.startsWith("--env-file="))?.slice("--env-file=".length)

if (requirePreview) {
  const previewFile = envFileArg || ".env.preview.invariant.tmp"
  loadEnv({ path: previewFile, quiet: true, override: true })
  const direct =
    process.env.DATABASE_URL_UNPOOLED?.trim() ||
    process.env.PRISMA_DATABASE_URL?.trim() ||
    process.env.POSTGRES_URL?.trim() ||
    process.env.DATABASE_URL?.trim()
  const pooled = process.env.DATABASE_URL_POOLED?.trim() || direct
  if (!direct || !pooled || direct.includes("[SENSITIVE]") || pooled.includes("[SENSITIVE]")) {
    throw new Error(
      `Preview URLs inválidas. Use: vercel env pull ${previewFile} --environment preview`,
    )
  }
  process.env.DIRECT_URL = direct
  process.env.DATABASE_URL = direct
  process.env.RUNTIME_DATABASE_URL = pooled
  process.env.ALLOW_REMOTE_DB_WRITE = apply ? "true" : "false"
  delete process.env.VERCEL_ENV
  console.info("preview_env_file", previewFile)
} else {
  loadEnv({ path: ".env.local", quiet: true })
  loadEnv({ path: ".env", quiet: true })
}

async function main() {
  const { assertDatabaseWriteAllowed, redactDatabaseTarget } = await import("../src/lib/db/guards")
  const { prisma } = await import("../src/lib/db/prisma")
  const {
    PREVIEW_DIRECT_FINGERPRINT,
    PREVIEW_POOLED_FINGERPRINT,
    proveEffectivePrismaWriteTarget,
  } = await import("../src/lib/db/write-target")
  const { BLIVRE_EDITION, getBlivreLicensedPassageSeeds } = await import(
    "../src/modules/scripture/blivre-edition"
  )
  const {
    expectedLicensedBlivreInsertCounts,
    insertLicensedBlivrePassagesOnly,
  } = await import("../src/modules/scripture/insert-licensed-blivre")
  const { OFFICIAL_SCRIPTURE_EXPECTED } = await import(
    "../src/modules/scripture/expected-counts"
  )

  if (apply && requirePreview && process.env.AUTHORIZE_DATA_03 !== "1") {
    throw new Error("BLOCKED: defina AUTHORIZE_DATA_03=1 para apply no Preview")
  }

  console.info("mode", apply ? "apply" : "dry-run")
  if (apply) {
    const target = assertDatabaseWriteAllowed()
    console.info("guard_target", redactDatabaseTarget(target))
  }
  console.info("edition", {
    name: BLIVRE_EDITION.name,
    translationCode: BLIVRE_EDITION.translationCode,
    editionCode: BLIVRE_EDITION.editionCode,
    license: BLIVRE_EDITION.licenseName,
    licenseUrl: BLIVRE_EDITION.licenseUrl,
    sourceUrl: BLIVRE_EDITION.sourceUrl,
    sha256: BLIVRE_EDITION.sourceArchiveSha256,
    commercialUse: BLIVRE_EDITION.commercialUseAllowedWithAttribution,
  })

  const seeds = getBlivreLicensedPassageSeeds()
  const expectedInserts = expectedLicensedBlivreInsertCounts()
  console.info("planned_inserts", {
    passages: expectedInserts.passages,
    passageTopicLinks: expectedInserts.passageTopicLinks,
    labels: seeds.map((s) => s.referenceLabel),
  })

  const proof = await proveEffectivePrismaWriteTarget(prisma, {
    requirePreview,
    expectedPreviewFingerprints: [PREVIEW_DIRECT_FINGERPRINT, PREVIEW_POOLED_FINGERPRINT],
  })
  console.info("effective_write_target", {
    runtimeFingerprint: proof.runtime.fingerprint,
    directFingerprint: proof.direct.fingerprint,
    liveDatabase: proof.liveDatabase,
    authorizedPreview: proof.authorizedPreview,
    authorizedLocal: proof.authorizedLocal,
  })

  const [passages, topics, categoryLinks, passageLinks, referenceOnly, licensed] =
    await Promise.all([
      prisma.scripturePassage.count(),
      prisma.scriptureTopic.count(),
      prisma.categoryScriptureTopic.count(),
      prisma.scripturePassageTopic.count(),
      prisma.scripturePassage.count({ where: { licenseStatus: "reference_only" } }),
      prisma.scripturePassage.count({
        where: { translationCode: BLIVRE_EDITION.translationCode },
      }),
    ])
  console.info("inventory_before", {
    passages,
    topics,
    categoryLinks,
    passageLinks,
    referenceOnly,
    licensedBlivre: licensed,
    officialExpectedReferenceCatalog: OFFICIAL_SCRIPTURE_EXPECTED,
  })

  const already = await prisma.scripturePassage.findMany({
    where: { translationCode: BLIVRE_EDITION.translationCode },
    select: { referenceLabel: true, licenseStatus: true, textBody: true },
    orderBy: { referenceLabel: "asc" },
  })
  console.info("existing_blivre_rows", {
    count: already.length,
    labels: already.map((r) => r.referenceLabel),
  })

  const missing = seeds.filter(
    (s) => !already.some((r) => r.referenceLabel === s.referenceLabel),
  )
  console.info("missing_blivre_rows", {
    count: missing.length,
    labels: missing.map((s) => s.referenceLabel),
  })

  if (!apply) {
    console.info("dry-run_ok", {
      wouldCreatePassages: missing.length,
      wouldCreateTopicLinksMax: expectedInserts.passageTopicLinks,
      preservesReferenceOnly: true,
      migrations: 0,
    })
    return
  }

  const recheck = await proveEffectivePrismaWriteTarget(prisma, {
    requirePreview,
    expectedPreviewFingerprints: [PREVIEW_DIRECT_FINGERPRINT, PREVIEW_POOLED_FINGERPRINT],
  })
  if (recheck.runtime.fingerprint !== proof.runtime.fingerprint) {
    throw new Error("BLOCKED: fingerprint mudou entre preflight e apply")
  }

  const result = await insertLicensedBlivrePassagesOnly(prisma)
  console.info("insert_result", result)

  const [p2, ref2, lic2, links2] = await Promise.all([
    prisma.scripturePassage.count(),
    prisma.scripturePassage.count({ where: { licenseStatus: "reference_only" } }),
    prisma.scripturePassage.count({
      where: { translationCode: BLIVRE_EDITION.translationCode },
    }),
    prisma.scripturePassageTopic.count(),
  ])
  console.info("inventory_after", {
    passages: p2,
    referenceOnly: ref2,
    licensedBlivre: lic2,
    passageLinks: links2,
  })
  if (ref2 !== referenceOnly) {
    throw new Error("BLOCKED: contagem reference_only mudou — preservação violada")
  }
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  })
  .finally(async () => {
    try {
      const { prisma } = await import("../src/lib/db/prisma")
      await prisma.$disconnect()
    } catch {
      /* ignore */
    }
  })
