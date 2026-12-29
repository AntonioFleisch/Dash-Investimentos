# Backlog

A importação da B3, os RDBs do Nubank e os preços de mercado estão na spec 002 (docs/tasks/002-fontes-reais.md).

## Importações
- Desfazer uma importação pela tela. As movimentações já guardam a execução que as criou; posições e preços, não.
- Papel que some de uma Posição nova sem venda na Movimentação continua na Carteira, sem aviso.
- Extrato de Negociação, renda fixa de bancos, empréstimo de ações e transferência de custódia, se aparecerem nos arquivos.
- Dinheiro parado na Rico: hoje as contas da B3 não acompanham saldo em conta. Avaliar depósitos e saques lançados à mão, se a queda do patrimônio entre venda e reinvestimento incomodar.
- Corretora de cripto: a do Mercado Bitcoin foi adiada, porque a plataforma vai mudar.
- Rico pelo Open Finance: a Pluggy também cobre a corretora. Avaliar no lugar dos arquivos da B3.
- Dinheiro parado na conta do Nubank, que a Pluggy também informa.
- Caixinha padrão para os depósitos novos do Nubank, se indicar um por um incomodar.

## Provedores de mercado
- Preço do passado para ações, FIIs, ETFs e BDRs, sem ajuste por proventos. Até lá, o gráfico depende das Posições de fim de mês importadas.
- Índices do Banco Central (SGS). Câmbio para BRL. Critério de desatualização por classe (ex.: cripto > 1 dia, ações > 3 dias úteis).

## Rentabilidade (adiada por decisão)
- TWR neutralizando fluxos externos; avaliar MWR/TIR; comparar com CDI e IPCA no mesmo período; por carteira, instituição, classe e ativo; fluxos internos vs externos conforme o nível; proventos, taxas, transferências e eventos corporativos.
- Pré-requisitos: histórico confiável de movimentações, avaliações em datas adequadas, fluxos externos identificados, índices históricos, reconciliação consistente.
- Até lá, nenhum número de rentabilidade na interface, fora os do Tesouro Direto (docs/tasks/004-rentabilidade-tesouro.md).
- Tesouro Direto: ganho ao ano, acima da inflação e depois do imposto; juros já recebidos somados ao ganho.

## Precificação de renda fixa
- Curva contratual vs marcação a mercado; metodologias por classe; rendimento automático do RDB pelo CDI.
- Valor líquido do Tesouro, como o do RDB. Hoje o patrimônio soma o RDB já sem imposto com o Tesouro antes do imposto.
- Saldo do RDB antes dos 12 meses que a Pluggy cobre, e o de RDB que não segue o CDI. Os 12 meses são da spec 005 (docs/tasks/005-historico-do-patrimonio.md).

## Reconciliação
- Tela de divergências entre posição calculada e informada; duplicidade entre fontes.

## Telas
- Saldo em conta em outra moeda: mostrar a moeda e o valor original ("USD 1.500,25"). Hoje a linha tem o mesmo nome da de reais e só diz "Sem conversão para BRL". Tratar junto com o câmbio.
- Carteira com todas as posições encerradas diz "ainda não tem posições", enquanto a Visão geral mostra R$ 0,00. Diferenciar os dois casos.
- Visão geral com todas as posições desconsideradas e alguma encerrada mostra R$ 0,00 e o link, em vez de "Todas as posições estão desconsideradas.". Tratar junto com o item anterior.
- Clicar num botão depois que a sessão expira mostra "Não foi possível carregar os dados." em vez de levar ao login. Vale para todos os botões que chamam Server Actions. Nada é gravado.

## Segurança
- Rate limiting persistente de login; backup e recuperação do banco; auditoria de alterações; revisão periódica de segredos.
- Revogação de sessões: hoje só trocando SESSION_SECRET, o que derruba todas. Avaliar revogação individual (ex.: versão de sessão guardada no servidor) se o risco justificar.
- Cabeçalhos HTTP de segurança: bloquear exibição em iframe (CSP `frame-ancestors 'none'` ou `X-Frame-Options: DENY`), `X-Content-Type-Options: nosniff`, `Referrer-Policy`; avaliar CSP completa.
