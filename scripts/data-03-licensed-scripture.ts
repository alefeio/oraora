/**
 * DATA-03 / SCRIPTURE-01 — insert-only das 10 passagens BLIVRE + 18 vínculos.
 *
 * Uso:
 *   npx tsx scripts/data-03-licensed-scripture.ts
 *   npx tsx scripts/data-03-licensed-scripture.ts --preview --env-file=...
 *   AUTHORIZE_DATA_03=1 npx tsx scripts/data-03-licensed-scripture.ts --preview --env-file=... --apply
 *
 * Dry-run e apply usam a mesma planLicensedBlivreInsert.
 * Apply Preview exige AUTHORIZE_DATA_03=1 + fingerprints canônicos.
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
  const { fingerprintDatabaseUrl } = await import("../src/lib/db/write-target")
  const { resolveDirectDatabaseUrl, resolveRuntimeDatabaseUrl } = await import(
    "../src/lib/db/connection"
  )
  const { prisma } = await import("../src/lib/db/prisma")
  const {
    PREVIEW_DIRECT_FINGERPRINT,
    PREVIEW_POOLED_FINGERPRINT,
    PREVIEW_STORE_ID,
    proveEffectivePrismaWriteTarget,
  } = await import("../src/lib/db/write-target")
  const { BLIVRE_EDITION } = await import("../src/modules/scripture/blivre-edition")
  const {
    expectedLicensedBlivreInsertCounts,
    insertLicensedBlivrePassagesOnly,
    planLicensedBlivreInsert,
  } = await import("../src/modules/scripture/insert-licensed-blivre")
  const { OFFICIAL_SCRIPTURE_EXPECTED } = await import(
    "../src/modules/scripture/expected-counts"
  )
  const {
    EXPECTED_PORBR2018_USFX_SHA256,
    verifyLocalBlivrePackage,
  } = await import("../src/modules/scripture/source-verification")

  if (apply && requirePreview && process.env.AUTHORIZE_DATA_03 !== "1") {
    throw new Error("BLOCKED: defina AUTHORIZE_DATA_03=1 para apply no Preview")
  }

  console.info("mode", apply ? "apply" : "dry-run")
  console.info("store_expected", PREVIEW_STORE_ID)
  console.info("edition", {
    name: BLIVRE_EDITION.name,
    translationCode: BLIVRE_EDITION.translationCode,
    editionCode: BLIVRE_EDITION.editionCode,
    license: BLIVRE_EDITION.licenseName,
    sha256Expected: EXPECTED_PORBR2018_USFX_SHA256,
    commercialUse: BLIVRE_EDITION.commercialUseAllowedWithAttribution,
  })

  const sourceCheck = verifyLocalBlivrePackage()
  console.info("source_package_check", sourceCheck)
  if (sourceCheck.sha256Ok === false || sourceCheck.creditsOk === false || sourceCheck.textsOk === false) {
    throw new Error("BLOCKED: verificação da fonte BLIVRE falhou")
  }

  // Fingerprints de URL (sem exibir URLs/credenciais) — antes da prova live.
  const directResolved = resolveDirectDatabaseUrl()
  const runtimeResolved = resolveRuntimeDatabaseUrl()
  const directFp = fingerprintDatabaseUrl(directResolved.url)
  const runtimeFp = fingerprintDatabaseUrl(runtimeResolved.url)
  console.info("url_fingerprints_pre_connect", {
    direct: directFp.fingerprint,
    runtime: runtimeFp.fingerprint,
    directHost: directFp.host,
    runtimeHost: runtimeFp.host,
    runtimeSource: runtimeResolved.name,
  })
  if (requirePreview) {
    if (directFp.fingerprint !== PREVIEW_DIRECT_FINGERPRINT) {
      throw new Error(
        `BLOCKED: fingerprint direct ${directFp.fingerprint} ≠ ${PREVIEW_DIRECT_FINGERPRINT}`,
      )
    }
    if (
      runtimeFp.fingerprint !== PREVIEW_POOLED_FINGERPRINT &&
      runtimeFp.fingerprint !== PREVIEW_DIRECT_FINGERPRINT
    ) {
      throw new Error(
        `BLOCKED: fingerprint runtime ${runtimeFp.fingerprint} ≠ Preview canônico`,
      )
    }
  }

  if (apply) {
    const target = assertDatabaseWriteAllowed()
    console.info("guard_target", redactDatabaseTarget(target))
  }

  const proof = await proveEffectivePrismaWriteTarget(prisma, {
    requirePreview,
    expectedPreviewFingerprints: [PREVIEW_DIRECT_FINGERPRINT, PREVIEW_POOLED_FINGERPRINT],
  })
  console.info("effective_write_target_live", {
    runtimeFingerprint: proof.runtime.fingerprint,
    directFingerprint: proof.direct.fingerprint,
    liveDatabase: proof.liveDatabase,
    authorizedPreview: proof.authorizedPreview,
    authorizedLocal: proof.authorizedLocal,
    storeId: PREVIEW_STORE_ID,
  })
  if (requirePreview) {
    if (proof.direct.fingerprint !== PREVIEW_DIRECT_FINGERPRINT) {
      throw new Error("BLOCKED: prova live direct ≠ Preview")
    }
    if (
      proof.runtime.fingerprint !== PREVIEW_POOLED_FINGERPRINT &&
      proof.runtime.fingerprint !== PREVIEW_DIRECT_FINGERPRINT
    ) {
      throw new Error("BLOCKED: prova live runtime ≠ Preview")
    }
  }

  const expected = expectedLicensedBlivreInsertCounts()
  console.info("expected_catalog", expected)
  console.info("data02_official_reference_catalog", OFFICIAL_SCRIPTURE_EXPECTED)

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
  })

  const historicalRefs = await prisma.scripturePassage.findMany({
    where: { licenseStatus: "reference_only" },
    select: { id: true, referenceLabel: true, translationCode: true },
    orderBy: { referenceLabel: "asc" },
  })
  console.info("historical_reference_only_ids", {
    count: historicalRefs.length,
    idPrefixes: historicalRefs.map((r) => ({
      label: r.referenceLabel,
      idPrefix: r.id.slice(0, 8),
    })),
  })

  const plan = await planLicensedBlivreInsert(prisma)
  console.info("plan", {
    blocked: plan.blocked,
    blockReasons: plan.blockReasons,
    missingTopics: plan.missingTopics,
    incompatible: plan.incompatibleExisting,
    wouldCreatePassages: plan.wouldCreatePassages.length,
    wouldReusePassages: plan.wouldReusePassages.length,
    wouldCreateTopicLinks: plan.wouldCreateTopicLinks.length,
    wouldReuseTopicLinks: plan.wouldReuseTopicLinks.length,
    createPassageLabels: plan.wouldCreatePassages,
    createLinkPairs: plan.wouldCreateTopicLinks,
  })

  if (plan.blocked) {
    throw new Error(`BLOCKED DATA-03 plan: ${plan.blockReasons.join(" | ")}`)
  }

  if (!apply) {
    console.info("dry-run_ok", {
      wouldCreatePassages: plan.wouldCreatePassages.length,
      wouldCreateTopicLinks: plan.wouldCreateTopicLinks.length,
      preservesReferenceOnly: true,
      migrations: 0,
      writes: 0,
    })
    return
  }

  // Idempotente: carga já completa e idêntica.
  if (
    plan.wouldCreatePassages.length === 0 &&
    plan.wouldCreateTopicLinks.length === 0
  ) {
    console.info("apply_noop_idempotent", {
      passagesCreated: 0,
      passageTopicLinksCreated: 0,
      reason: "carga BLIVRE completa e idêntica",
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
  if (requirePreview && recheck.direct.fingerprint !== PREVIEW_DIRECT_FINGERPRINT) {
    throw new Error("BLOCKED: direct fingerprint divergiu no recheck")
  }

  console.info("apply_plan_revalidated", {
    createPassages: plan.wouldCreatePassages.length,
    createLinks: plan.wouldCreateTopicLinks.length,
  })

  const result = await insertLicensedBlivrePassagesOnly(prisma)
  console.info("insert_result", {
    passagesCreated: result.passagesCreated,
    passageTopicLinksCreated: result.passageTopicLinksCreated,
    skippedPassages: result.skippedExisting.passages,
    skippedLinks: result.skippedExisting.passageTopicLinks,
  })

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

  const planAfter = await planLicensedBlivreInsert(prisma)
  console.info("dry_run_after_apply", {
    blocked: planAfter.blocked,
    wouldCreatePassages: planAfter.wouldCreatePassages.length,
    wouldCreateTopicLinks: planAfter.wouldCreateTopicLinks.length,
  })
  if (
    planAfter.blocked ||
    planAfter.wouldCreatePassages.length !== 0 ||
    planAfter.wouldCreateTopicLinks.length !== 0
  ) {
    throw new Error("BLOCKED: dry-run pós-apply ainda reporta faltantes ou bloqueio")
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
