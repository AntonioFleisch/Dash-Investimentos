# 005a — Enviar vários extratos da B3 de uma vez

## Objetivo

Escolher vários extratos da B3 juntos, com a data de cada Posição preenchida pelo nome do arquivo, e enviar todos com um clique.

## Contexto e decisões relevantes

- docs/decisions.md, 2026-12-28: a pessoa informa a data da Posição ao enviar. 2026-12-29: a data vem do nome do arquivo, quando ele diz o mês, e pode ser corrigida.
- Visão do conjunto: docs/tasks/005-historico-do-patrimonio.md.
- A rota `/conexoes/b3/upload` recebe um arquivo por pedido e não muda. A Vercel limita o corpo do pedido a 4,5 MB, e por isso os arquivos vão um de cada vez.
- Repetir um arquivo não duplica nada.

## Guias a ler antes de começar

- docs/agents/dominio.md
- docs/agents/seguranca.md
- docs/agents/convencoes.md

## Arquivos permitidos

- src/app/(app)/conexoes/upload-batch.ts (criar)
- src/app/(app)/conexoes/forms.tsx (alterar — só `UploadForm`)
- tests/app/upload-batch.test.ts (criar)

`tests/app/forms-ready.test.ts` não muda: sem arquivo escolhido, o botão continua sendo "Enviar arquivo".

## Contrato

### Funções puras

```ts
// src/app/(app)/conexoes/upload-batch.ts
export interface UploadItem { nome: string; tamanho: number; dataPosicao: string } // "" quando não há data
export function positionDateFromName(nome: string, hoje: IsoDate): IsoDate | null;
export function batchProblem(itens: UploadItem[]): string | null;
```

`positionDateFromName` reconhece o mês em português com três letras e o ano com dois ou quatro dígitos: `jun25.xlsx`, `JUN25.xlsx`, `jun-2025.xlsx`, `jun 25.xlsx`, `jun_25.xlsx` e `jun25 (1).xlsx`. O nome inteiro tem de seguir esse formato. Ano com dois dígitos é 20AA.

A data é o último dia útil do mês:

- de segunda a sexta, sem calendário de feriados;
- em dezembro, até o dia 30, porque a B3 não abre no dia 31.

| Nome | Data |
| --- | --- |
| `jun25.xlsx` | 2025-06-30 |
| `ago25.xlsx` | 2025-08-29 |
| `dez25.xlsx` | 2025-12-30 |
| `mai26.xlsx` | 2026-05-29 |
| `posicao-2024-03-05-10-20-30.xlsx`, `movimentacao-….xlsx`, `junho25.xlsx`, `jun5.xlsx` | nenhuma |
| mês cuja data ainda não chegou | nenhuma |

`batchProblem` devolve a primeira mensagem que valer, ou `null`:

| Situação | Mensagem |
| --- | --- |
| Mais de 36 arquivos | "Envie até 36 arquivos por vez." |
| Arquivo acima de `B3_MAX_BYTES` | "jun25.xlsx excede o limite de 4 MB." |
| Dois itens com a mesma data preenchida | "jun25.xlsx e junho.xlsx estão com a mesma data. Corrija uma delas." |

### Formulário

- O campo de arquivo ganha `multiple`. Escolher de novo troca a lista inteira.
- Rótulo: "Extratos B3 (.xlsx, até 4 MB cada)".
- Depois da escolha, uma lista com uma linha por arquivo: nome, campo de data e situação. O campo de data tem rótulo acessível com o nome do arquivo ("Data da posição de jun25.xlsx") e começa com `positionDateFromName`. `hoje` é o dia em São Paulo.
- Texto de ajuda: "A data só vale para o extrato de Posição. Em arquivos chamados jun25, ela é preenchida com o último dia útil do mês. Confira se é a mesma que você escolheu no site da B3."
- Sem arquivo escolhido, não há campo de data.
- Botão: "Enviar arquivo" com nenhum ou um, "Enviar 12 arquivos" com mais. Durante o envio, "Enviando 3 de 12…".

### Envio

1. Se `batchProblem` devolver algo, mostra a mensagem e não envia nada.
2. Envia um por vez para a rota atual: primeiro os sem data, depois os com data, da mais antiga para a mais nova. A lista na tela continua na ordem da escolha.
3. Cada linha mostra "Enviando…" e depois a mensagem que a rota devolveu, com `role="alert"` se for erro. Uma falha não interrompe os outros.
4. `opaqueredirect` interrompe tudo e leva a `/login`, como hoje.
5. No fim, o resumo: "12 de 12 arquivos importados." ou "10 de 12 arquivos importados. Veja os erros na lista." `router.refresh()` uma vez só, no fim.
6. Depois de uma falha, a data pode ser corrigida, e o botão passa a "Enviar os que faltam", que pula os já importados. Trocar a data de um arquivo já importado o põe de volta na fila.

Com um arquivo só, o resultado é a mensagem da linha, sem resumo.

## Fora de escopo

- Mudar a rota, a leitura do extrato ou a gravação.
- Adivinhar a data pelo conteúdo do arquivo.
- Desfazer uma importação (docs/backlog.md).

## Critérios de aceite

- [ ] Os 12 nomes de `jan24.xlsx` a `dez24.xlsx` recebem cada um o último dia útil do mês, e a data pode ser trocada antes do envio.
- [ ] Um clique envia todos, um pedido por vez, e cada linha mostra o próprio resultado.
- [ ] Um arquivo inválido no meio não impede os outros, e "Enviar os que faltam" reenvia só o que falhou.
- [ ] Dois arquivos com a mesma data não são enviados.
- [ ] Um extrato de Movimentação sozinho, sem data, funciona como hoje.
- [ ] Com a sessão expirada, o envio para e a tela vai para o login.
- [ ] A 375 px, nos temas claro e escuro, a lista de 12 arquivos cabe na largura.

## Testes obrigatórios

- `positionDateFromName`: todas as linhas da tabela, os 12 meses, maiúsculas, cada separador, ano com quatro dígitos, fevereiro de ano bissexto, mês que termina no sábado e no domingo, mês atual antes e depois da data.
- `batchProblem`: cada mensagem, vários itens sem data e 36 arquivos válidos.
- No navegador, descritos no PR, com arquivos fictícios: 12 arquivos, um inválido no meio, reenvio e sessão expirada.

## Paralelismo

Pode rodar já, em paralelo com a 005b e com todas as da 004.
