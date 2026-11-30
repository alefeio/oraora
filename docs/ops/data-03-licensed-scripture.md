# DATA-03 — Passagens BLIVRE licenciadas (insert-only)

## Inventário atual (antes)

Catálogo oficial `reference_only`: 10 passagens, 10 tópicos, 10 vínculos categoria↔tópico, 18 vínculos passagem↔tópico.

## Inserções previstas

| Tipo | Quantidade |
|---|---|
| `scripture_passage` BLIVRE (`licensed`) | até 10 |
| `scripture_passage_topic` | até 18 |
| Alterações em `reference_only` | **0** |
| Migrations | **0** |

## Fonte e licença

Ver `docs/ops/scripture-01.md` — CC BY 3.0 Brasil no pacote `porbr2018_usfx.zip` obtido.

## Dry-run

```bash
npx tsx scripts/data-03-licensed-scripture.ts
npx tsx scripts/data-03-licensed-scripture.ts --preview --env-file=.env.preview.invariant.tmp
```

## Apply

Somente com autorização expressa:

```bash
AUTHORIZE_DATA_03=1 npx tsx scripts/data-03-licensed-scripture.ts --preview --env-file=... --apply
```

## Garantias

- Idempotente via `@@unique([referenceLabel, translationCode])` com `translationCode=BLIVRE`.
- Não reescreve orações antigas nem registros `reference_only`.
- Prova destino efetivo via `proveEffectivePrismaWriteTarget` antes do apply.
- Sem seed geral; sem Production.
