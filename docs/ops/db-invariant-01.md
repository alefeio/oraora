# DB-INVARIANT-01 — Índice único parcial de pedido ativo

## Autorização

Exclusivamente `oraora-preview` / `store_xYaw5J0xe3Gb9T89`.
Sem Production, sem merge main, sem alteração/exclusão de registros existentes.

## Migration

Pasta: `prisma/migrations/20261130120000_db_invariant_01_one_active_request`

```sql
CREATE UNIQUE INDEX CONCURRENTLY prayer_request_one_active_per_author
ON "prayer_request" ("authorId")
WHERE status IN ('open', 'paused')
  AND "isSyntheticFixture" = false;
```

`CREATE INDEX CONCURRENTLY` **não** cabe em `migrate deploy` transacional.
Procedimento:

1. Preflight RO: `npx tsx scripts/db-invariant-01.ts --preview --env-file=.env.preview.invariant.tmp`
2. Apply DDL: `AUTHORIZE_DB_INVARIANT_01=1 npx tsx scripts/db-invariant-01.ts --preview --env-file=... --apply`
   - executa `prisma db execute --file migration.sql` (fora de TX)
   - comprova `indisunique/indisvalid/indisready`
   - `prisma migrate resolve --applied 20261130120000_db_invariant_01_one_active_request`

Local: `npx tsx scripts/db-invariant-01.ts --local --apply`

## Rollback (documentado; testar local)

```sql
DROP INDEX CONCURRENTLY IF EXISTS prayer_request_one_active_per_author;
```

Após DROP local, remover marca da migration se necessário:

```bash
npx prisma migrate resolve --rolled-back 20261130120000_db_invariant_01_one_active_request
```

Não executar rollback no Preview sem autorização.

## Domínio

Violação → HTTP 409 / `OPEN_REQUEST_EXISTS` via `isActiveOwnedRequestUniqueViolation`.
Locks de aplicação preservados; índice é camada adicional.

## Backup / recuperação

- Destino: Prisma Postgres Preview (`oraora-preview`). Recuperação via console Prisma/Vercel (point-in-time / restore do store) — sem credenciais neste doc.
- Inventário pré-apply (Preview): users 2, requests 2 (open 1 / closed 1), prayers 1, validations 1, eligibilities 2, scriptures 10, audits 8.
- DDL não altera linhas de negócio; rollback = `DROP INDEX CONCURRENTLY` + `migrate resolve --rolled-back` se histórico precisar alinhar.
- Pendência pré-lançamento: indisponibilidade intermitente do banco (já observada) permanece fora deste gate.
