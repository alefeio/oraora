import {
  AUTHORIZED_LOCAL_DATABASES,
  parseDatabaseTarget,
  resolveDirectDatabaseUrl,
  resolveRuntimeDatabaseUrl,
  type DatabaseConnectionName,
} from "@/lib/db/connection"
import {
  assertPreviewRoleFingerprints,
  fingerprintDatabaseUrl,
  PREVIEW_DIRECT_FINGERPRINT,
  PREVIEW_POOLED_FINGERPRINT,
} from "@/lib/db/write-target"

export type Data03Mode = "local" | "preview"

export type Data03ResolvedTarget = {
  role: "direct" | "runtime"
  source: DatabaseConnectionName | string
  fingerprint: string
  host: string
  database: string
  local: boolean
  authorizedLocal: boolean
  pooledHint: boolean
}

export type Data03DestinationClassification = {
  mode: Data03Mode
  direct: Data03ResolvedTarget
  runtime: Data03ResolvedTarget
  ok: boolean
  blockReasons: string[]
}

type EnvLike = Record<string, string | undefined>

function classifyOne(
  role: "direct" | "runtime",
  resolved: { name: string; url: string; pooled?: boolean },
): Data03ResolvedTarget {
  const fp = fingerprintDatabaseUrl(resolved.url)
  const target = parseDatabaseTarget(resolved.url, resolved.name)
  return {
    role,
    source: resolved.name,
    fingerprint: fp.fingerprint,
    host: fp.host,
    database: fp.database,
    local: target.local,
    authorizedLocal: target.local && AUTHORIZED_LOCAL_DATABASES.has(target.database),
    pooledHint: Boolean(resolved.pooled) || fp.host.includes("pooled"),
  }
}

/**
 * Resolve e classifica direct + runtime ANTES de abrir o Prisma.
 * Isolável em testes com `env` injetado (sem rede).
 */
export function classifyData03Destinations(
  mode: Data03Mode,
  env: EnvLike = process.env,
): Data03DestinationClassification {
  const directResolved = resolveDirectDatabaseUrl(env)
  const runtimeResolved = resolveRuntimeDatabaseUrl(env)
  const direct = classifyOne("direct", directResolved)
  const runtime = classifyOne("runtime", {
    name: runtimeResolved.name,
    url: runtimeResolved.url,
    pooled: runtimeResolved.pooled,
  })

  const blockReasons: string[] = []

  if (mode === "local") {
    if (!direct.local || !runtime.local) {
      blockReasons.push(
        `modo local exige direct e runtime locais (direct.local=${direct.local}, runtime.local=${runtime.local})`,
      )
    }
    if (!direct.authorizedLocal) {
      blockReasons.push(
        `direct local não autorizado (db=${direct.database}, host=${direct.host})`,
      )
    }
    if (!runtime.authorizedLocal) {
      blockReasons.push(
        `runtime local não autorizado (db=${runtime.database}, host=${runtime.host})`,
      )
    }
    // Misturas explícitas
    if (direct.local && !runtime.local) {
      blockReasons.push("combinação inválida: direct local + runtime remoto")
    }
    if (!direct.local && runtime.local) {
      blockReasons.push("combinação inválida: direct remoto + runtime local")
    }
  } else {
    try {
      assertPreviewRoleFingerprints({
        directFingerprint: direct.fingerprint,
        runtimeFingerprint: runtime.fingerprint,
      })
    } catch (error) {
      blockReasons.push(error instanceof Error ? error.message : String(error))
    }
    if (direct.local || runtime.local) {
      blockReasons.push("modo Preview não admite destino local")
    }
    if (direct.fingerprint === runtime.fingerprint) {
      blockReasons.push(
        "Preview exige fingerprints distintos por papel (direct ≠ pooled)",
      )
    }
    if (direct.fingerprint !== PREVIEW_DIRECT_FINGERPRINT) {
      blockReasons.push(`direct FP ≠ ${PREVIEW_DIRECT_FINGERPRINT}`)
    }
    if (runtime.fingerprint !== PREVIEW_POOLED_FINGERPRINT) {
      blockReasons.push(`runtime/pooled FP ≠ ${PREVIEW_POOLED_FINGERPRINT}`)
    }
  }

  // Dedup reasons
  const unique = [...new Set(blockReasons)]

  return {
    mode,
    direct: {
      ...direct,
      // Não vazar URL; apenas metadados.
    },
    runtime,
    ok: unique.length === 0,
    blockReasons: unique,
  }
}

export function assertData03Destinations(
  mode: Data03Mode,
  env: EnvLike = process.env,
): Data03DestinationClassification {
  const classification = classifyData03Destinations(mode, env)
  if (!classification.ok) {
    throw new Error(
      `BLOCKED DATA-03 destinos (${mode}): ${classification.blockReasons.join(" | ")}`,
    )
  }
  return classification
}
