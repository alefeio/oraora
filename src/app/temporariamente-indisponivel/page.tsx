import { Suspense } from "react"
import Link from "next/link"
import { SiteFooter } from "@/components/layout/site-footer"
import { SiteHeader } from "@/components/layout/site-header"
import { ButtonLink } from "@/components/ui/button"
import { PRODUCT_DISPLAY_NAME } from "@/lib/config/product"

export const metadata = {
  title: `Temporariamente indisponível · ${PRODUCT_DISPLAY_NAME}`,
  robots: { index: false, follow: false },
}

type PageProps = {
  searchParams: Promise<{ next?: string }>
}

/**
 * Indisponibilidade transitória do armazenamento de sessão/dados.
 * Não implica logout — o cookie permanece; basta tentar de novo.
 */
export default function TemporaryUnavailablePage(props: PageProps) {
  return (
    <Suspense
      fallback={
        <main className="layout-shell py-12 text-sm text-text-muted">Preparando…</main>
      }
    >
      <TemporaryUnavailableContent {...props} />
    </Suspense>
  )
}

async function TemporaryUnavailableContent({ searchParams }: PageProps) {
  const params = await searchParams
  const nextRaw = params.next?.trim()
  const next =
    nextRaw && nextRaw.startsWith("/") && !nextRaw.startsWith("//") ? nextRaw : "/encontrar"

  return (
    <>
      <SiteHeader mode="app" />
      <main className="layout-shell flex min-w-0 max-w-lg flex-col gap-6 py-12 sm:py-16">
        <header className="space-y-3">
          <p className="brand-kicker">
            <span className="brand-kicker-dot" aria-hidden />
            Disponibilidade
          </p>
          <h1 className="text-2xl font-bold tracking-tight text-primary sm:text-3xl">
            Estamos retomando a conexão
          </h1>
          <hr className="brand-rule" />
          <p className="text-sm leading-6 text-text-secondary sm:text-base">
            O serviço de dados respondeu com lentidão momentânea. Sua sessão não foi encerrada —
            tente novamente em alguns segundos.
          </p>
        </header>

        <div className="flex flex-col gap-3 sm:flex-row">
          <ButtonLink href={next} size="lg">
            Tentar novamente
          </ButtonLink>
          <ButtonLink href="/account" variant="secondary" size="lg">
            Ir para minha conta
          </ButtonLink>
        </div>

        <p className="text-xs leading-5 text-text-muted">
          Se o problema continuar, aguarde um minuto e use{" "}
          <Link href={next} className="text-primary underline-offset-2 hover:underline">
            tentar novamente
          </Link>
          .
        </p>
      </main>
      <SiteFooter />
    </>
  )
}
