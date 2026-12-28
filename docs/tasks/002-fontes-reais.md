# 002 — Dados reais: B3, Nubank e preços

Spec-mãe: decisões, fatos das fontes, regras e ordem. Cada subtarefa (002a, 002b, …) tem arquivo próprio, com o contrato completo.

## 1. Objetivo
Trocar os conectores vazios por dados reais: importar os extratos da B3, ler os RDBs do Nubank pelo Open Finance e buscar preços de mercado. O Mercado Bitcoin foi adiado (seção 7). O app continua só observando: não envia ordens, não movimenta dinheiro e não guarda senha de instituição.

## 2. Decisões do usuário (2026-12-25)
1. **Dinheiro parado na Rico.** Contas importadas da B3 não acompanham saldo em conta, porque os extratos não informam depósitos nem saques. Consequência: ao vender, o patrimônio cai pelo valor da venda até o dinheiro ser reinvestido.
2. **Preço de ações, FIIs, ETFs e BDRs.** O preço do arquivo de Posição da B3, se ele trouxer, mais a cotação do dia pela brapi, no plano gratuito. O gráfico do passado usa as Posições de fim de mês que o usuário importar.
3. **Tesouro Direto.** Quantidade × preço oficial do dia (`PU Base Manha`). O saldo informado vale quando é mais recente que o preço, ou quando falta preço ou quantidade.
4. **Nubank (2026-12-28).** Os RDBs são lidos pelo Open Finance, com a Pluggy, no lugar do lançamento manual.

As decisões técnicas estão em docs/decisions.md, nas mesmas datas.

## 3. Fatos confirmados nas fontes (de 2026-12-23 a 2026-12-28)

### B3, Área do Investidor
- Posição e Movimentação ficam em Menu → Extratos. O botão Filtrar escolhe datas, e o ícone de download gera Excel. A Posição aceita data passada. Fonte: [material da B3 de 2022](https://b3.com.br/data/files/15/64/1A/AD/CDD8F710C3D7B7F7AC094EA8/Material_IR22_Area_logada_v4.pdf); os nomes podem ter mudado.
- Os dados começam em 01/11/2019 e refletem o fechamento do dia anterior. Renda fixa registrada só aparece se a instituição tiver o selo Cetip Certifica. Fonte: [material da B3 de 2021](https://www.b3.com.br/data/files/99/00/1E/5D/6C39F71026F0F8F7AC094EA8/Material%20Webinar.pdf).
- Nenhum material lido menciona depósitos e saques na corretora, nem documenta colunas ou tipos de movimentação.

### B3, cotações históricas
- A [página das cotações históricas](https://www.b3.com.br/pt_br/market-data-e-indices/servicos-de-dados/market-data/historico/mercado-a-vista/cotacoes-historicas/) proíbe a coleta automatizada, "para quaisquer finalidades". O app não baixa cotações do site da B3.

### brapi.dev
- [Cotação](https://brapi.dev/docs/acoes/cotacao.mdx): `GET https://brapi.dev/api/v2/stocks/quote?symbols=PETR4`, com `Authorization: Bearer <chave>`. Cobre ações, FIIs, BDRs, ETFs, units e índices.
- [Plano gratuito](https://brapi.dev/pricing): 1.000 requisições por mês, um ativo por requisição, uma requisição por vez, atraso de pelo menos 15 minutos, sem cripto.
- Ticker antigo volta trocado pelo atual, com `changed: true`, e a proporção entre os dois pode ser outra.
- Ticker desconhecido fica fora de `results`; se nenhum tem cotação, a resposta é 404. [Erros](https://brapi.dev/docs/troubleshooting.mdx): 401 (chave ausente ou inválida), 403 (plano), 429 (limite), 500 e 503.
- No [histórico](https://brapi.dev/docs/acoes/historico.mdx), o fechamento "pode vir ajustado" por proventos e desdobramentos. Preço ajustado × quantidade da época dá valor errado: usar só a cotação do dia.
- A brapi fica sabendo quais tickers são consultados. Quantidades e valores nunca são enviados.

### Tesouro Transparente
- [Preços e taxas do Tesouro Direto](https://www.tesourotransparente.gov.br/ckan/dataset/taxas-dos-titulos-ofertados-pelo-tesouro-direto): dados abertos (licença ODbL), atualização diária, sem chave, de 31/12/2004 em diante.
- `PU Base Manha` é o preço que "valoriza os títulos para marcar a mercado", segundo os metadados oficiais.
- Arquivo inteiro conferido: 14,8 MB e 180.160 linhas, sempre do mais recente para o mais antigo, sem repetição de título, vencimento e data. São cerca de 4,6 KB por dia e 1,2 MB por ano.
- O servidor não respeita o fim do `Range` e manda o resto do arquivo. Para ler só o começo, o app interrompe o download.
- Em Educa+ e Renda+, o ano do nome não é o ano do vencimento.

### Pluggy, para o Nubank
- O [uso pessoal](https://docs.pluggy.ai/en/docs/guides/meu-pluggy-personal-use.md) serve para ler os próprios dados: a pessoa conecta o banco no Pluggy Passport, autoriza no app do Nubank e libera a conexão em Acesso à API. Nenhuma senha de banco passa pelo app.
- Conferido numa conexão real em 2026-12-28: os RDBs chegam, um por depósito, com saldo, taxa e os lançamentos dos últimos 12 meses. Não há saldo de datas passadas. Os campos estão em docs/tasks/002g-nubank-open-finance.md.
- A cópia é atualizada [uma vez por dia](https://docs.pluggy.ai/en/docs/connections/item-lifecycle.md), e o app não pode forçar a atualização.
- O [segredo do app](https://docs.pluggy.ai/en/docs/security/credentials.md) vence em 180 dias. Quando a autorização vence, as listas voltam vazias, sem erro.
- A Pluggy guarda uma cópia de tudo o que for autorizado, inclusive conta e cartão. O app só pede as aplicações.

### Mercado Bitcoin
- A [documentação da API v4](https://api.mercadobitcoin.net/api/v4/docs), lida em 2026-12-28 numa cópia salva pelo navegador (v5.36.1), prevê chave somente leitura e consulta de saldos, ordens, depósitos, saques e preços.
- No mesmo dia, o Cloudflare deles recusou pedidos feitos por programa até aos endpoints públicos de preço. Sem liberação do Mercado Bitcoin, a sincronização não funciona.

## 4. Regras para todas as subtarefas
- Nada de coleta automatizada em site que a proíbe, nem de contornar bloqueio.
- Extratos reais só são lidos na máquina do usuário. Specs, testes e PRs usam dados fictícios com a mesma estrutura.
- O que o conector não reconhece vira aviso na importação. Nada some em silêncio.
- Avisos e erros de conector são textos para a tela: podem citar linha, data, tipo de movimentação e ticker; nunca valor, quantidade, conta, nome ou CPF.
- Reimportar o mesmo arquivo, ou períodos que se cruzam, não duplica nada. Duas movimentações legítimas idênticas são preservadas.
- Testes nunca acessam a rede.

## 5. Subtarefas e ordem

| Rodada | Em paralelo | Começa quando |
| --- | --- | --- |
| 1 | 001k, 001l, 001m e **002a** (contrato: banco e tipos) | esta spec estiver na main |
| 2 | **002b** (avaliação e telas), **002c** (gravação) e **002f** (preços) | as quatro da rodada 1 estiverem na main |
| 2 | **002d** (leitura da B3) | idem, e os extratos tiverem chegado (seção 7) |
| 3 | **002g** (Nubank) | já, em paralelo com os ajustes da 002d; o merge vem depois do dela |
| 4 | Revisão final (seção 8), pelo Claude Code | tudo estiver na main |

Tasks da mesma rodada não têm arquivo em comum. A 002d e a 002g dividem só o forms.tsx, em componentes diferentes. Quem é dono do quê a partir da rodada 2:

| Task | Arquivos |
| --- | --- |
| 002b | src/lib/domain (menos dates.ts), src/components, manual.ts e as telas Visão geral, Carteira, Movimentações e Ativo |
| 002c | persist-batch.ts, sync-runs.ts e, em conexoes, actions.ts, forms.tsx e a rota de upload |
| 002d | b3-import.ts, os arquivos novos de leitura, base.ts (só `UploadedFile`), persist-batch.ts, package.json (leitor de .xlsx), os testes da B3 e, em conexoes, forms.tsx e a rota de upload |
| 002f | src/lib/market, price-queries.ts, dates.ts, .env.example, README.md e, em conexoes, page.tsx e os arquivos de preços |
| 002g | Os três arquivos novos da Pluggy, registry.ts, a migration 0003, valuation.ts (só renda fixa encerrada), .env.example, README.md e, em conexoes, actions.ts, page.tsx e forms.tsx (só `SyncForm`) |

A 002d só é mesclada depois da 002b e da 002c. Sem elas, a tela diria que a importação deu certo sem gravar nada.

## 6. Fora dos PRs
- **Migration da 002a.** O código novo lê as colunas novas em todas as páginas. Ela precisa estar na branch dev do Neon para o preview funcionar e na branch main **antes do merge**. Como só acrescenta colunas e restrições, o código antigo continua funcionando. Quem aplica é o usuário, ou o Claude Code com autorização para cada branch.
- **Chave da brapi, na 002f.** O usuário cria a chave gratuita e a põe em `BRAPI_TOKEN`, no `.env.local` e na Vercel. Sem ela, só o Tesouro é atualizado.
- **Migration da 002g.** Também entra na dev e na main do Neon antes do merge. Troca o tipo de uma coluna que o código não lê e acrescenta uma linha, então o código antigo continua funcionando.
- **Chaves da Pluggy, na 002g.** O usuário põe `PLUGGY_CLIENT_ID`, `PLUGGY_CLIENT_SECRET` e `PLUGGY_ITEM_ID` na Vercel. Sem elas, o cartão do Nubank mostra "Não configurado".

## 7. Fontes que faltam

### 002d, B3
Resolvido em 2026-12-28, com um extrato de Movimentação e um de Posição do usuário. O formato e as regras estão em docs/tasks/002d-leitura-b3.md. O que os arquivos mostraram:
- a Posição não traz a data de referência: o formulário de envio ganha um campo de data;
- a corretora aparece como XP, nunca como Rico: é a conta da Rico do usuário;
- somando as movimentações, todas as quantidades da Posição batem, desde que "Atualização" não seja somada;
- não há RDB do Nubank nos arquivos; o aviso de duplicidade passa a valer também para o Tesouro, que não tem ticker.

### 002e, Mercado Bitcoin
Adiada em 2026-12-28 pelo usuário: a plataforma de cripto vai mudar. Se voltar, falta resolver o bloqueio da seção 3 e confirmar com uma conta real em que moeda a taxa é cobrada e se ordens, depósitos e saques explicam todo o saldo.

## 8. Critérios de aceite da 002 (revisão final)
- [ ] O mesmo extrato importado duas vezes não cria movimentação na segunda. O mesmo vale para sincronizar o Nubank.
- [ ] As quantidades da Carteira batem com a Posição mais recente da B3, conferidas pelo usuário.
- [ ] O total do Nubank na Carteira bate com o app do Nubank, conferido pelo usuário.
- [ ] Linha não reconhecida aparece como aviso, e o aviso continua na tela depois de recarregar.
- [ ] Falha no meio de uma importação não deixa nada gravado.
- [ ] Cada valor de mercado mostra a fonte e a data do preço.
- [ ] Nenhum dado real, chave ou extrato no repositório, nos logs ou nos PRs.
- [ ] Nenhum número de rentabilidade na interface.
