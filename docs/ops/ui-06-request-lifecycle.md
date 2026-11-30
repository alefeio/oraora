# UI-06 — Ciclo de vida do pedido e invariante

## Invariante: no máximo um pedido aberto por usuário

**Reforço de domínio (aplicação):** `createPrayerRequest` e `assertCanCreatePrayerRequest`
recusam publicação se já existir pedido `open` ou `paused` do autor (`OPEN_REQUEST_EXISTS`).

A UX de `/pedir` e a central `/account` priorizam “Acompanhar meu pedido” nesse caso,
mesmo que exista elegibilidade aberta por oração posterior.

**Banco:** não há unique parcial `(authorId) WHERE status IN ('open','paused')`.
Isso exigiria migration autorizada — proposta futura, não executada neste gate.

## Encerramento e gratidão (fora do escopo UI-06)

Não há fluxo de encerramento implementado. Proposta para etapa posterior:

1. Ação do titular com confirmação explícita (`closed`).
2. Sem exigir testemunho de milagre/cura/atendimento.
3. Testemunho voluntário de gratidão como funcionalidade futura opcional.
4. Auditoria `prayer_request.closed` sem corpo sensível desnecessário.

Não alterar pedidos reais nos testes automatizados deste gate.
