# UI-06 / UI-06.1 — Ciclo de vida do pedido e invariante

## Invariante: no máximo um pedido aberto por usuário

**Reforço de domínio (aplicação):** `createPrayerRequest` e `assertCanCreatePrayerRequest`
recusam publicação se já existir pedido `open` ou `paused` do autor (`OPEN_REQUEST_EXISTS`).

A UX de `/pedir`, `/account` e o CTA pós-oração priorizam “Acompanhar meu pedido” nesse caso,
mesmo que exista elegibilidade aberta por oração posterior.

**Banco:** não há unique parcial `(authorId) WHERE status IN ('open','paused')`.
Proposta documentada abaixo — **não executada** neste gate.

## Transições (UI-06.1)

| De | Para | Quem |
| --- | --- | --- |
| open | paused | titular autenticado |
| paused | open | titular autenticado |
| open \| paused | closed | titular autenticado + confirmação explícita |

- `closed` é definitivo para aquele pedido (sem reabertura).
- Pedido `removed` não pode ser alterado pelo titular.
- Encerramento **não** apaga orações, **não** concede/consome/revoga elegibilidade.
- Pedido `paused`/`closed` não recebe novas orações e não entra no feed ativo (`status=open`).
- Pedido pausado continua contando na invariante de um pedido ativo.

Auditoria: `prayer_request.paused` | `prayer_request.resumed` | `prayer_request.closed`
(sem título/história/corpo).

Locks: ordem canônica usuário → pedido; revalidação de status sob lock na submissão.

## Encerramento e gratidão

1. Ação do titular com confirmação explícita (`closed`).
2. Sem exigir testemunho de milagre/cura/atendimento.
3. Testemunho voluntário de gratidão permanece fora do escopo.
4. Auditoria sem conteúdo sensível desnecessário.

Não alterar pedidos reais das Contas A/B nos testes automatizados deste gate.

## Proposta: índice único parcial (NÃO EXECUTAR)

### Objetivo

Garantir no PostgreSQL a invariante “no máximo um pedido ativo (`open`|`paused`) por autor”.

### SQL proposto

```sql
-- Auditoria prévia (somente leitura)
SELECT "authorId", COUNT(*) AS active_count
FROM "prayer_request"
WHERE status IN ('open', 'paused')
  AND "isSyntheticFixture" = false
GROUP BY "authorId"
HAVING COUNT(*) > 1;

CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS prayer_request_one_active_per_author
ON "prayer_request" ("authorId")
WHERE status IN ('open', 'paused')
  AND "isSyntheticFixture" = false;
```

### Impacto

- Impede duplicidade de pedidos ativos mesmo sob corrida além do lock de aplicação.
- Fixtures sintéticas ficam fora do índice (ambiente de teste).
- `CREATE INDEX CONCURRENTLY` não trava writes longos, mas exige janela sem migration transacional clássica do Prisma.

### Plano de aplicação (gate futuro autorizado)

1. Rodar a auditoria `SELECT` em Preview e Production (somente leitura).
2. Se `active_count > 1` existir: **parar** — resolução manual/autorizada, sem auto-fix.
3. Aplicar o índice em Preview; validar publicação/pause/resume/close.
4. Só então considerar Production sob autorização explícita.

### Rollback

```sql
DROP INDEX CONCURRENTLY IF EXISTS prayer_request_one_active_per_author;
```

### Autorização

**MIGRATION AUTHORIZATION: PENDING** — não executar neste gate UI-06.1.
