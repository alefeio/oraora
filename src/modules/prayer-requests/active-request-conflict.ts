/**
 * Detecta violação do índice parcial DB-INVARIANT-01
 * `prayer_request_one_active_per_author` (open|paused por authorId).
 * Não converte outros P2002 indiscriminadamente.
 */
export function isActiveOwnedRequestUniqueViolation(error: unknown): boolean {
  if (!error || typeof error !== "object") return false

  const message = error instanceof Error ? error.message : String(error)
  if (/prayer_request_one_active_per_author/i.test(message)) return true

  const code = "code" in error ? String((error as { code?: string }).code) : ""
  // PostgreSQL unique_violation
  if (code === "23505" && /prayer_request_one_active_per_author/i.test(message)) {
    return true
  }

  if (code !== "P2002") return false

  const meta = (error as { meta?: { modelName?: string; target?: unknown } }).meta
  if (meta?.modelName && meta.modelName !== "PrayerRequest") return false

  // Preferência: nome do índice na mensagem do driver/Prisma.
  if (/prayer_request_one_active_per_author/i.test(message)) return true

  const target = meta?.target
  const targets = Array.isArray(target)
    ? target.map(String)
    : target != null
      ? [String(target)]
      : []

  // Único candidato de unique em authorId neste modelo é o índice parcial ativo.
  // Exige exatamente authorId (não confundir com fixtureKey u outros).
  return targets.length === 1 && targets[0] === "authorId"
}
