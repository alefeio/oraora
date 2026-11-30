-- DB-INVARIANT-01
-- Índice único parcial: no máximo um pedido ativo (open|paused) por autor,
-- excluindo fixtures sintéticas.
--
-- IMPORTANTE: CREATE INDEX CONCURRENTLY NÃO pode rodar dentro de transação.
-- Aplicação: `prisma db execute` (fora de migrate deploy) + `prisma migrate resolve --applied`
-- após comprovar índice válido. Ver docs/ops/db-invariant-01.md.
--
-- Divergências ou índices inválidos não devem ser ocultados por cláusulas condicionais.

CREATE UNIQUE INDEX CONCURRENTLY prayer_request_one_active_per_author
ON "prayer_request" ("authorId")
WHERE status IN ('open', 'paused')
  AND "isSyntheticFixture" = false;
