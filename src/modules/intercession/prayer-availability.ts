/**
 * Espelha as regras de submitPrayer para a UI — sem ampliar permissões.
 * Somente pedidos `open` aceitam novas orações (`paused`/`closed`/`removed` bloqueados).
 */
export type PrayerSubmissionAvailability =
  | { canSubmit: true; reason: null }
  | {
      canSubmit: false
      reason:
        | "REQUEST_CLOSED"
        | "REQUEST_PAUSED"
        | "REQUEST_NOT_ACCEPTING"
        | "REQUEST_RESTRICTED"
        | "SELF_PRAYER_FORBIDDEN"
      message: string
    }

export function getPrayerSubmissionAvailability(input: {
  requestStatus: string
  contentVisibility: string
  viewerIsAuthor: boolean
}): PrayerSubmissionAvailability {
  if (input.viewerIsAuthor) {
    return {
      canSubmit: false,
      reason: "SELF_PRAYER_FORBIDDEN",
      message:
        "Este pedido foi publicado por você. Aguarde as orações de outras pessoas da comunidade.",
    }
  }
  if (input.requestStatus === "removed") {
    return {
      canSubmit: false,
      reason: "REQUEST_NOT_ACCEPTING",
      message: "Este pedido não recebe novas orações.",
    }
  }
  if (input.requestStatus === "paused") {
    return {
      canSubmit: false,
      reason: "REQUEST_PAUSED",
      message: "Este pedido está pausado e não recebe novas orações no momento.",
    }
  }
  if (input.requestStatus === "closed") {
    return {
      canSubmit: false,
      reason: "REQUEST_CLOSED",
      message: "Este pedido está encerrado e não recebe novas orações.",
    }
  }
  if (input.contentVisibility !== "authenticated") {
    return {
      canSubmit: false,
      reason: "REQUEST_RESTRICTED",
      message: "Você não tem acesso para orar neste pedido.",
    }
  }
  if (input.requestStatus !== "open") {
    return {
      canSubmit: false,
      reason: "REQUEST_NOT_ACCEPTING",
      message: "Este pedido não recebe novas orações.",
    }
  }
  return { canSubmit: true, reason: null }
}
