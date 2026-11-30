# UI-06.1A — Confiabilidade de conexão, autenticação e feed

## Incidente

Preview, 2026-11-30 06:23–06:24 UTC. Rotas `/encontrar` e `/encontrar/[id]`.

Logs: `FAILED_TO_GET_SESSION`, `INTERNAL_SERVER_ERROR` 500, mensagem
`timeout exceeded when trying to connect` (Digest 3914836991).

Health 200 às 06:27 UTC — **não** prova correção sob carga.

## Causa raiz

O classificador `isTransientPrismaPostgresError` **não** reconhecia
`timeout exceeded when trying to connect` (timeout de aquisição do `pg`).

Consequência: o wrapper de `pool.connect` **não reintentava**; Better Auth
`getSession` falhava; Next tratava como 500 (`FAILED_TO_GET_SESSION`).

Correlação com encerramento: carga concorrente (locks + sessão + feed) em pool
serverless `max=3`, não causalidade lógica do `closed`.

## Correções

1. Classificador + unwrap de `cause` / encapsulamentos Prisma/Better Auth.
2. Instrumentação sanitizada: `transient_db_retry`, `pool_connect_exhausted`,
   `session_store_unavailable` (sem cookie/userId/corpo).
3. `resolveSession`: anonymous | authenticated | unavailable — sem tratar
   indisponibilidade como logout; APIs → 503; páginas → `/temporariamente-indisponivel`.
4. Feed/detalhe: catch transitório → página amigável; URL stale → 404 controlado.
5. Orçamentos **mantidos** (evidência: ausência de retry, não teto curto demais):
   pool max 3, connect 3s, idle 1s, budget 8s, attempt 3.5s.

## Não feito

Migrations, Production, merge main, alteração de pedidos reais no smoke.
