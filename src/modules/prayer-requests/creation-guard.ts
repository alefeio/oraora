import { getRequestEligibilitySnapshot } from "@/modules/reciprocity"
import { DomainError, EligibilityRequiredError } from "@/modules/intercession/errors"
import { hasActiveOwnedPrayerRequest } from "./owned-requests"

export { EligibilityRequiredError as PrayerRequestCreationBlockedError }

export type CreatePrayerRequestIntent = {
  actorUserId: string
  eligibilityId?: string | null
}

/**
 * Pré-checagem de reciprocidade e invariante de no máximo um pedido aberto.
 * A criação real reforça as mesmas regras na transação.
 */
export async function assertCanCreatePrayerRequest(intent: CreatePrayerRequestIntent) {
  if (await hasActiveOwnedPrayerRequest(intent.actorUserId)) {
    throw new DomainError(
      "Você já tem um pedido em andamento. Acompanhe-o antes de publicar outro.",
      "OPEN_REQUEST_EXISTS",
      409,
    )
  }
  const snapshot = await getRequestEligibilitySnapshot(intent.actorUserId)
  if (!snapshot.canPublish || !snapshot.openEligibilityId) {
    throw new EligibilityRequiredError(snapshot.message)
  }
  return snapshot
}
