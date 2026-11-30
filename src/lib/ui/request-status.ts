export function requestStatusLabel(status: string) {
  switch (status) {
    case "open":
      return { text: "aberto", tone: "success" as const }
    case "paused":
      return { text: "pausado", tone: "warning" as const }
    case "closed":
      return { text: "encerrado", tone: "neutral" as const }
    case "removed":
      return { text: "retirado", tone: "danger" as const }
    default:
      return { text: status, tone: "neutral" as const }
  }
}
