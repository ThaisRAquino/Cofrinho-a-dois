# Cofrinho a Dois 💜

PWA de controle financeiro para casais: metas de economia (desafio dos quadradinhos), contas fixas com comprovantes, parcelamentos de cartão e gastos do dia a dia com foto da notinha, tudo sincronizado em tempo real entre os dois celulares.

> Em construção, entregue em etapas. Este README será completado com prints (dados fictícios), demonstração e documentação na etapa final.

## Etapa atual: contas e login

- Primeira conta protegida por código secreto; a segunda pessoa entra por link de convite (uso único, 7 dias)
- Senhas com Argon2id, sessão de 30 dias renovada com o uso, recuperação de senha por e-mail, lista de aparelhos conectados
- Perfil com foto recortada no celular, nome e cor
- Tempo real por WebSocket: o que um faz aparece na hora para o outro
- Pedidos com `Idempotency-Key`: reenviar o mesmo pedido nunca duplica
- Backup diário do banco e dos arquivos num bucket separado, com verificação e teste de restauração
- Instalável na tela inicial (PWA)

## Tecnologias

React + TypeScript + Vite (PWA) · Node.js + Fastify + WebSocket · PostgreSQL + Drizzle ORM · Bucket S3 compatível · Vitest e Playwright · Railway

## Rodar localmente

```bash
cp .env.example .env      # ajuste DATABASE_URL e SETUP_CODE
npm install
npm run dev               # API em :3000 e app em :5173
npm test                  # testes (precisa de um Postgres de teste)
```

Publicação: veja [docs/publicar-no-railway.md](docs/publicar-no-railway.md).

## Autora

Thais
