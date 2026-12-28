# 002d — Leitura dos extratos da B3

## Objetivo
Ler os extratos de Movimentação e de Posição da Área do Investidor (.xlsx) e devolver o lote que a 002c já grava.

## Contexto e decisões relevantes
- Spec-mãe: docs/tasks/002-fontes-reais.md. Decisões de 2026-12-25 e 2026-12-28 em docs/decisions.md.
- A gravação, a repetição sem duplicar e a lista de avisos na tela já existem (002c e 002f). O conector só lê o arquivo e monta o lote.
- O formato abaixo foi conferido em extratos reais baixados em 2026-12-28. Num protótipo deste contrato, a soma das movimentações bateu com todas as quantidades da Posição, nas duas ordens de envio.
- Extratos reais nunca entram no repositório, no PR nem na conversa. Os testes montam arquivos fictícios.

## Guias a ler antes de começar
- docs/agents/dominio.md
- docs/agents/seguranca.md
- docs/agents/convencoes.md

## Arquivos permitidos
- package.json e pnpm-lock.yaml (só `fflate` 0.8.4 e `saxes` 6.0.0, versões exatas)
- src/lib/connectors/b3-workbook.ts (criar)
- src/lib/connectors/b3-statement.ts (criar)
- src/lib/connectors/b3-import.ts (alterar)
- src/lib/connectors/base.ts (alterar — só `UploadedFile`)
- src/lib/connectors/persist-batch.ts (alterar — só a seção 6)
- src/app/(app)/conexoes/b3/upload/route.ts (alterar)
- src/app/(app)/conexoes/forms.tsx (alterar — só `UploadForm`)
- tests/helpers/b3-file.ts, tests/connectors/b3-workbook.test.ts, tests/connectors/b3-statement.test.ts e tests/app/b3-upload.test.ts (criar)
- tests/connectors/b3-import.test.ts e tests/app/upload-route.test.ts (alterar — só os quatro testes da seção 7)

## O que os arquivos trazem
Cabeçalho sempre na linha 1. Textos em `sharedStrings`; números como número, com ponto decimal no XML; vazio numérico é o texto `-`; datas são texto `dd/mm/aaaa`.

**Movimentação**: uma planilha, "Movimentação", com `Entrada/Saída` (Credito ou Debito), `Data`, `Movimentação`, `Produto`, `Instituição`, `Quantidade`, `Preço unitário` e `Valor da Operação`. Da mais recente para a mais antiga.

**Posição**: uma planilha por tipo. **Nenhuma parte do arquivo diz a data da posição.** Cada planilha termina com três linhas sem `Produto`: uma vazia, uma com "Total" e uma com a soma em número, as duas últimas na coluna `Valor Atualizado`.

| Planilha | Colunas usadas |
| --- | --- |
| Acoes, BDR, ETF | `Produto`, `Instituição`, `Código de Negociação`, `Código ISIN / Distribuição`, `Tipo`, `Quantidade`, `Preço de Fechamento` |
| Tesouro Direto | `Produto`, `Instituição`, `Código ISIN`, `Indexador`, `Vencimento`, `Quantidade`, `Valor Atualizado` |

- Produto de bolsa: `TEST3 - EMPRESA TESTE S.A.`. Do Tesouro: `Tesouro Selic 2031`. Outros: `CDB - CDB1234 - BANCO TESTE`.
- A mesma instituição aparece com e sem ponto final: `XP INVESTIMENTOS CCTVM S/A` e `XP INVESTIMENTOS CCTVM S/A.`.
- `Código ISIN / Distribuição` é `BRTESTACNOR1 - 123`: o ISIN é a primeira parte.

## Contrato

### 1. b3-workbook.ts
```ts
export type SheetRow = { linha: string; celulas: Record<string, string> }; // linha: número no Excel; celulas: por nome da coluna
export type Sheet = { nome: string; colunas: string[]; linhas: SheetRow[] };
export function readWorkbook(bytes: Uint8Array): Sheet[]
```
- `unzipSync` da fflate, com `filter`: abrir só `xl/workbook.xml`, `xl/_rels/workbook.xml.rels`, `xl/sharedStrings.xml` e `xl/worksheets/*.xml`, e lançar erro se a soma de `originalSize` deles passar de 4 MB. Planilha com mais de 100 colunas também lança erro.
- XML lido com `SaxesParser`. DTD e XML malformado lançam erro. Ignorar os trechos `rPh`.
- Os valores saem como o texto original da célula, sem espaços nas pontas e **sem passar por number**. Célula ausente é `""`. Aceitar texto em `sharedStrings` e em `inlineStr`.
- Achar as planilhas pelo vínculo do workbook, não pelo nome do arquivo interno.

### 2. Comum às duas leituras
- **Texto normalizado**, para comparar: sem acentos, em maiúsculas, com tudo que não for letra, número ou `+` trocado por um espaço, sem espaços nas pontas.
- **Número**: `-` ou vazio é ausente; aceitar também notação científica (`1E-05`). Outro formato, inclusive negativo, é erro. **Data** inexistente (31/02) é erro.
- **Conta**, pela instituição normalizada:

| Instituição | `chave` | `institutionId` | `custodiante` | `descricao` |
| --- | --- | --- | --- | --- |
| começa com `XP` ou `RICO` | `rico` | `rico` | `XP Investimentos` | `Rico` |
| outra, só para Tesouro | `tesouro\|` + nome normalizado | `tesouro_direto` | nome do arquivo | `Tesouro Direto` |
| outra, demais produtos | não importar; vira aviso | | | |

- **Ativo de bolsa**: `chave` e `ticker` são o código; `nome` é o que vem depois do código; `moeda` BRL. Exposição nacional para ação e FII; as demais por `suggestExposicao`, e internacional quando o `Tipo` da Posição for "Internacional".
- **Classe**: na Posição, a da planilha. Na Movimentação, pelo final do código: 3 a 8, `acao`; 31 a 39, `bdr`; 11, pelas palavras do nome, nesta ordem: FII, IMOB ou IMOBILIARIO, `fii`; ETF ou INDICE, `etf`; "S A", `acao` (units). Sem resposta, `outros` com natureza `nao_classificado`.
- **Ativo do Tesouro**: `chave` é `tesouro|` + nome normalizado; `nome` é o do arquivo, inteiro, porque é com ele que a 002f busca o preço. Vencimento, ISIN e indexador só vêm da Posição (IPCA, SELIC, PREFIXADO; outro texto, `outros`).

### 3. Movimentação
| Produto | Movimentação e lado | `tipo` | `quantidade` | `valor` |
| --- | --- | --- | --- | --- |
| Bolsa | Transferência - Liquidação, crédito | compra | + | Valor da Operação |
| Bolsa | Transferência - Liquidação, débito | venda | − | Valor da Operação |
| Bolsa | Dividendo, Juros Sobre Capital Próprio, Rendimento ou Leilão de Fração, crédito | provento | nula | Valor da Operação |
| Bolsa | Bonificação em Ativos, crédito | evento_corporativo | + | nulo |
| Bolsa | Fração em Ativos, débito | evento_corporativo | − | nulo |
| Tesouro | Compra, crédito | compra | + | Valor da Operação |
| Tesouro | Venda, débito | venda | − | Valor da Operação |

- `precoUnitario` só em compra e venda. Em juros sobre capital próprio, o preço unitário do arquivo é bruto e o valor já vem sem o imposto: por isso, guardar só o valor. `taxas` é nula.
- **Atualização** não é importada: a linha repete a quantidade que a pessoa já tinha, e somá-la dobraria a posição.
- Qualquer outra combinação, ou linha dessas sem o valor ou a quantidade que a regra exige, não é importada e vira aviso.
- **`sourceRef`**: SHA-256 da lista em JSON `[data, movimentação e lado normalizados, chave da conta, chave do ativo, quantidade, preço, valor]`, mais `:` e o número de ordem entre linhas de conteúdo idêntico (`:1`, `:2`). Assim, dois arquivos com períodos que se cruzam geram as mesmas referências, e duas compras idênticas no mesmo dia são preservadas.

### 4. Posição
- Tratar como Posição o arquivo que tem ao menos uma planilha com as colunas de bolsa ou de Tesouro. Planilha de nome desconhecido com as colunas de bolsa é lida, com a classe pelo código. Planilha com outras colunas vira aviso com o nome e o número de linhas.
- As três linhas do fim não entram em aviso nem em contagem. Ignorar a linha com "Total" e a que tem vazios o produto, a instituição, os códigos e a quantidade, entre as colunas que a planilha tem.
- Uma posição por conta e ativo, somando linhas repetidas (o mesmo papel em duas contas da corretora). Bolsa: `quantidade`, com `saldoInformado` nulo. Tesouro: `quantidade` e `saldoInformado` igual ao `Valor Atualizado`.
- Um preço por papel de bolsa, com `fonte: "b3"` e a data da posição. Tesouro não gera preço.
- Nunca ler nem guardar as colunas cujo nome começa com Conta, CNPJ ou Escriturador, como `CNPJ da Empresa` e `CNPJ do Fundo`.

### 5. importFile, rota e formulário
- `UploadedFile` ganha `dataPosicao?: IsoDate`.
- Capacidade: `disponivel`, com a descrição "Importa os extratos de Movimentação e de Posição da Área do Investidor.".
- As recusas de extensão e de tamanho não mudam. As outras devolvem `emptyResult(erro)` com os metadados do arquivo, e nada é importado:

| Situação | Erro |
| --- | --- |
| `readWorkbook` lançou erro | "Não foi possível ler o arquivo. Baixe o extrato de novo, em Excel." |
| Nem Movimentação nem Posição | "Este arquivo não é um extrato de Movimentação nem de Posição da B3." |
| Posição sem data | "Informe a data da posição, a mesma escolhida no site da B3." |
| Posição com data depois de hoje, em São Paulo | "A data da posição não pode ser futura." |
| Número ou data inválidos | "O extrato tem um dado em formato inesperado (linha 12). Nada foi importado." Na Posição: `(planilha "Acoes", linha 12)`. Nunca o conteúdo da célula. |

- Na Movimentação, a data informada é ignorada.
- **Rota**: ler `dataPosicao` do formulário e validar com zod (vazio ou data ISO). Inválida: 400 e "Data da posição inválida.", sem executar o conector.
- **UploadForm**: campo de data opcional, "Data da posição (só para o extrato de Posição)", desabilitado junto com os outros, e o texto "Use a data escolhida no filtro do site da B3. O arquivo não a informa.".

**Avisos**, um por combinação de movimentação, lado e instituição não importada:
- `"Desdobro" (credito): 1 linha fora da importação, em 11/12/2026. Produtos: TEST3.`
- `"RESGATE ANTECIPADO" (debito) em BANCO TESTE S.A.: 3 linhas fora da importação, de 05/01/2026 a 09/02/2026. Produtos: CDB.` A instituição só aparece quando não é uma das importadas.
- `"Atualização": 8 linhas fora da importação, porque repete a quantidade que você já tinha.`
- `Classe não identificada: TEST11. Importe uma Posição em que o papel apareça.` Quando o arquivo já é a Posição, só a primeira frase.
- `Planilha "Renda Fixa": 2 linhas fora da importação.`
- `Planilha "Acoes": 1 linha fora da importação, sem instituição, código ou quantidade reconhecida.`

Avisos nunca citam valor, quantidade, número de conta, nome ou CPF. Nome de instituição, planilha ou movimentação com mais de 3 dígitos dá lugar a um texto genérico.

### 6. persist-batch.ts
- **Classe que a Movimentação não identificou.** Ativo existente com classe `outros` e natureza `nao_classificado` recebe a classe, a natureza e a exposição do lote. Exposição `desconhecida` também é completada, e nunca substitui uma conhecida. Com outra classe diferente, continua sem mexer.
- **Tesouro em duas fontes.** `repetidos` passa a incluir títulos do Tesouro: o nome igual, sem diferenciar acentos, maiúsculas nem espaços, ou a mesma `treasuryKey(nome, vencimento)`, de src/lib/market/tesouro.ts, quando os dois têm vencimento. A lista traz o nome do título. O texto do aviso não muda.

### 7. Testes existentes que mudam
Quatro testes descrevem o conector vazio. Só eles podem ser alterados:
- b3-import.test.ts: "declara a capacidade e as instituições da B3" espera `disponivel`; "registra somente metadados de um arquivo no limite…" passa a esperar `erro`, com os mesmos metadados.
- upload-route.test.ts: "aceita 4 MB, guarda apenas metadados…" e "com cookie, protege SQL…" passam a esperar 400, com a mensagem de arquivo ilegível. As conferências de disco, banco, resposta e logs continuam.

## Fora de escopo
- Schema e migrations.
- Extrato de Negociação, renda fixa de bancos, empréstimo de ações e transferência de custódia: viram aviso.
- Encerrar posição que sumiu de uma Posição nova.
- registry.ts, sync-runs.ts, page.tsx e os arquivos do Mercado Bitcoin, que a 002e usa ao mesmo tempo.

## Critérios de aceite
- [ ] Movimentação e Posição importadas em qualquer ordem dão a mesma carteira; repetir as duas não muda a contagem de contas, ativos, movimentações, posições e preços.
- [ ] Dois arquivos com períodos que se cruzam não duplicam; duas compras idênticas no mesmo dia são preservadas.
- [ ] As duas grafias da XP caem na mesma conta. Tesouro em outra instituição aparece em Tesouro Direto, com o custodiante original.
- [ ] Atualização não muda a quantidade; toda linha fora da importação está em algum aviso, e o rodapé das planilhas não gera nenhum.
- [ ] Dado inválido, arquivo corrompido, compactado além do limite ou com DTD: recusa inteira, sem gravar nada e sem mostrar conteúdo.
- [ ] Nenhum valor passa por number, e o texto original de até 10 casas chega igual ao banco.
- [ ] O mesmo título do Tesouro lançado à mão e importado gera o aviso de duplicidade.
- [ ] Só os quatro testes da seção 7 foram alterados.
- [ ] `pnpm lint; pnpm typecheck; pnpm test` e o build passam.

## Testes obrigatórios
tests/helpers/b3-file.ts monta um .xlsx com `zipSync` a partir de planilhas e linhas, com `sharedStrings` e números sem aspas, como o original. Só dados fictícios (TEST3, "Banco Teste").
- **b3-workbook**: textos, números com 8 casas, `inlineStr`, célula ausente, planilha fora da ordem; lixo, parte ausente, DTD, mais de 4 MB descompactados (o arquivo compactado fica pequeno), mais de 100 colunas e tamanho declarado menor que o real.
- **b3-statement**: cada linha da tabela da seção 3; cada regra de classe; cada aviso; crédito e débito trocados; número `1.234,56`, texto e negativo; 31/02; `sourceRef` igual em arquivos que se cruzam; rodapé igual ao real; o mesmo papel em duas linhas da Posição.
- **b3-upload**, com PGlite e a rota real: os critérios de ordem, repetição e duplicidade; papel sem classe que a Posição completa; exposição conhecida que a Movimentação não apaga; todos os erros da seção 5; nenhum log com conteúdo do arquivo; sem sessão, nada é lido.
- No PR, descrever a conferência da tela em 375 px, nos temas claro e escuro.

## Paralelismo
Pode rodar em paralelo com: 002e / Sequencial após: 002a, 002b, 002c e 002f (já na main).
A sessão trabalha na própria pasta (git worktree a partir de `origin/main`). Não precisa de `.env.local` nem de banco. Não rode migrations nem seed. Não peça extratos reais: a conferência com eles é feita pelo Claude Code, na revisão.
