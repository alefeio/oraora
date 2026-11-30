import { isAdminRole } from "@/lib/auth/policy"

export type PrayerReadActor = {
  id: string
  role: string
  banned?: boolean | null
}

export type PrayerReadSubject = {
  intercessorId: string
  beneficiaryId: string
  /** submitted | withdrawn — omitido trata como submitted (compat). */
  status?: string
  validation?: { outcome: string } | null
}

/**
 * Acesso direto ao detalhe da oração.
 * Beneficiário não vê oração retirada nem pendente/rejeitada.
 * Intercessor e admin autorizados mantêm histórico legítimo.
 */
export function getPrayerReadAccess(actor: PrayerReadActor, prayer: PrayerReadSubject) {
  if (actor.banned) return "forbidden" as const
  const isOwner = prayer.intercessorId === actor.id
  const isBeneficiary = prayer.beneficiaryId === actor.id
  const isAdmin = isAdminRole(actor.role)
  if (!isOwner && !isBeneficiary && !isAdmin) return "forbidden" as const

  if (isBeneficiary && !isOwner && !isAdmin) {
    if (prayer.status === "withdrawn") return "hidden" as const
    if (prayer.validation?.outcome !== "accepted") return "hidden" as const
  }

  return "allowed" as const
}
