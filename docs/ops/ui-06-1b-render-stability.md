# UI-06.1B — Estabilidade de renderização e conexão

## Pendências pós UI-06.1A

1. `FUNCTION_INVOCATION_TIMEOUT` (504) em `/api/v1/health` (06:47 UTC).
2. `Date.now()` instável no prerender (`cacheComponents`) em `/encontrar`, detalhe, `/pedir`, `/account`.

## Causas

- **Date.now:** `withTransientDbRetry` / `withAttemptDeadline` usavam `Date.now` para orçamento; a cadeia `requireUser` → sessão → retry importava isso no caminho RSC.
- **504 health:** `pool.query` passava pelo retry completo de `pool.connect` (até ~8s × tentativas). Sob cold-start/hang, a função estourava antes de devolver 503.
- **Amplificação:** `resolveSession` envelopava `getSession` com o mesmo retry do pool (3×3 tentativas).

## Correções

| Área | Mudança |
| --- | --- |
| Relógio | `monotonicNow()` = `performance.now()`; `now` injetável nos testes |
| Sessão | Sem retry externo; só `pool.connect` retenta |
| Health | `probeDatabase` via connect raw + teto 2.5s; `maxDuration` 10; sempre 503 se falhar |
| Feed | `new Date()` de ranking só após I/O dinâmico |
| Lifecycle | ban revalidado sob lock; `from` da auditoria = status sob lock |

`cacheComponents` / `partialPrefetching` permanecem ativos.
