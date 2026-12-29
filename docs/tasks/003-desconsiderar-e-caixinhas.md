# 003 — Desconsiderar posições e separar as caixinhas do Nubank

## Objetivo

Deixar fora do patrimônio as posições que o usuário não quer contar na carteira. No Nubank, isso exige também separar as caixinhas que hoje aparecem somadas.

## O que se sabe da fonte

Conferido na conexão real em 2026-12-29:

- A Pluggy não informa a caixinha. Todos os depósitos vêm com o mesmo nome, e não há descrição, rótulo nem código que os separe.
- Caixinhas com taxas diferentes já ficam em linhas diferentes. As de mesma taxa são somadas.
- O `id` de cada depósito continuou igual depois da atualização diária. Ele muda se a conexão for refeita (docs/decisions.md).
- A data e o valor aplicado bastam para reconhecer um depósito. A data é a do dia em que o dinheiro foi guardado, inclusive em fim de semana.
- O depósito resgatado continua na lista e, em geral, com a taxa e a data.
- O valor original que a Pluggy informa diminui a cada resgate parcial, vem zero no resgatado e pode ter 14 casas decimais. O lançamento da aplicação, quando existe, é a fonte certa do valor aplicado.
- Há lançamentos idênticos, no mesmo dia, em depósitos diferentes.

## Tasks

| Task | Conteúdo | Quando |
| --- | --- | --- |
| [003a](003a-desconsiderar-dados.md) | Coluna `desconsiderado`, migration e cálculo | feita |
| [003b](003b-desconsiderar-telas.md) | Botão, lista "Desconsideradas" e aviso no ativo | feita |
| [003c](003c-caixinhas-dados.md) | Depósitos, saldos e linhas no banco, com a migration 0007 | depois do merge da 005c |
| [003d](003d-caixinhas-sincronizacao.md) | Sincronização por depósito | depois do merge da 003c |
| [003e](003e-caixinhas-tela.md) | Tela Caixinhas, em Conexões | depois do merge da 003c, em paralelo com a 003d |

Depois da 003d vem a [005d](005d-historico-do-nubank.md), que calcula os saldos passados de cada depósito.

## Como as caixinhas funcionam

- O depósito é a unidade. O app guarda o saldo de cada um em cada leitura, e o usuário diz em qual caixinha ele está. O resgate vai junto, porque pertence ao depósito.
- Cada linha da Carteira é a soma dos depósitos de uma caixinha com a mesma remuneração, e é refeita sempre que um depósito muda. Por isso, trocar um depósito de caixinha corrige também os meses passados.
- A linha é uma aplicação como as outras, e a 003a e a 003b servem para ela sem mudança.
- Depósito sem caixinha indicada fica numa linha à parte, visível, que conta no patrimônio como hoje.
- Indicar a caixinha dos já resgatados é opcional: só muda os meses passados do gráfico e as movimentações.

Na primeira sincronização depois da 003d, os saldos do Nubank lidos antes são apagados, porque somavam as caixinhas. Até a 005d, esses dias aparecem como parciais no gráfico. Ela calcula só os fins de mês, e esses dias passam a repetir o último.

## Critérios de aceite da 003

- [ ] O usuário desconsidera uma posição, o patrimônio cai no valor dela, e reconsiderar devolve o valor anterior.
- [ ] Sincronizar ou importar não traz de volta uma posição desconsiderada.
- [ ] As caixinhas de mesma taxa aparecem separadas, e desconsiderar uma não muda a outra.
- [ ] Trocar um depósito de caixinha corrige também os meses passados, sem mudar a soma de tudo.
