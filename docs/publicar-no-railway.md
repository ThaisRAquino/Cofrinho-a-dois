# Publicar no Railway

Guia para publicar o Cofrinho a Dois como um **projeto novo e separado** numa conta Railway (plano Hobby).

## 1. Criar o projeto

1. No painel do Railway, **New Project → Deploy from GitHub repo** e escolha este repositório.
   Se o repositório não aparecer, clique em *Configure GitHub App* e libere o acesso a ele.
2. O Railway detecta o `Dockerfile` e o `railway.json` sozinho. A primeira publicação vai falhar por falta de variáveis; tudo bem.

## 2. Banco e arquivos (persistentes)

No mesmo projeto, clique em **+ Create**:

1. **Database → PostgreSQL** (fica num volume persistente).
2. **Bucket** com o nome `arquivos` (comprovantes, notinhas, fotos de perfil).
3. **Bucket** com o nome `backups` (só para os backups diários).

Nada é gravado no disco do servidor do app: publicar uma versão nova não apaga dados nem arquivos.

## 3. Variáveis do app

No serviço do app, aba **Variables → Raw Editor**, cole e ajuste:

```
NODE_ENV=production
APP_URL=https://SEU-DOMINIO.up.railway.app
DATABASE_URL=${{Postgres.DATABASE_URL}}
SETUP_CODE=troque-por-um-codigo-secreto-longo

STORAGE_ENDPOINT=${{arquivos.ENDPOINT}}
STORAGE_REGION=${{arquivos.REGION}}
STORAGE_BUCKET=${{arquivos.BUCKET}}
STORAGE_ACCESS_KEY_ID=${{arquivos.ACCESS_KEY_ID}}
STORAGE_SECRET_ACCESS_KEY=${{arquivos.SECRET_ACCESS_KEY}}

BACKUP_ENDPOINT=${{backups.ENDPOINT}}
BACKUP_REGION=${{backups.REGION}}
BACKUP_BUCKET=${{backups.BUCKET}}
BACKUP_ACCESS_KEY_ID=${{backups.ACCESS_KEY_ID}}
BACKUP_SECRET_ACCESS_KEY=${{backups.SECRET_ACCESS_KEY}}
BACKUP_HOUR=3
```

`SETUP_CODE` é pedido só para criar a primeira conta. Depois disso, novas contas só entram por link de convite.

E-mail (Brevo), usado nos avisos de segurança e no resumo da manhã: `BREVO_API_KEY`, `EMAIL_FROM`, `EMAIL_FROM_NAME`. Sem isso, os e-mails só aparecem no log.

## 4. Endereço

Serviço do app → **Settings → Networking → Generate Domain**. Copie o endereço para `APP_URL` (com `https://`).

## 5. Alerta de consumo

Workspace → **Usage → Set Usage Limits**: alerta por e-mail (soft limit) em US$ 5, que é o uso incluído no Hobby somando todos os projetos. Limite máximo (hard limit) é opcional e desliga todos os serviços da conta quando atingido.

## 6. Backup e teste de restauração

O backup roda sozinho todo dia depois de `BACKUP_HOUR` (horário de São Paulo). Para rodar na hora e testar a restauração, no serviço do app use o terminal do Railway (ou `railway run`):

```
npm run backup:now
npm run restore:test
```

O teste de restauração cria um banco temporário no mesmo Postgres, restaura o backup mais recente, compara as tabelas e os arquivos e apaga o temporário. Não mexe nos dados de verdade.

Restauração real (emergência): `npm run restore -- db/AAAA-MM-DD.dump --confirmo`.
