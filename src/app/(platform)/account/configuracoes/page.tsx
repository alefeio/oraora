import { Suspense } from "react"
import { LogoutButton } from "@/components/auth/logout-button"
import { SiteFooter } from "@/components/layout/site-footer"
import { SiteHeader } from "@/components/layout/site-header"
import { ButtonLink } from "@/components/ui/button"
import { requireUser } from "@/lib/auth/session"
import { PRODUCT_DISPLAY_NAME, PRODUCT_PRINCIPLE } from "@/lib/config/product"

export const metadata = {
  title: `Configurações · ${PRODUCT_DISPLAY_NAME}`,
  robots: { index: false, follow: false },
}

export default function AccountSettingsPage() {
  return (
    <Suspense
      fallback={<main className="layout-shell py-10 text-sm text-text-muted">Carregando…</main>}
    >
      <AccountSettingsContent />
    </Suspense>
  )
}

async function AccountSettingsContent() {
  const session = await requireUser()

  return (
    <>
      <SiteHeader mode="app" />
      <main className="layout-shell flex min-w-0 max-w-2xl flex-col gap-8 py-10 sm:py-12">
        <header className="space-y-3">
          <p className="brand-kicker">
            <span className="brand-kicker-dot" aria-hidden />
            Conta
          </p>
          <h1 className="text-3xl font-bold tracking-tight text-primary sm:text-4xl">
            Configurações da conta
          </h1>
          <hr className="brand-rule" />
          <p className="text-sm leading-6 text-text-secondary sm:text-base">
            Dados cadastrais e sessão. A solidariedade financeira ainda não está disponível.
          </p>
        </header>

        <section className="space-y-4 rounded-[var(--radius-lg)] border border-border bg-surface px-5 py-5">
          <h2 className="text-sm font-semibold text-text-primary">Perfil</h2>
          <dl className="space-y-3 text-sm">
            <div>
              <dt className="text-text-muted">Nome</dt>
              <dd className="mt-0.5 font-medium text-text-primary">{session.user.name}</dd>
            </div>
            <div>
              <dt className="text-text-muted">E-mail</dt>
              <dd className="mt-0.5 font-medium text-text-primary">{session.user.email}</dd>
            </div>
            <div>
              <dt className="text-text-muted">E-mail verificado</dt>
              <dd className="mt-0.5 font-medium text-text-primary">
                {session.user.emailVerified ? "sim" : "não (modo desenvolvimento)"}
              </dd>
            </div>
          </dl>
          <p className="text-sm leading-6 text-text-secondary">
            Sessão autenticada no {PRODUCT_DISPLAY_NAME}.{" "}
            <span className="font-medium text-primary">{PRODUCT_PRINCIPLE}</span>
          </p>
        </section>

        <div className="flex flex-col gap-3 sm:max-w-xs">
          <LogoutButton />
          <ButtonLink href="/account" variant="secondary">
            Voltar à jornada
          </ButtonLink>
        </div>
      </main>
      <SiteFooter />
    </>
  )
}
