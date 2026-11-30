/**
 * DATA-03 / SCRIPTURE-01 — insert-only das 10 passagens BLIVRE + 18 vínculos.
 *
 * Uso:
 *   npx tsx scripts/data-03-licensed-scripture.ts
 *   npx tsx scripts/data-03-licensed-scripture.ts --preview --env-file=...
 *   AUTHORIZE_DATA_03=1 npx tsx scripts/data-03-licensed-scripture.ts --preview --env-file=... --apply
 *
 * Dry-run e apply usam a mesma planLicensedBlivreInsert.
 * Apply Preview exige AUTHORIZE_DATA_03=1 + fingerprints canônicos distintos + fonte ZIP íntegra.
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
  const pooled = process.env.DATABASE_URL_POOLED?.trim()
  if (!direct || direct.includes("[SENSITIVE]")) {
    throw new Error(
      `Preview URL direta inválida. Use: vercel env pull ${previewFile} --environment preview`,
    )
  }
  if (!pooled || pooled.includes("[SENSITIVE]")) {
    throw new Error(
      "BLOCKED: DATABASE_URL_POOLED ausente no Preview — sem fallback para a URL direta",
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
  const {
    assertPreviewRoleFingerprints,
    PREVIEW_DIRECT_FINGERPRINT,
    PREVIEW_POOLED_FINGERPRINT,
    PREVIEW_STORE_ID,
    proveEffectivePrismaWriteTarget,
  } = await import("../src/lib/db/write-target")
  const { assertData03Destinations } = await import("../src/modules/scripture/data-03-targets")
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
    assertBlivreSourceReadyForRemoteApply,
    verifyLocalBlivrePackage,
  } = await import("../src/modules/scripture/source-verification")

  if (apply && requirePreview && process.env.AUTHORIZE_DATA_03 !== "1") {
    throw new Error("BLOCKED: defina AUTHORIZE_DATA_03=1 para apply no Preview")
  }

  const mode = requirePreview ? "preview" : "local"
  console.info("mode", apply ? "apply" : "dry-run", { destinationMode: mode })
  console.info("store_expected", PREVIEW_STORE_ID)
  console.info("edition", {
    name: BLIVRE_EDITION.name,
    translationCode: BLIVRE_EDITION.translationCode,
    editionCode: BLIVRE_EDITION.editionCode,
    license: BLIVRE_EDITION.licenseName,
    sha256Expected: EXPECTED_PORBR2018_USFX_SHA256,
    commercialUse: BLIVRE_EDITION.commercialUseAllowedWithAttribution,
  })

  // 1) Fonte — em Preview, antes de qualquer conexão.
  const sourceCheck = requirePreview
    ? assertBlivreSourceReadyForRemoteApply()
    : verifyLocalBlivrePackage()
  console.info("source_package_check", {
    packagePresent: sourceCheck.packagePresent,
    sha256Ok: sourceCheck.sha256Ok,
    creditsOk: sourceCheck.creditsOk,
    textsOk: sourceCheck.textsOk,
    remoteApplyReady: sourceCheck.remoteApplyReady,
    details: sourceCheck.details,
  })
  if (requirePreview && !sourceCheck.remoteApplyReady) {
    throw new Error("BLOCKED: fonte BLIVRE não pronta para operação remota")
  }

  // 2) Destinos efetivos (direct + runtime) — antes de abrir o Prisma.
  const destinations = assertData03Destinations(mode)
  console.info("destinations_pre_prisma", {
    mode: destinations.mode,
    direct: {
      fingerprint: destinations.direct.fingerprint,
      host: destinations.direct.host,
      database: destinations.direct.database,
      local: destinations.direct.local,
      authorizedLocal: destinations.direct.authorizedLocal,
      source: destinations.direct.source,
    },
    runtime: {
      fingerprint: destinations.runtime.fingerprint,
      host: destinations.runtime.host,
      database: destinations.runtime.database,
      local: destinations.runtime.local,
      authorizedLocal: destinations.runtime.authorizedLocal,
      source: destinations.runtime.source,
      pooledHint: destinations.runtime.pooledHint,
    },
  })

  if (apply) {
    const target = assertDatabaseWriteAllowed()
    console.info("guard_target", redactDatabaseTarget(target))
  }

  const { prisma } = await import("../src/lib/db/prisma")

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
    assertPreviewRoleFingerprints({
      directFingerprint: proof.direct.fingerprint,
      runtimeFingerprint: proof.runtime.fingerprint,
    })
  } else if (!proof.authorizedLocal) {
    throw new Error("BLOCKED: prova live não autorizou destino local")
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
    catalogExactComplete: plan.catalogExactComplete,
    missingTopics: plan.missingTopics,
    incompatible: plan.incompatibleExisting,
    extraPassages: plan.extraPassages,
    extraTopicLinks: plan.extraTopicLinks,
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
      catalogExactComplete: plan.catalogExactComplete,
      preservesReferenceOnly: true,
      migrations: 0,
      writes: 0,
    })
    return
  }

  if (plan.catalogExactComplete) {
    console.info("apply_noop_idempotent", {
      passagesCreated: 0,
      passageTopicLinksCreated: 0,
      reason: "igualdade exata 10 passagens + 18 vínculos",
    })
    return
  }

  const recheck = await proveEffectivePrismaWriteTarget(prisma, {
    requirePreview,
    expectedPreviewFingerprints: [PREVIEW_DIRECT_FINGERPRINT, PREVIEW_POOLED_FINGERPRINT],
  })
  if (requirePreview) {
    assertPreviewRoleFingerprints({
      directFingerprint: recheck.direct.fingerprint,
      runtimeFingerprint: recheck.runtime.fingerprint,
    })
  }
  if (recheck.runtime.fingerprint !== proof.runtime.fingerprint) {
    throw new Error("BLOCKED: fingerprint mudou entre preflight e apply")
  }
  if (recheck.direct.fingerprint !== proof.direct.fingerprint) {
    throw new Error("BLOCKED: fingerprint direct mudou entre preflight e apply")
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
    catalogExactComplete: planAfter.catalogExactComplete,
    wouldCreatePassages: planAfter.wouldCreatePassages.length,
    wouldCreateTopicLinks: planAfter.wouldCreateTopicLinks.length,
  })
  if (!planAfter.catalogExactComplete || planAfter.blocked) {
    throw new Error("BLOCKED: dry-run pós-apply sem igualdade exata 10+18")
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
