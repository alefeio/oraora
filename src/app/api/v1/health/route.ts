import { ok, failure } from "@/lib/api/http"
import { PRODUCT_DISPLAY_NAME, PRODUCT_NAME_IS_PROVISIONAL } from "@/lib/config/product"
import { probeDatabase } from "@/lib/db/pool"
import { HEALTH_PROBE } from "@/lib/db/transient"

/**
 * Teto da função > probe (2.5s) + margem de serialização.
 * Não usa o orçamento completo de pool.connect (8s × retries) — evita 504.
 */
export const maxDuration = 10

export async function GET() {
  // Timestamp de negócio da resposta HTTP (rota dinâmica API — não entra no prerender RSC).
  const timestamp = new Date().toISOString()

  const probe = await probeDatabase(HEALTH_PROBE.attemptTimeoutMs)

  const payload = {
    status: probe.ok ? ("ok" as const) : ("degraded" as const),
    api: "v1" as const,
    productDisplayName: PRODUCT_DISPLAY_NAME,
    productNameIsProvisional: PRODUCT_NAME_IS_PROVISIONAL,
    database: probe.ok ? ("ok" as const) : ("error" as const),
    databaseTransient: probe.ok ? false : probe.transient,
    timestamp,
  }

  if (!probe.ok) {
    return failure(503, "database_unavailable", payload)
  }
  return ok(payload)
}
