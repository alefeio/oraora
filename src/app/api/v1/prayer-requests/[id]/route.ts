import { z } from "zod"
import { failure, ok } from "@/lib/api/http"
import { requireUserApi } from "@/lib/auth/session"
import { apiFailureIfTransient } from "@/lib/db/guard"
import { DomainError } from "@/modules/intercession"
import {
  getReadablePrayerRequestById,
  transitionOwnedPrayerRequest,
} from "@/modules/prayer-requests"

type RouteContext = {
  params: Promise<{ id: string }>
}

const patchSchema = z.object({
  action: z.enum(["pause", "resume", "close"]),
  confirmClose: z.boolean().optional(),
})

export async function GET(_request: Request, context: RouteContext) {
  const { session, error } = await requireUserApi()
  if (error) return error

  const { id } = await context.params
  if (!id?.trim()) return failure(400, "Identificador inválido.")

  try {
    const prayerRequest = await getReadablePrayerRequestById(id, {
      viewerUserId: session!.user.id,
    })
    if (!prayerRequest) return failure(404, "Pedido não encontrado.")
    return ok({ prayerRequest })
  } catch (err) {
    const transient = apiFailureIfTransient(err)
    if (transient) return transient
    return failure(500, "Não foi possível carregar o pedido.")
  }
}

export async function PATCH(request: Request, context: RouteContext) {
  const { session, error } = await requireUserApi()
  if (error) return error

  const { id } = await context.params
  if (!id?.trim()) return failure(400, "Identificador inválido.")

  let json: unknown
  try {
    json = await request.json()
  } catch {
    return failure(400, "JSON inválido.")
  }

  const parsed = patchSchema.safeParse(json)
  if (!parsed.success) {
    return failure(400, "Dados inválidos.", parsed.error.flatten())
  }

  try {
    const result = await transitionOwnedPrayerRequest({
      requestId: id,
      actorUserId: session!.user.id,
      action: parsed.data.action,
      confirmClose: parsed.data.confirmClose,
    })
    return ok(result)
  } catch (err) {
    if (err instanceof DomainError) {
      return failure(err.status, err.message, { code: err.code })
    }
    const transient = apiFailureIfTransient(err)
    if (transient) return transient
    return failure(500, "Não foi possível atualizar o pedido.")
  }
}
