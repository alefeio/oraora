/**
 * Erros transitórios conhecidos do proxy Prisma Postgres / pool pg (cold-start / scale-to-zero).
 * Não inclui falhas de autenticação, DNS permanente ou SQL inválido.
 *
 * Inclui a mensagem real observada em Preview (UI-06.1A):
 * `timeout exceeded when trying to connect` (pg connectionTimeoutMillis).
 *
 * UI-06.1B: relógio de duração padrão é `performance.now()` (compatível com
 * cacheComponents / prerender). Timestamps de negócio continuam em `Date`/`new Date()`.
 */

function collectErrorTexts(error: unknown, depth = 0): string[] {
  if (depth > 6 || error == null) return []
  const texts: string[] = []

  if (typeof error === "string") {
    texts.push(error)
    return texts
  }

  if (error instanceof Error) {
    texts.push(error.message)
    texts.push(error.name)
    if ("code" in error && error.code != null) texts.push(String(error.code))
    if ("cause" in error && error.cause) {
      texts.push(...collectErrorTexts(error.cause, depth + 1))
    }
  } else if (typeof error === "object") {
    const record = error as Record<string, unknown>
    if (typeof record.message === "string") texts.push(record.message)
    if (typeof record.code === "string" || typeof record.code === "number") {
      texts.push(String(record.code))
    }
    if (record.cause) texts.push(...collectErrorTexts(record.cause, depth + 1))
    if (record.error) texts.push(...collectErrorTexts(record.error, depth + 1))
  }

  return texts
}

const TRANSIENT_PATTERNS: RegExp[] = [
  /Failed to connect to upstream database/i,
  /Connection terminated unexpectedly/i,
  /timeout expired/i,
  /timeout exceeded when trying to connect/i,
  /Connection terminated due to connection timeout/i,
  /ECONNRESET/i,
  /ETIMEDOUT/i,
  /ECONNREFUSED/i,
  /budget_exhausted/i,
  /P1001/,
  /P1002/,
  /P1017/,
]

export function isTransientPrismaPostgresError(error: unknown): boolean {
  const texts = collectErrorTexts(error)
  if (texts.length === 0) return false
  const haystack = texts.join("\n")
  return TRANSIENT_PATTERNS.some((pattern) => pattern.test(haystack))
}

/**
 * Relógio monotônico para orçamentos/duração.
 * Não usar para timestamps de negócio ou saída renderizada.
 */
export function monotonicNow(): number {
  return performance.now()
}

export type TransientRetryOptions = {
  /** Orçamento total para tentativas (ms). */
  budgetMs?: number
  /** Atraso base entre tentativas (ms); cresce linearmente. */
  delayMs?: number
  /** Máximo de tentativas (inclui a primeira). */
  maxAttempts?: number
  /**
   * Teto por tentativa individual. Nunca excede o tempo restante do orçamento.
   */
  attemptTimeoutMs?: number
  sleep?: (ms: number) => Promise<void>
  /** Relógio injetável (testes). Padrão: performance.now. */
  now?: () => number
  /**
   * Chamado quando a operação original resolve depois do timeout do race.
   * Usado para liberar PoolClient tardio sem vazar conexão.
   */
  onLateResult?: (value: unknown) => void
  /** Rótulo sanitizado para logs (sem PII). */
  probeLabel?: string
}

/**
 * Orçamento de conexão serverless: cabe sob maxDuration da reconciliação (20s)
 * e das rotas de oração (25s). Health usa probe dedicado com teto próprio.
 *
 * Retry de conexão vive só no pool.connect — evitar segundo envelope em getSession
 * (amplificação 3×3 → risco de FUNCTION_INVOCATION_TIMEOUT).
 */
export const SERVERLESS_CONNECT_RETRY: Required<
  Pick<TransientRetryOptions, "budgetMs" | "delayMs" | "maxAttempts" | "attemptTimeoutMs">
> = {
  budgetMs: 8_000,
  delayMs: 400,
  maxAttempts: 3,
  attemptTimeoutMs: 3_500,
}

/** Local / testes: um pouco mais paciente, sem competir com limite de função. */
export const LOCAL_CONNECT_RETRY: Required<
  Pick<TransientRetryOptions, "budgetMs" | "delayMs" | "maxAttempts" | "attemptTimeoutMs">
> = {
  budgetMs: 12_000,
  delayMs: 500,
  maxAttempts: 4,
  attemptTimeoutMs: 4_000,
}

/**
 * Probe de saúde: uma tentativa curta, sem esgotar o orçamento completo do pool.
 * Garante resposta controlada (503) antes de FUNCTION_INVOCATION_TIMEOUT.
 */
export const HEALTH_PROBE: Required<
  Pick<TransientRetryOptions, "budgetMs" | "delayMs" | "maxAttempts" | "attemptTimeoutMs">
> = {
  budgetMs: 2_500,
  delayMs: 0,
  maxAttempts: 1,
  attemptTimeoutMs: 2_500,
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

export class BudgetTimeoutError extends Error {
  constructor(remainingMs: number) {
    super(`budget_exhausted: attempt exceeded remaining ${remainingMs}ms`)
    this.name = "BudgetTimeoutError"
  }
}

/**
 * Executa operação com prazo. Promise.race não cancela a operação original:
 * se ela resolver depois do timeout, `onLateResult` recebe o valor para cleanup
 * (ex.: liberar PoolClient).
 */
export async function withAttemptDeadline<T>(
  operation: () => Promise<T>,
  timeoutMs: number,
  options: {
    now?: () => number
    onLateResult?: (value: T) => void
  } = {},
): Promise<T> {
  if (timeoutMs <= 0) throw new BudgetTimeoutError(timeoutMs)

  const now = options.now ?? monotonicNow
  let winner: "pending" | "operation" | "timeout" = "pending"
  let timer: ReturnType<typeof setTimeout> | undefined
  const started = now()

  const operationPromise = Promise.resolve()
    .then(() => operation())
    .then((value) => {
      if (winner === "timeout") {
        options.onLateResult?.(value)
        throw new BudgetTimeoutError(0)
      }
      winner = "operation"
      return value
    })
    .catch((error: unknown) => {
      if (winner === "timeout") {
        return undefined as never
      }
      throw error
    })

  const timeoutPromise = new Promise<T>((_, reject) => {
    timer = setTimeout(() => {
      if (winner === "pending") {
        winner = "timeout"
        reject(new BudgetTimeoutError(Math.max(0, timeoutMs - (now() - started))))
      }
    }, timeoutMs)
  })

  try {
    return await Promise.race([operationPromise, timeoutPromise])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

function redactDatabaseMessage(message: string) {
  return message.replace(/postgres(?:ql)?:\/\/\S+/gi, "[redacted-url]")
}

/**
 * Repete operações de conexão/consulta quando o upstream Prisma Postgres está frio.
 * Erros permanentes são relançados imediatamente.
 * Não usar em transações de escrita já iniciadas.
 * Não empilhar sobre outro withTransientDbRetry da mesma cadeia (ex.: getSession).
 */
export async function withTransientDbRetry<T>(
  operation: () => Promise<T>,
  options: TransientRetryOptions = {},
): Promise<T> {
  const budgetMs = options.budgetMs ?? LOCAL_CONNECT_RETRY.budgetMs
  const delayMs = options.delayMs ?? LOCAL_CONNECT_RETRY.delayMs
  const maxAttempts = options.maxAttempts ?? LOCAL_CONNECT_RETRY.maxAttempts
  const attemptTimeoutMs = options.attemptTimeoutMs ?? LOCAL_CONNECT_RETRY.attemptTimeoutMs
  const sleep = options.sleep ?? defaultSleep
  const now = options.now ?? monotonicNow
  const deadline = now() + budgetMs
  const probeLabel = options.probeLabel ?? "db_op"

  let attempt = 0
  let lastError: unknown

  while (attempt < maxAttempts) {
    const remainingBefore = deadline - now()
    if (remainingBefore <= 0) break

    attempt += 1
    const attemptCap = Math.min(attemptTimeoutMs, remainingBefore)

    try {
      return await withAttemptDeadline(operation, attemptCap, {
        now,
        onLateResult: options.onLateResult as ((value: T) => void) | undefined,
      })
    } catch (error) {
      lastError = error
      if (!isTransientPrismaPostgresError(error)) throw error

      const remainingAfter = deadline - now()
      if (attempt >= maxAttempts || remainingAfter <= 0) break

      const wait = Math.min(delayMs * attempt, 1_500, remainingAfter)
      if (wait <= 0) break

      const message = error instanceof Error ? redactDatabaseMessage(error.message) : "unknown"
      console.warn("transient_db_retry", {
        probe: probeLabel,
        attempt,
        waitMs: wait,
        remainingBudgetMs: Math.round(remainingAfter),
        attemptCapMs: Math.round(attemptCap),
        errorName: error instanceof Error ? error.name : "Error",
        errorHint: message.slice(0, 120),
      })
      await sleep(wait)
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new BudgetTimeoutError(Math.max(0, deadline - now()))
}
