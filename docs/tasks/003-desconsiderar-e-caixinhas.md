# 003 — Desconsiderar posições e separar as caixinhas do Nubank

## Objetivo

Deixar fora do patrimônio as posições que o usuário não quer contar na carteira. No Nubank, isso exige também separar as caixinhas que hoje aparecem somadas.

## O que se sabe da fonte

Conferido na conexão real em 2026-12-29:

- A Pluggy não informa a caixinha. Todos os depósitos vêm com o mesmo nome, e não há descrição, rótulo nem código que os separe.
- Caixinhas com taxas diferentes já ficam em linhas diferentes. As de mesma taxa são somadas.
- Falta confirmar se o `id` de cada depósito continua igual depois da atualização diária. Ele muda se a conexão for refeita (docs/decisions.md).

## Tasks

| Task | Conteúdo | Quando |
| --- | --- | --- |
| [003a](003a-desconsiderar-dados.md) | Coluna `desconsiderado`, migration e cálculo | já |
| [003b](003b-desconsiderar-telas.md) | Botão, lista "Desconsideradas" e aviso no ativo | depois do merge da 003a |
| 003c | Caixinhas: o usuário indica a qual delas pertence cada depósito | sem spec; depende da confirmação do `id` |

Direção da 003c, a confirmar na spec dela: cada caixinha vira um ativo próprio, e por isso a 003a e a 003b servem para ela sem mudança. Depósito sem caixinha indicada fica numa linha à parte, visível.

## Critérios de aceite da 003

- [ ] O usuário desconsidera uma posição, o patrimônio cai no valor dela, e reconsiderar devolve o valor anterior.
- [ ] Sincronizar ou importar não traz de volta uma posição desconsiderada.
- [ ] As caixinhas de mesma taxa aparecem separadas (003c).
