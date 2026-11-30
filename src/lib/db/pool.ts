import { attachDatabasePool } from "@vercel/functions"
import { config as loadEnv } from "dotenv"
import { Pool, type PoolClient, type PoolConfig } from "pg"
import { normalizePostgresSslMode, resolveRuntimeDatabaseUrl } from "./connection"
import {
  HEALTH_PROBE,
  LOCAL_CONNECT_RETRY,
  SERVERLESS_CONNECT_RETRY,
  isTransientPrismaPostgresError,
  monotonicNow,
  withAttemptDeadline,
  withTransientDbRetry,
} from "./transient"

loadEnv({ path: ".env.local", quiet: true })
loadEnv({ path: ".env", quiet: true })

const globalForPool = globalThis as unknown as {
  intercessaoPgPool?: Pool
  intercessaoRawConnect?: () => Promise<PoolClient>
}

function redactDatabaseMessage(message: string) {
  return message.replace(/postgres(?:ql)?:\/\/\S+/gi, "[redacted-url]")
}

function poolSnapshot(pool: Pool) {
  return {
    total: pool.totalCount,
    idle: pool.idleCount,
    waiting: pool.waitingCount,
  }
}

function releaseLateClient(client: PoolClient) {
  try {
    client.release(true)
    console.warn("pool_late_client_released", { reason: "connect_budget_timeout" })
  } catch (error) {
    console.error("pool_late_client_release_failed", {
      name: error instanceof Error ? error.name : "Error",
      message: error instanceof Error ? redactDatabaseMessage(error.message) : "unknown",
    })
  }
}

function installTransientConnectRetry(pool: Pool, onVercel: boolean) {
  const originalConnect = pool.connect.bind(pool) as () => Promise<PoolClient>
  globalForPool.intercessaoRawConnect = originalConnect
  const retryOptions = onVercel ? SERVERLESS_CONNECT_RETRY : LOCAL_CONNECT_RETRY

  async function connectWithRetry(): Promise<PoolClient> {
    return withTransientDbRetry(() => originalConnect(), {
      ...retryOptions,
      probeLabel: "pool.connect",
      onLateResult: (value) => {
        releaseLateClient(value as PoolClient)
      },
    }).catch((error: unknown) => {
      console.error("pool_connect_exhausted", {
        name: error instanceof Error ? error.name : "Error",
        message:
          error instanceof Error ? redactDatabaseMessage(error.message).slice(0, 160) : "unknown",
        pool: poolSnapshot(pool),
      })
      throw error
    })
  }

  pool.connect = ((
    callback?: (
      err: Error | undefined,
      client: PoolClient | undefined,
      done: (release?: boolean | Error) => void,
    ) => void,
  ) => {
    if (typeof callback === "function") {
      void connectWithRetry()
        .then((client) => {
          callback(undefined, client, (release?) => {
            client.release(release)
          })
        })
        .catch((error: Error) => {
          callback(error, undefined, () => undefined)
        })
      return
    }

    return connectWithRetry()
  }) as typeof pool.connect
}

function createPool() {
  const onVercel = Boolean(process.env.VERCEL || process.env.VERCEL_ENV)
  const config: PoolConfig = {
    connectionString: normalizePostgresSslMode(resolveRuntimeDatabaseUrl().url),
    max: onVercel ? 3 : 10,
    idleTimeoutMillis: onVercel ? 1_000 : 30_000,
    connectionTimeoutMillis: onVercel ? 3_000 : 5_000,
    allowExitOnIdle: !onVercel,
  }
  const pool = new Pool(config)

  pool.on("error", (error: Error) => {
    const code = "code" in error && typeof error.code === "string" ? error.code : undefined
    console.error("Idle PostgreSQL connection error", {
      name: error.name,
      code,
      message: redactDatabaseMessage(error.message),
      pool: poolSnapshot(pool),
    })
  })

  installTransientConnectRetry(pool, onVercel)

  if (onVercel) {
    attachDatabasePool(pool)
  }
  return pool
}

export const pool = globalForPool.intercessaoPgPool ?? createPool()

if (process.env.NODE_ENV !== "production") {
  globalForPool.intercessaoPgPool = pool
}

/** Snapshot sanitizado para diagnóstico (sem connection string). */
export function getPoolDiagnostics() {
  return poolSnapshot(pool)
}

export type DatabaseProbeResult =
  | { ok: true }
  | { ok: false; transient: boolean; reason: string }

/**
 * Probe de saúde sem o retry completo do pool.connect.
 * Uma conexão raw + SELECT 1 sob teto curto → 503 controlado, não 504.
 */
export async function probeDatabase(
  timeoutMs: number = HEALTH_PROBE.attemptTimeoutMs,
): Promise<DatabaseProbeResult> {
  const rawConnect = globalForPool.intercessaoRawConnect
  if (!rawConnect) {
    return { ok: false, transient: true, reason: "raw_connect_unavailable" }
  }

  try {
    await withAttemptDeadline(
      async () => {
        const client = await withAttemptDeadline(() => rawConnect(), Math.max(500, timeoutMs - 400), {
          now: monotonicNow,
          onLateResult: (late) => releaseLateClient(late),
        })
        try {
          await client.query("SELECT 1")
        } finally {
          client.release()
        }
      },
      timeoutMs,
      { now: monotonicNow },
    )
    return { ok: true }
  } catch (error) {
    const transient = isTransientPrismaPostgresError(error)
    console.error("database_probe_failed", {
      transient,
      name: error instanceof Error ? error.name : "Error",
      pool: poolSnapshot(pool),
    })
    return {
      ok: false,
      transient,
      reason: error instanceof Error ? error.name : "probe_failed",
    }
  }
}
