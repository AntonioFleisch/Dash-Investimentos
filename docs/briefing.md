# Briefing para continuar em outra máquina

Para o Claude Code e o Codex que abrirem este projeto sem o histórico das conversas anteriores. Escrito em 2026-12-29, com a `main` em `e64fe5b` (PR #46).

As regras estão em AGENTS.md e CLAUDE.md, e as decisões, em [decisions.md](decisions.md). Este arquivo diz só onde o trabalho parou e o que não aparece no código. O estado envelhece: antes de agir, rode `git fetch` e confira a `main` e as branches no GitHub.

**O repositório é público.** Nada de valores, datas de compra, títulos do usuário, nomes de caixinhas ou motivos pessoais em spec, commit, PR ou neste arquivo.

## Onde o trabalho parou

| Spec | Situação |
| --- | --- |
| 001, esqueleto do app | Na `main` |
| 002, fontes reais (B3, Nubank, preços) | Na `main`. A 002e, Mercado Bitcoin, foi adiada: o usuário vai trocar de plataforma de cripto |
| 003, desconsiderar e caixinhas | 003a e 003b na `main`. Faltam 003c, 003d e 003e, com spec pronta |
| 004, rentabilidade do Tesouro | 004a, 004b e 004c na `main`. A 004d está pela metade |
| 005, histórico do patrimônio | 005a, 005b e 005c na `main`. Faltam 005d e 005e, com spec pronta |

### Ordem do que falta

As tasks de uma mesma onda não têm arquivos em comum e podem andar em paralelo.

| Onda | Tasks | Depende de |
| --- | --- | --- |
| 1 | [003c](tasks/003c-caixinhas-dados.md), [004d](tasks/004d-taxas-tesouro-telas.md) e [005e](tasks/005e-saldo-estimado-telas.md) | As specs das caixinhas (branch `docs/spec-caixinhas`) na `main` |
| 2 | [003d](tasks/003d-caixinhas-sincronizacao.md) e [003e](tasks/003e-caixinhas-tela.md) | 003c na `main` |
| 3 | [005d](tasks/005d-historico-do-nubank.md) | 003d na `main` |

A 005d vem depois da 003d porque calcula o histórico uma vez só e o grava por depósito.

### 004d: continuar, não recomeçar

O Codex parou no limite de uso. O código está escrito e passa em lint e typecheck, mas não foi testado nem revisado, e falta `tests/app/treasury-rate.test.ts`. O rascunho deve estar na branch `task/004d-taxas-tesouro-telas`. Se ela não existir no GitHub, ele ficou no PC de casa: pergunte ao usuário antes de refazer.

Quem continuar confere o que já existe contra a spec, traz a `main` para a branch, escreve os testes e só então abre o PR.

## Banco

- O Neon é o mesmo para todas as máquinas: a branch `dev` serve ao desenvolvimento e aos previews, e a `main` é a produção, com dados reais do usuário.
- As migrations 0000 a 0006 já estão aplicadas nas duas. **Numa máquina nova, não rode `pnpm db:migrate` nem `pnpm db:seed`.** Basta o `.env.local`.
- A próxima é a 0007, da 003c. Ordem: revisar o PR, aplicar na `dev`, conferir, aplicar na `main` do Neon e só então fazer o merge.
- Cada aplicação no Neon precisa de autorização nova do usuário, pela URL direta (sem pooler) e sem mostrar a URL.
- No driver do Neon, `client.end()` pode nunca responder depois de uma queda de conexão. Um script de migration precisa de prazo nesse ponto, senão termina sem erro e sem ter concluído.

## Preparar a máquina

1. Instale o Git e o Node.js 22 (22.13 ou posterior) e rode `corepack enable`.
2. Clone o repositório e rode `pnpm install`.
3. Copie o `.env.local` do PC de casa para a raiz do projeto. O usuário faz isso, por fora do Git. Os nomes das variáveis estão em `.env.example`.
4. Rode `pnpm lint; pnpm typecheck; pnpm test`. Nenhum deles usa banco remoto nem segredos.
5. Rode `pnpm dev` e entre com a senha de `APP_PASSWORD`.

Se faltar memória nos testes, use `pnpm test --maxWorkers=3`.

Cada sessão do Codex usa a própria pasta, dentro de `Dash`, ao lado do repositório principal. Rode na raiz dele, para uma task nova e para uma branch que já existe:

```powershell
git fetch origin
git worktree add ../Dash/dash-003c -b task/003c-caixinhas-dados origin/main
git worktree add ../Dash/dash-004d task/004d-taxas-tesouro-telas
```

## Para o Codex

- Comece pela task indicada pelo usuário e pelos guias que ela cita. Não é preciso ler as specs já concluídas.
- Não use as chaves `PLUGGY_*` nem chame a Pluggy, o Banco Central ou o Neon nos testes. A conferência com dados reais é feita pelo Claude Code, na revisão.
- Antes de parar, inclusive por limite de uso, faça commit e push na branch da task, mesmo incompleta. Sem isso, o trabalho fica preso na máquina.

## Para o Claude Code

- O usuário repassa os prompts ao Codex, avisa quando o PR está pronto, abre os PRs pelo site e faz o merge.
- Ao planejar, desenhe as tasks para o máximo de paralelismo, em ondas, com no máximo uma migration por onda. Informe as ondas e a ordem de merge.
- O usuário não quer avisos do markdownlint no VS Code. Antes de commitar documentos: `npx markdownlint-cli2@0.24.2 "**/*.md" "#node_modules"`.
- Se a sua memória local estiver vazia, avise o usuário: ela fica no PC de casa e tem detalhes que não podem ser publicados.

### O que conferir nas próximas revisões

- **003c:** a migration 0007 e a ordem de aplicação acima.
- **003d:** a seção "Testes existentes que mudam". Dois casos de `tests/connectors/pluggy.test.ts` (saldo nulo e id inválido) hoje passam pelo motivo errado. Confira também a leitura do valor original da Pluggy, que pode vir com 14 casas decimais.
- **003d, aviso ao usuário:** a primeira sincronização depois dela apaga os saldos do Nubank lidos antes. Até a 005d, o gráfico mostra esses dias como parciais. Ela calcula só os fins de mês, e esses dias passam a repetir o último.
- **005d:** a conferência com a conexão real, mostrando só contagens, nunca valores.

## Limites das fontes

- **B3:** o site proíbe coleta automatizada, inclusive por IA. Não consulte o site por ferramenta nem proponha baixar cotações históricas de lá. O usuário exporta os extratos à mão.
- **brapi:** no plano gratuito, serve para a cotação do dia. O histórico pode vir ajustado por proventos.
- **Mercado Bitcoin:** a documentação e o site bloqueiam programas. Não contorne.
- **Pluggy:** o saldo certo do RDB é o líquido, no campo `balance`. A Pluggy não informa a caixinha. O segredo de acesso vence por volta de 2027-06-26, e a sincronização do Nubank para se ele não for renovado.

## Ao trocar de máquina

Antes de sair de uma, faça commit e push de tudo, inclusive das outras worktrees. Na outra, rode `git fetch` e atualize as branches antes de mexer. Atualize "Onde o trabalho parou" quando uma onda terminar.
