# Cofrinho a Dois 💜

App para o casal cuidar do dinheiro, da agenda e da casa no mesmo lugar. O que uma pessoa marca aparece na hora no celular da outra.

![Quatro telas do app: Início, Finanças, Metas e o modo claro](docs/imagens/capa.png)

> As telas usam um casal inventado (Ana e Bruno) e valores fictícios.

## O que dá para fazer

### Agenda e casa

- **Agenda:** compromissos por dia, semana ou mês, com repetição, local e lembrete no celular.
- **Tarefas da casa:** de todo dia ou da semana, com responsável e registro de quem fez.
- **Lista de compras:** os dois montam e riscam juntos. Ao concluir, a compra pode virar um gasto, sem lançar duas vezes.
- **Contas na agenda:** cada conta aparece no dia do vencimento.

![Quatro telas da Agenda: Hoje, Semana, Mês e Compras](docs/imagens/agenda.png)

### Finanças

- **Resumo do mês:** entradas, saídas, saldo e para onde foi o dinheiro.
- **Contas:** vencimento, comprovante e aviso antes de vencer.
- **Parcelas:** em qual parcela vocês estão, quando acaba e a previsão das próximas faturas.
- **Gastos:** por pessoa, período e forma de pagamento, com foto da notinha. Compra no crédito só conta pela fatura.
- **Assinaturas:** aviso antes da cobrança, sem somar de novo o que já passa no cartão.

![Quatro telas de Finanças: Contas, Parcelas, Gastos e Assinaturas](docs/imagens/financas.png)

### Metas e temas

- **Metas em quadradinhos:** cada quadradinho é um valor guardado, e a cor mostra quem marcou.
- **Tema por pessoa:** uma usa o modo escuro e a outra o claro, se quiserem.

![Metas e quadradinhos no modo escuro e no modo claro](docs/imagens/temas.png)

### Chibis e recompensas

Cada pessoa tem um bonequinho animado, o chibi, que fica no lugar da foto de perfil e reage ao que acontece no app.

- **Moedinhas:** tarefas da casa, compromissos e compras concluídos rendem moedinhas para quem fez. O casal escolhe quanto vale cada coisa.
- **Lojinha:** roupas, acessórios, cores, fundos e molduras, com itens raros. Dá para provar antes de comprar.
- **Guarda-roupa:** o que foi comprado fica guardado para trocar quando quiser.
- **Nosso mês:** mostra quanto cada um cuidou da casa. A contagem recomeça todo mês, e as moedinhas continuam.

![Quatro telas dos chibis: Início, guarda-roupa, lojinha e Nosso mês](docs/imagens/chibis.png)

> Estes bonequinhos foram inventados só para esta página. No app, os desenhos do casal são particulares e não ficam no código.

## Segurança e privacidade

- A primeira conta exige um código secreto, e a segunda pessoa entra por convite de uso único.
- O app bloqueia ao abrir e depois de um tempo parado. Para voltar, digital ou senha.
- Cada pessoa pode manter lançamentos só para si.
- As senhas são guardadas com Argon2id, e há backup diário com teste de restauração.
- Um assistente externo pode usar a [API](docs/assistente.md) com uma chave revogável, que não permite apagar nada.

## Tecnologias

| Parte | O que usa |
| --- | --- |
| App (PWA) | React, TypeScript e Vite |
| Servidor | Node.js, Fastify e WebSocket |
| Dados | PostgreSQL, Drizzle ORM e bucket compatível com S3 |
| Testes | Vitest e Playwright |
| Hospedagem | Railway |

## Rodar no computador

Precisa de Node.js 22 ou mais novo e de um PostgreSQL.

```bash
cp .env.example .env      # ajuste DATABASE_URL e SETUP_CODE
npm install
npm run dev               # API em :3000 e app em :5173
npm test                  # testes (precisa de um Postgres de teste)
```

Para publicar, veja [docs/publicar-no-railway.md](docs/publicar-no-railway.md). O histórico está em [docs/versoes.md](docs/versoes.md).

## Autora

Desenvolvido e projetado por **Thais R. Aquino**.
