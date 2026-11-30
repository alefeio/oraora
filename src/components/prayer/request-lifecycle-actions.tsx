"use client"

import { useRouter } from "next/navigation"
import { useState, useTransition } from "react"
import { Button } from "@/components/ui/button"

type Props = {
  requestId: string
  status: string
  compact?: boolean
}

type Feedback = { tone: "ok" | "error"; message: string } | null

const CLOSE_MESSAGE =
  "Ao encerrar, este pedido deixará de receber novas orações. Você continuará tendo acesso ao seu histórico e às orações recebidas."

export function RequestLifecycleActions({ requestId, status, compact = false }: Props) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const [busyAction, setBusyAction] = useState<string | null>(null)
  const [confirmClose, setConfirmClose] = useState(false)
  const [feedback, setFeedback] = useState<Feedback>(null)

  if (status === "closed" || status === "removed") {
    return (
      <p className="text-xs leading-5 text-text-muted">
        {status === "closed"
          ? "Pedido encerrado. O histórico e as orações recebidas permanecem disponíveis."
          : "Este pedido foi retirado e não pode ser alterado."}
      </p>
    )
  }

  async function run(action: "pause" | "resume" | "close") {
    if (busyAction || pending) return
    setFeedback(null)
    setBusyAction(action)
    try {
      const res = await fetch(`/api/v1/prayer-requests/${requestId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action,
          ...(action === "close" ? { confirmClose: true } : {}),
        }),
      })
      const body = (await res.json().catch(() => null)) as
        | { error?: string; prayerRequest?: { status?: string }; reused?: boolean }
        | null
      if (!res.ok) {
        setFeedback({
          tone: "error",
          message: body?.error || "Não foi possível atualizar o pedido. Tente novamente.",
        })
        return
      }
      setConfirmClose(false)
      setFeedback({
        tone: "ok",
        message:
          action === "pause"
            ? "Recebimento de orações pausado."
            : action === "resume"
              ? "Recebimento de orações retomado."
              : "Pedido encerrado. Seu histórico permanece disponível.",
      })
      startTransition(() => {
        router.refresh()
      })
    } catch {
      setFeedback({
        tone: "error",
        message: "Falha de rede ao atualizar o pedido. Tente novamente.",
      })
    } finally {
      setBusyAction(null)
    }
  }

  const disabled = Boolean(busyAction) || pending

  return (
    <div className={compact ? "space-y-3" : "space-y-4"}>
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        {status === "open" ? (
          <Button
            type="button"
            variant="secondary"
            size={compact ? "sm" : "md"}
            disabled={disabled}
            onClick={() => void run("pause")}
          >
            {busyAction === "pause" ? "Pausando…" : "Pausar recebimento"}
          </Button>
        ) : null}
        {status === "paused" ? (
          <Button
            type="button"
            variant="secondary"
            size={compact ? "sm" : "md"}
            disabled={disabled}
            onClick={() => void run("resume")}
          >
            {busyAction === "resume" ? "Retomando…" : "Retomar recebimento"}
          </Button>
        ) : null}
        {!confirmClose ? (
          <Button
            type="button"
            variant="ghost"
            size={compact ? "sm" : "md"}
            disabled={disabled}
            onClick={() => {
              setFeedback(null)
              setConfirmClose(true)
            }}
          >
            Encerrar pedido
          </Button>
        ) : null}
      </div>

      {confirmClose ? (
        <div
          role="group"
          aria-labelledby={`close-confirm-${requestId}`}
          className="space-y-3 rounded-[var(--radius-lg)] border border-border bg-surface-muted px-4 py-4"
        >
          <p id={`close-confirm-${requestId}`} className="text-sm leading-6 text-text-secondary">
            {CLOSE_MESSAGE}
          </p>
          <p className="text-xs leading-5 text-text-muted">
            Não é necessário que a oração tenha sido atendida para encerrar.
          </p>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button
              type="button"
              variant="danger"
              size={compact ? "sm" : "md"}
              disabled={disabled}
              onClick={() => void run("close")}
            >
              {busyAction === "close" ? "Encerrando…" : "Confirmar encerramento"}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size={compact ? "sm" : "md"}
              disabled={disabled}
              onClick={() => setConfirmClose(false)}
            >
              Cancelar
            </Button>
          </div>
        </div>
      ) : null}

      {feedback ? (
        <p
          role="status"
          aria-live="polite"
          className={
            feedback.tone === "ok"
              ? "text-sm leading-6 text-success"
              : "text-sm leading-6 text-danger"
          }
        >
          {feedback.message}
        </p>
      ) : null}
    </div>
  )
}
