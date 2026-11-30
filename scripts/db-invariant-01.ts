/**
 * DB-INVARIANT-01 — preflight, auditoria RO, apply (CONCURRENTLY) e pós-auditoria.
 *
 * Uso:
 *   npx tsx scripts/db-invariant-01.ts --preview --env-file=.env.preview.invariant.tmp
 *   npx tsx scripts/db-invariant-01.ts --preview --env-file=... --apply
 *   npx tsx scripts/db-invariant-01.ts --local   # banco local isolado (intercessao_test)
 *
 * Apply no Preview exige AUTHORIZE_DB_INVARIANT_01=1 e comprovação de fingerprints.
 * Nunca Production. Sem IF NOT EXISTS. Sem migrate deploy genérico.
 */
import { config as loadEnv } from "dotenv"
import { execFileSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"

const preview = process.argv.includes("--preview")
const local = process.argv.includes("--local")
const apply = process.argv.includes("--apply")
const resolveOnly = process.argv.includes("--resolve-applied")
const envFileArg = process.argv.find((a) => a.startsWith("--env-file="))?.slice("--env-file=".length)

const MIGRATION_NAME = "20261130120000_db_invariant_01_one_active_request"
const INDEX_NAME = "prayer_request_one_active_per_author"
const MIGRATION_SQL = path.join(
  process.cwd(),
  "prisma",
  "migrations",
  MIGRATION_NAME,
  "migration.sql",
)

if (preview) {
  const previewFile = envFileArg || ".env.preview.invariant.tmp"
  loadEnv({ path: previewFile, quiet: true, override: true })
  const direct =
    process.env.DATABASE_URL_UNPOOLED?.trim() ||
    process.env.PRISMA_DATABASE_URL?.trim() ||
    process.env.POSTGRES_URL?.trim() ||
    process.env.DATABASE_URL?.trim()
  const pooled = process.env.DATABASE_URL_POOLED?.trim() || direct
  if (!direct || !pooled || direct.includes("[SENSITIVE]") || pooled.includes("[SENSITIVE]")) {
    throw new Error(`Preview URLs inválidas. Use: vercel env pull ${previewFile} --environment preview`)
  }
  process.env.DIRECT_URL = direct
  process.env.DATABASE_URL = direct
  process.env.RUNTIME_DATABASE_URL = pooled
  process.env.ALLOW_REMOTE_DB_WRITE = apply ? "true" : "false"
  delete process.env.VERCEL_ENV
  console.info("preview_env_file", previewFile)
} else if (local) {
  loadEnv({ path: ".env.local", quiet: true })
  loadEnv({ path: ".env", quiet: true })
  // Garantir destino de teste isolado se configurado.
  if (!process.env.DATABASE_URL?.includes("55433") && !process.env.DATABASE_URL?.includes("intercessao_test")) {
    console.warn("local_warning", "DATABASE_URL não parece intercessao_test:55433 — confirme destino.")
  }
} else {
  throw new Error("Informe --preview ou --local")
}

async function main() {
  const { prisma } = await import("../src/lib/db/prisma")
  const { Pool } = await import("pg")
  const {
    PREVIEW_DIRECT_FINGERPRINT,
    PREVIEW_POOLED_FINGERPRINT,
    PREVIEW_STORE_ID,
    fingerprintDatabaseUrl,
    proveEffectivePrismaWriteTarget,
  } = await import("../src/lib/db/write-target")
  const { normalizePostgresSslMode, resolveDirectDatabaseUrl } =
    await import("../src/lib/db/connection")

  console.info("mode", {
    preview,
    local,
    apply,
    resolveOnly,
    storeExpected: PREVIEW_STORE_ID,
    migration: MIGRATION_NAME,
    index: INDEX_NAME,
  })

  const proof = await proveEffectivePrismaWriteTarget(prisma, {
    requirePreview: preview,
    expectedPreviewFingerprints: [PREVIEW_DIRECT_FINGERPRINT, PREVIEW_POOLED_FINGERPRINT],
  })
  console.info("effective_runtime_target", {
    runtimeFingerprint: proof.runtime.fingerprint,
    directFingerprint: proof.direct.fingerprint,
    liveDatabase: proof.liveDatabase,
    runtimeHost: proof.runtime.host,
    directHost: proof.direct.host,
    authorizedPreview: proof.authorizedPreview,
    authorizedLocal: proof.authorizedLocal,
    sslRuntime: proof.runtime.sslMode,
    sslDirect: proof.direct.sslMode,
  })

  if (preview) {
    if (proof.runtime.fingerprint !== PREVIEW_POOLED_FINGERPRINT &&
        proof.runtime.fingerprint !== PREVIEW_DIRECT_FINGERPRINT) {
      throw new Error("BLOCKED: fingerprint runtime ≠ Preview canônico")
    }
    if (proof.direct.fingerprint !== PREVIEW_DIRECT_FINGERPRINT) {
      throw new Error(
        `BLOCKED: fingerprint direct ${proof.direct.fingerprint} ≠ ${PREVIEW_DIRECT_FINGERPRINT}`,
      )
    }
    if (proof.liveDatabase !== "postgres") {
      throw new Error(`BLOCKED: live database inesperado: ${proof.liveDatabase}`)
    }
  }

  // Destino de migration = URL direta (não pooled).
  const migrationUrl = normalizePostgresSslMode(resolveDirectDatabaseUrl().url)
  const migrationFp = fingerprintDatabaseUrl(migrationUrl)
  console.info("effective_migration_target", {
    fingerprint: migrationFp.fingerprint,
    host: migrationFp.host,
    database: migrationFp.database,
    sslMode: migrationFp.sslMode,
    source: resolveDirectDatabaseUrl().name,
  })
  if (preview && migrationFp.fingerprint !== PREVIEW_DIRECT_FINGERPRINT) {
    throw new Error("BLOCKED: destino de migration ≠ Preview direct")
  }
  if (preview && migrationFp.host.includes("pooled")) {
    throw new Error("BLOCKED: migration não pode usar host pooled")
  }

  const applied = await prisma.$queryRaw<Array<{ migration_name: string; finished_at: Date | null }>>`
    SELECT migration_name, finished_at
    FROM _prisma_migrations
    ORDER BY finished_at ASC NULLS LAST, migration_name ASC
  `
  console.info(
    "existing_migrations",
    applied.map((m) => ({ name: m.migration_name, finished: Boolean(m.finished_at) })),
  )
  const expectedPrior = [
    "20261109180000_sprint_f_foundation",
    "20261109190000_sprint_1_prayer_discovery",
    "20261109200000_sprint_2_intercession_reciprocity",
    "20261110020000_sprint_2_1_hardening",
  ]
  for (const name of expectedPrior) {
    if (!applied.some((m) => m.migration_name === name && m.finished_at)) {
      throw new Error(`BLOCKED: migration anterior ausente ou incompleta: ${name}`)
    }
  }
  const pendingUnauthorized = applied.filter(
    (m) =>
      !expectedPrior.includes(m.migration_name) &&
      m.migration_name !== MIGRATION_NAME,
  )
  if (pendingUnauthorized.length > 0) {
    throw new Error(
      `BLOCKED: migrations inesperadas no histórico: ${pendingUnauthorized.map((m) => m.migration_name).join(",")}`,
    )
  }
  const alreadyApplied = applied.some((m) => m.migration_name === MIGRATION_NAME && m.finished_at)
  console.info("db_invariant_migration_applied", alreadyApplied)

  const duplicates = await prisma.$queryRaw<Array<{ authorId: string; active_count: bigint }>>`
    SELECT "authorId", COUNT(*)::bigint AS active_count
    FROM "prayer_request"
    WHERE status IN ('open', 'paused')
      AND "isSyntheticFixture" = false
    GROUP BY "authorId"
    HAVING COUNT(*) > 1
  `
  console.info("duplicate_active_authors", duplicates.length)
  if (duplicates.length > 0) {
    console.error(
      "duplicates_sample",
      duplicates.slice(0, 5).map((d) => ({
        authorPrefix: d.authorId.slice(0, 8),
        active_count: Number(d.active_count),
      })),
    )
    throw new Error("BLOCKED: há autores com mais de um pedido ativo — não aplicar índice")
  }

  const statusCounts = await prisma.$queryRaw<Array<{ status: string; n: bigint }>>`
    SELECT status, COUNT(*)::bigint AS n
    FROM "prayer_request"
    GROUP BY status
    ORDER BY status
  `
  console.info(
    "prayer_request_status_counts",
    Object.fromEntries(statusCounts.map((r) => [r.status, Number(r.n)])),
  )

  const inventory = await prisma.$queryRaw<
    Array<{
      users: bigint
      requests: bigint
      prayers: bigint
      validations: bigint
      eligibilities: bigint
      scriptures: bigint
      audits: bigint
    }>
  >`
    SELECT
      (SELECT COUNT(*)::bigint FROM "user") AS users,
      (SELECT COUNT(*)::bigint FROM "prayer_request") AS requests,
      (SELECT COUNT(*)::bigint FROM "prayer") AS prayers,
      (SELECT COUNT(*)::bigint FROM "prayer_validation") AS validations,
      (SELECT COUNT(*)::bigint FROM "request_eligibility") AS eligibilities,
      (SELECT COUNT(*)::bigint FROM "scripture_passage") AS scriptures,
      (SELECT COUNT(*)::bigint FROM "audit_event") AS audits
  `
  console.info("inventory_counts", {
    users: Number(inventory[0]?.users ?? 0),
    requests: Number(inventory[0]?.requests ?? 0),
    prayers: Number(inventory[0]?.prayers ?? 0),
    validations: Number(inventory[0]?.validations ?? 0),
    eligibilities: Number(inventory[0]?.eligibilities ?? 0),
    scriptures: Number(inventory[0]?.scriptures ?? 0),
    audits: Number(inventory[0]?.audits ?? 0),
  })

  const indexRows = await prisma.$queryRaw<
    Array<{
      indexname: string
      indexdef: string
      indisunique: boolean
      indisvalid: boolean
      indisready: boolean
    }>
  >`
    SELECT
      c.relname AS indexname,
      pg_get_indexdef(i.indexrelid) AS indexdef,
      i.indisunique,
      i.indisvalid,
      i.indisready
    FROM pg_index i
    JOIN pg_class c ON c.oid = i.indexrelid
    JOIN pg_class t ON t.oid = i.indrelid
    WHERE t.relname = 'prayer_request'
      AND c.relname = ${INDEX_NAME}
  `
  console.info(
    "existing_index",
    indexRows.map((r) => ({
      name: r.indexname,
      unique: r.indisunique,
      valid: r.indisvalid,
      ready: r.indisready,
      def: r.indexdef,
    })),
  )

  if (indexRows.length > 1) {
    throw new Error("BLOCKED: múltiplas entradas para o mesmo nome de índice")
  }
  if (indexRows.length === 1) {
    const idx = indexRows[0]!
    if (!idx.indisunique || !idx.indisvalid || !idx.indisready) {
      throw new Error("BLOCKED: índice existente inválido/não pronto — não auto-corrigir")
    }
    const def = idx.indexdef.toLowerCase()
    if (!def.includes("unique") || !def.includes("authorid")) {
      throw new Error("BLOCKED: definição de índice divergente")
    }
    if (!def.includes("open") || !def.includes("paused") || !def.includes("issyntheticfixture")) {
      throw new Error("BLOCKED: predicado do índice divergente")
    }
  }

  if (!apply && !resolveOnly) {
    console.info("preflight_ok", "RO completo — passe --apply para DDL (autorizado)")
    return
  }

  if (resolveOnly) {
    if (!alreadyApplied) {
      markMigrationApplied(migrationUrl)
    }
    console.info("resolve_done")
    return
  }

  if (preview && process.env.AUTHORIZE_DB_INVARIANT_01 !== "1") {
    throw new Error("BLOCKED: defina AUTHORIZE_DB_INVARIANT_01=1 para apply no Preview")
  }

  const recheck = await proveEffectivePrismaWriteTarget(prisma, {
    requirePreview: preview,
    expectedPreviewFingerprints: [PREVIEW_DIRECT_FINGERPRINT, PREVIEW_POOLED_FINGERPRINT],
  })
  if (recheck.runtime.fingerprint !== proof.runtime.fingerprint) {
    throw new Error("BLOCKED: fingerprint mudou entre preflight e apply")
  }
  if (preview && recheck.direct.fingerprint !== PREVIEW_DIRECT_FINGERPRINT) {
    throw new Error("BLOCKED: direct fingerprint divergiu no recheck")
  }

  if (indexRows.length === 1 && alreadyApplied) {
    console.info("apply_noop", "índice e migration já presentes")
    return
  }

  if (indexRows.length === 1 && !alreadyApplied) {
    console.info("index_present_marking_migration")
    markMigrationApplied(migrationUrl)
    return
  }

  if (!fs.existsSync(MIGRATION_SQL)) {
    throw new Error(`migration.sql ausente: ${MIGRATION_SQL}`)
  }
  const sql = fs.readFileSync(MIGRATION_SQL, "utf8")
  const sqlCode = sql
    .split(/\r?\n/)
    .filter((line) => !/^\s*--/.test(line))
    .join("\n")
  if (/if\s+not\s+exists/i.test(sqlCode)) {
    throw new Error("BLOCKED: migration contém IF NOT EXISTS — proibido neste gate")
  }
  if (!/create\s+unique\s+index\s+concurrently/i.test(sqlCode)) {
    throw new Error("BLOCKED: migration sem CREATE UNIQUE INDEX CONCURRENTLY")
  }

  console.info("applying_ddl_via_db_execute", { file: MIGRATION_SQL })
  // CONCURRENTLY fora de transação: prisma db execute não envelopa em BEGIN.
  execFileSync(
    process.platform === "win32" ? "npx.cmd" : "npx",
    ["prisma", "db", "execute", "--file", MIGRATION_SQL],
    {
      encoding: "utf8",
      stdio: "inherit",
      shell: process.platform === "win32",
      env: {
        ...process.env,
        DATABASE_URL: migrationUrl,
        DIRECT_URL: migrationUrl,
      },
    },
  )

  // Pós-auditoria imediata via conexão direta (mesmo destino da migration).
  const pool = new Pool({ connectionString: migrationUrl, max: 1, connectionTimeoutMillis: 8_000 })
  try {
    const after = await pool.query<{
      indexname: string
      indexdef: string
      indisunique: boolean
      indisvalid: boolean
      indisready: boolean
    }>(
      `SELECT c.relname AS indexname,
              pg_get_indexdef(i.indexrelid) AS indexdef,
              i.indisunique,
              i.indisvalid,
              i.indisready
       FROM pg_index i
       JOIN pg_class c ON c.oid = i.indexrelid
       JOIN pg_class t ON t.oid = i.indrelid
       WHERE t.relname = 'prayer_request' AND c.relname = $1`,
      [INDEX_NAME],
    )
    console.info("post_index", after.rows)
    if (after.rows.length !== 1) {
      throw new Error("BLOCKED: índice não encontrado após DDL")
    }
    const idx = after.rows[0]!
    if (!idx.indisunique || !idx.indisvalid || !idx.indisready) {
      throw new Error("BLOCKED: índice inválido/não pronto após DDL — interromper")
    }
    const dupAfter = await pool.query(
      `SELECT "authorId", COUNT(*) AS active_count
       FROM "prayer_request"
       WHERE status IN ('open', 'paused') AND "isSyntheticFixture" = false
       GROUP BY "authorId" HAVING COUNT(*) > 1`,
    )
    if (dupAfter.rowCount && dupAfter.rowCount > 0) {
      throw new Error("BLOCKED: duplicidades após índice — inconsistência")
    }
  } finally {
    await pool.end()
  }

  markMigrationApplied(migrationUrl)
  console.info("apply_complete", { migration: MIGRATION_NAME, index: INDEX_NAME })
}

function markMigrationApplied(migrationUrl: string) {
  console.info("migrate_resolve_applied", MIGRATION_NAME)
  execFileSync(
    process.platform === "win32" ? "npx.cmd" : "npx",
    ["prisma", "migrate", "resolve", "--applied", MIGRATION_NAME],
    {
      encoding: "utf8",
      stdio: "inherit",
      shell: process.platform === "win32",
      env: {
        ...process.env,
        DATABASE_URL: migrationUrl,
        DIRECT_URL: migrationUrl,
      },
    },
  )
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
