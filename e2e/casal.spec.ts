import { test, expect, type Page } from '@playwright/test';

// Fluxo completo da etapa 2 com dois "celulares" ao mesmo tempo, só com dados fictícios.
// Requer um servidor com banco vazio e SETUP_CODE=dev-setup.
const shots = process.env.SHOTS_DIR;
const shot = (p: Page, name: string) => (shots ? p.screenshot({ path: `${shots}/${name}.png` }) : Promise.resolve());

test('primeira conta, convite, perfil e tempo real entre dois celulares', async ({ browser }) => {
  const celA = await browser.newContext();
  const a = await celA.newPage();
  await a.goto('/');
  await expect(a).toHaveURL(/primeiro-acesso/);
  await shot(a, '01-primeiro-acesso');
  await a.getByLabel('Seu nome').fill('Ana');
  await a.getByLabel('E-mail').fill('ana@example.com');
  await a.getByLabel('Senha').fill('senha-da-ana-123');
  await a.getByLabel('Código de criação').fill('dev-setup');
  await a.getByRole('button', { name: 'Criar minha conta' }).click();
  await expect(a.getByText('Ana 💜')).toBeVisible();
  await expect(a.getByText('Sincronizado ao vivo')).toBeVisible();
  await a.getByRole('button', { name: 'Gerar link de convite' }).click();
  const link = await a.getByLabel('Link do convite').inputValue();
  await shot(a, '02-inicio-convite');

  const celB = await browser.newContext();
  const b = await celB.newPage();
  await b.goto(link);
  await expect(b.getByText('Ana te convidou')).toBeVisible();
  await shot(b, '03-convite');
  await b.getByLabel('Seu nome').fill('Bruno');
  await b.getByLabel('E-mail').fill('bruno@example.com');
  await b.getByLabel('Crie uma senha').fill('senha-do-bruno-456');
  await b.getByRole('button', { name: 'Criar conta e entrar' }).click();
  await expect(b.getByText('Bruno 💜')).toBeVisible();

  // A vê que B entrou, sem recarregar
  await expect(a.getByText('estão conectados')).toBeVisible({ timeout: 10_000 });
  await expect(a.getByText('entrou no cofrinho do casal')).toBeVisible();
  await shot(a, '04-casal-conectado');

  // B muda o nome; aparece no celular de A na hora
  await b.getByRole('link', { name: 'Perfil' }).click();
  await b.getByLabel('Nome que aparece').fill('Bruninho');
  await b.getByRole('button', { name: 'Azul-céu' }).click();
  await b.getByRole('button', { name: 'Salvar', exact: true }).click();
  await expect(b.getByText('Perfil salvo!')).toBeVisible();
  await shot(b, '05-perfil');
  await expect(a.getByText('Bruninho atualizou o perfil')).toBeVisible({ timeout: 10_000 });
  await expect(a.locator('section', { hasText: 'estão conectados' }).getByText('Bruninho')).toBeVisible();
  await shot(a, '06-tempo-real');

  // Sessão continua depois de fechar e abrir o app
  await a.reload();
  await expect(a.getByText('Ana 💜')).toBeVisible();

  // Sair e entrar de novo
  await a.getByRole('link', { name: 'Perfil' }).click();
  await a.getByRole('button', { name: 'Sair desta conta' }).click();
  await expect(a).toHaveURL(/entrar/);
  await a.getByLabel('E-mail').fill('ana@example.com');
  await a.getByLabel('Senha').fill('senha-errada-000');
  await a.getByRole('button', { name: 'Entrar' }).click();
  await expect(a.getByText('E-mail ou senha incorretos.')).toBeVisible();
  await shot(a, '07-login-erro');
  await a.getByLabel('Senha').fill('senha-da-ana-123');
  await a.getByRole('button', { name: 'Entrar' }).click();
  await expect(a.getByText('Ana 💜')).toBeVisible();
});
