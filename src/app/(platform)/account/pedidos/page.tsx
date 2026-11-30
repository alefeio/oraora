import { Suspense } from "react"
import Link from "next/link"
import { SiteFooter } from "@/components/layout/site-footer"
import { SiteHeader } from "@/components/layout/site-header"
import { Badge } from "@/components/ui/badge"
import { ButtonLink } from "@/components/ui/button"
import { EmptyState } from "@/components/ui/card"
import { requireUser } from "@/lib/auth/session"
import { PRODUCT_DISPLAY_NAME } from "@/lib/config/product"
import { requestStatusLabel } from "@/lib/ui/request-status"
import { RequestLifecycleActions } from "@/components/prayer/request-lifecycle-actions"
import { DomainError } from "@/modules/intercession/errors"
import { listOwnedPrayerRequests } from "@/modules/prayer-requests"

export const metadata = {
  title: `Meus pedidos · ${PRODUCT_DISPLAY_NAME}`,
  robots: { index: false, follow: false },
}

type PageProps = { searchParams: Promise<{ cursor?: string }> }

export default function OwnedRequestsPage(props: PageProps) {
  return (
    <Suspense
      fallback={<main className="layout-shell py-10 text-sm text-text-muted">Carregando…</main>}
    >
      <OwnedRequestsContent {...props} />
    </Suspense>
  )
}

async function OwnedRequestsContent({ searchParams }: PageProps) {
  const session = await requireUser()
  const params = await searchParams
  let items: Awaited<ReturnType<typeof listOwnedPrayerRequests>>["items"] = []
  let nextCursor: string | null = null
  try {
    const page = await listOwnedPrayerRequests({
      authorId: session.user.id,
      cursor: params.cursor || null,
    })
    items = page.items
    nextCursor = page.nextCursor
  } catch (error) {
    if (!(error instanceof DomainError && error.code === "INVALID_CURSOR")) throw error
    const page = await listOwnedPrayerRequests({
      authorId: session.user.id,
      cursor: null,
    })
    items = page.items
    nextCursor = page.nextCursor
  }

  const current = items.filter((i) => i.isCurrent)
  const past = items.filter((i) => !i.isCurrent)

  return (
    <>
      <SiteHeader mode="app" />
      <main className="layout-shell flex min-w-0 max-w-3xl flex-col gap-8 py-10 sm:py-12">
        <header className="space-y-3">
          <p className="brand-kicker">
            <span className="brand-kicker-dot" aria-hidden />
            Conta
          </p>
          <h1 className="text-3xl font-bold tracking-tight text-primary sm:text-4xl">
            Meus pedidos
          </h1>
          <hr className="brand-rule" />
          <p className="max-w-xl text-sm leading-6 text-text-secondary sm:text-base">
            Acompanhe os pedidos que você publicou. Só você vê esta lista.
          </p>
        </header>

        {items.length === 0 ? (
          <EmptyState
            title="Você ainda não publicou um pedido"
            description="Antes de pedir uma oração, ore por alguém."
            action={<ButtonLink href="/encontrar">Encontrar alguém para orar</ButtonLink>}
          />
        ) : (
          <div className="space-y-8">
            <RequestGroup title="Em andamento" items={current} empty="Nenhum pedido aberto agora." />
            <RequestGroup title="Encerrados" items={past} empty="Nenhum pedido encerrado ainda." />
          </div>
        )}

        {nextCursor ? (
          <div>
            <ButtonLink
              href={`/account/pedidos?cursor=${encodeURIComponent(nextCursor)}`}
              variant="secondary"
            >
              Ver anteriores
            </ButtonLink>
          </div>
        ) : null}

        <div className="flex flex-col gap-3 sm:flex-row">
          <ButtonLink href="/account" variant="secondary">
            Voltar à jornada
          </ButtonLink>
          <ButtonLink href="/account/oracoes-recebidas" variant="ghost">
            Orações recebidas
          </ButtonLink>
        </div>
      </main>
      <SiteFooter />
    </>
  )
}

function RequestGroup({
  title,
  items,
  empty,
}: {
  title: string
  items: Awaited<ReturnType<typeof listOwnedPrayerRequests>>["items"]
  empty: string
}) {
  return (
    <section className="space-y-3">
      <h2 className="text-lg font-semibold text-text-primary">{title}</h2>
      {items.length === 0 ? (
        <p className="text-sm text-text-muted">{empty}</p>
      ) : (
        <ul className="space-y-3">
          {items.map((item) => {
            const badge = requestStatusLabel(item.status)
            const created = new Date(item.createdAt)
            return (
              <li
                key={item.id}
                className="rounded-[var(--radius-lg)] border border-border bg-surface px-5 py-4"
              >
                <Link
                  href={`/encontrar/${item.id}`}
                  className="block transition hover:opacity-90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone={badge.tone}>{badge.text}</Badge>
                    <span className="text-xs text-text-muted">{item.categoryName}</span>
                  </div>
                  <p className="mt-2 text-base font-medium text-text-primary">{item.title}</p>
                  <p className="mt-1 text-sm text-text-secondary">
                    {item.validPrayerCount === 0
                      ? "Ainda sem orações válidas"
                      : `${item.validPrayerCount} ${item.validPrayerCount === 1 ? "oração válida" : "orações válidas"}`}
                  </p>
                  <p className="mt-2 text-xs text-text-muted">
                    Publicado em{" "}
                    {created.toLocaleString("pt-BR", {
                      dateStyle: "short",
                      timeStyle: "short",
                    })}
                  </p>
                </Link>
                {item.isCurrent ? (
                  <div className="mt-4 border-t border-border pt-4">
                    <RequestLifecycleActions
                      requestId={item.id}
                      status={item.status}
                      compact
                    />
                  </div>
                ) : null}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
