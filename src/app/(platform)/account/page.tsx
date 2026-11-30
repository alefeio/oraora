import { Suspense } from "react"
import Link from "next/link"
import { SiteFooter } from "@/components/layout/site-footer"
import { SiteHeader } from "@/components/layout/site-header"
import { Badge } from "@/components/ui/badge"
import { ButtonLink } from "@/components/ui/button"
import { Card, EmptyState } from "@/components/ui/card"
import { requireUser } from "@/lib/auth/session"
import { PRODUCT_DISPLAY_NAME } from "@/lib/config/product"
import { requestStatusLabel } from "@/lib/ui/request-status"
import { getPrayerJourneySnapshot } from "@/modules/account"

export const metadata = {
  title: `Minha jornada de oração · ${PRODUCT_DISPLAY_NAME}`,
  robots: { index: false, follow: false },
}

export default function AccountPage() {
  return (
    <Suspense
      fallback={
        <main className="layout-shell py-16 text-sm text-text-muted">Carregando jornada…</main>
      }
    >
      <AccountJourneyContent />
    </Suspense>
  )
}

async function AccountJourneyContent() {
  const session = await requireUser()
  const journey = await getPrayerJourneySnapshot(session.user.id)
  const { metrics, currentRequest, nextAction, recentActivity } = journey

  return (
    <>
      <SiteHeader mode="app" />
      <main className="layout-shell flex min-w-0 max-w-4xl flex-col gap-8 py-10 sm:gap-10 sm:py-12">
        <header className="space-y-3">
          <p className="brand-kicker">
            <span className="brand-kicker-dot" aria-hidden />
            Conta
          </p>
          <h1 className="text-3xl font-bold tracking-tight text-primary sm:text-4xl">
            Minha jornada de oração
          </h1>
          <p className="max-w-xl text-sm leading-6 text-text-secondary sm:text-base">
            Cada oração é um gesto de amor que alcança outra vida.
          </p>
          <hr className="brand-rule" />
        </header>

        <section aria-label="Indicadores pessoais" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <MetricCard label="Orações enviadas" value={metrics.prayersSent} />
          <MetricCard label="Orações entregues" value={metrics.prayersDelivered} />
          <MetricCard label="Orações recebidas" value={metrics.prayersReceived} />
          <MetricCard label="Meus pedidos" value={metrics.ownRequests} />
        </section>

        <section
          aria-labelledby="next-action-heading"
          className="rounded-[var(--radius-lg)] border border-border bg-surface-sage-soft px-5 py-5 sm:px-6"
        >
          <h2 id="next-action-heading" className="text-sm font-semibold text-primary">
            Próximo passo
          </h2>
          <p className="mt-2 text-sm leading-6 text-text-secondary">{nextAction.message}</p>
          <div className="mt-4">
            <ButtonLink href={nextAction.href} size="lg">
              {nextAction.label}
            </ButtonLink>
          </div>
        </section>

        <section aria-labelledby="current-request-heading" className="space-y-4">
          <h2 id="current-request-heading" className="text-lg font-semibold text-text-primary">
            Pedido atual
          </h2>
          {currentRequest ? (
            <Card className="space-y-4 p-5 sm:p-6">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={requestStatusLabel(currentRequest.status).tone}>
                  {requestStatusLabel(currentRequest.status).text}
                </Badge>
                <span className="text-xs text-text-muted">{currentRequest.categoryName}</span>
              </div>
              <h3 className="text-base font-semibold text-text-primary">{currentRequest.title}</h3>
              <p className="text-sm text-text-secondary">
                {currentRequest.validPrayerCount === 0
                  ? "Ainda sem orações válidas"
                  : `${currentRequest.validPrayerCount} ${currentRequest.validPrayerCount === 1 ? "oração válida" : "orações válidas"}`}
              </p>
              <div className="flex flex-col gap-3 sm:flex-row">
                <ButtonLink href={`/encontrar/${currentRequest.id}`} variant="secondary">
                  Ver detalhes
                </ButtonLink>
                <ButtonLink href="/account/oracoes-recebidas" variant="ghost">
                  Orações recebidas
                </ButtonLink>
              </div>
              <p className="text-xs leading-5 text-text-muted">
                Encerramento voluntário do pedido estará disponível em breve, com confirmação
                explícita — sem exigir declaração de milagre ou atendimento.
              </p>
            </Card>
          ) : (
            <EmptyState
              title="Nenhum pedido em andamento"
              description={
                nextAction.kind === "publish"
                  ? "Quando estiver pronto, compartilhe o que precisa de oração."
                  : "Antes de pedir uma oração, ore por alguém."
              }
              action={
                <ButtonLink href={nextAction.href} variant="secondary">
                  {nextAction.label}
                </ButtonLink>
              }
            />
          )}
        </section>

        <section aria-labelledby="nav-heading" className="space-y-4">
          <h2 id="nav-heading" className="text-lg font-semibold text-text-primary">
            Navegação
          </h2>
          <nav className="grid gap-3 sm:grid-cols-2" aria-label="Áreas da conta">
            <NavCard href="/account/pedidos" title="Meus pedidos" description="Pedidos que você publicou" />
            <NavCard
              href="/account/oracoes-recebidas"
              title="Orações recebidas"
              description="Quem orou por você"
            />
            <NavCard
              href="/account/oracoes"
              title="Orações enviadas"
              description="Por quem você já orou"
            />
            <NavCard
              href="/account/configuracoes"
              title="Configurações da conta"
              description="Dados cadastrais e sessão"
            />
          </nav>
        </section>

        <section aria-labelledby="activity-heading" className="space-y-4">
          <h2 id="activity-heading" className="text-lg font-semibold text-text-primary">
            Atividades recentes
          </h2>
          {recentActivity.length === 0 ? (
            <EmptyState
              title="Sua jornada começa com um gesto"
              description="Quando você orar ou publicar um pedido, os momentos aparecerão aqui."
              action={
                <ButtonLink href="/encontrar" variant="secondary">
                  Encontrar alguém para orar
                </ButtonLink>
              }
            />
          ) : (
            <ul className="space-y-2">
              {recentActivity.map((item) => {
                const when = new Date(item.at).toLocaleString("pt-BR", {
                  dateStyle: "short",
                  timeStyle: "short",
                })
                const content = (
                  <>
                    <span className="font-medium text-text-primary">{item.label}</span>
                    <span className="text-xs text-text-muted">{when}</span>
                  </>
                )
                return (
                  <li key={item.id}>
                    {item.href ? (
                      <Link
                        href={item.href}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-lg)] border border-border bg-surface px-4 py-3 transition hover:border-primary/40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                      >
                        {content}
                      </Link>
                    ) : (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-lg)] border border-border bg-surface px-4 py-3">
                        {content}
                      </div>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
        </section>
      </main>
      <SiteFooter />
    </>
  )
}

function MetricCard({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-[var(--radius-lg)] border border-border bg-surface px-4 py-4">
      <p className="text-xs font-medium uppercase tracking-wide text-text-muted">{label}</p>
      <p className="mt-2 text-2xl font-bold tabular-nums text-primary">{value}</p>
    </div>
  )
}

function NavCard({
  href,
  title,
  description,
}: {
  href: string
  title: string
  description: string
}) {
  return (
    <Link
      href={href}
      className="block rounded-[var(--radius-lg)] border border-border bg-surface px-5 py-4 transition hover:border-primary/40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
    >
      <p className="text-base font-semibold text-text-primary">{title}</p>
      <p className="mt-1 text-sm text-text-secondary">{description}</p>
    </Link>
  )
}
