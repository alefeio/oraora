# SCRIPTURE-01 — Preview do texto bíblico na composição e no recebimento

## Objetivo

Em `/encontrar/[id]/orar`, ao escolher uma Palavra, exibir o texto integral autorizado.
No detalhe da oração, apresentar oração e passagem como conteúdos distintos.

## Tradução

| Campo | Valor |
|---|---|
| Nome | Bíblia Livre (BLIVRE) |
| Código da edição | `porbr2018` |
| `translationCode` | `BLIVRE` |
| Autores | Diego Santos, Mario Sérgio, Marco Teles |
| Data | fevereiro de 2018 |
| Licença (arquivo obtido) | **CC BY 3.0 Brasil** |
| SPDX | `CC-BY-3.0-BR` |
| Uso comercial | permitido com atribuição |
| Fonte | https://ebible.org/porbr2018/ |
| Arquivo | `porbr2018_usfx.zip` |
| SHA-256 | `C123195C7988B85D3687E240D8872CF822EA76952E3F3DF11B86A7394996B8EE` |

Nota: páginas de redistribuidores podem citar CC BY 4.0. A licença registrada aqui é a do pacote eBible efetivamente baixado (`copr.htm` / metadata).

## Persistência

- Mantém os 10 registros `reference_only` originais (`translationCode=""`).
- Insere 10 registros novos `licenseStatus=licensed` + `translationCode=BLIVRE` com `textBody`.
- Sugestões priorizam a edição licenciada e evitam duplicar a mesma referência.
- Orações antigas continuam apontando ao ID histórico (sem rewrite).

## DATA-03

```bash
npx tsx scripts/data-03-licensed-scripture.ts
npx tsx scripts/data-03-licensed-scripture.ts --preview --env-file=.env.preview.invariant.tmp
# Apply Preview somente com autorização explícita:
# AUTHORIZE_DATA_03=1 npx tsx scripts/data-03-licensed-scripture.ts --preview --env-file=... --apply
```

Não aplicar sem autorização do proprietário.

## UI

- Compose: card imediato com referência, tradução e texto (sem nova request).
- Sem texto autorizado: mensagem clara de referência-only.
- Detalhe `/oracoes/[id]`: corpo da oração + bloco Palavra.
- Créditos no rodapé (`SiteFooter`).

## Restrições

- Sem migrations.
- Sem carga Preview sem autorização.
- Sem Production / sem merge main.
- Sem UI-07 automático.
