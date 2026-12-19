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
  await expect(a.getByRole('button', { name: 'Criar minha conta' })).toBeDisabled();
  await a.getByRole('checkbox').check();
  await a.getByRole('button', { name: 'Criar minha conta' }).click();
  await expect(a.getByText('Ana 💜')).toBeVisible();
  await expect(a.getByText('Sincronizado ao vivo')).toBeVisible();
  // Convite automático para ativar os avisos (aparece sozinho depois de entrar)
  await expect(a.getByRole('dialog')).toBeVisible();
  await a.waitForTimeout(400);
  await shot(a, '02b-convite-avisos');
  await a.getByRole('button', { name: 'Não perguntar mais neste aparelho' }).click();
  await expect(a.getByRole('dialog')).toHaveCount(0);
  await shot(a, '02-inicio');
  await a.getByRole('link', { name: 'Perfil' }).click();
  await a.getByRole('button', { name: 'Gerar link de convite' }).click();
  const link = await a.getByLabel('Link do convite').inputValue();
  await shot(a, '02-perfil-convite');
  await a.getByRole('link', { name: 'Início' }).click();

  const celB = await browser.newContext();
  const b = await celB.newPage();
  await b.goto(link);
  await expect(b.getByText('Ana te convidou')).toBeVisible();
  await shot(b, '03-convite');
  await b.getByLabel('Seu nome').fill('Bruno');
  await b.getByLabel('E-mail').fill('bruno@example.com');
  await b.getByLabel('Crie uma senha').fill('senha-do-bruno-456');
  await b.getByRole('checkbox').check();
  await b.getByRole('button', { name: 'Criar conta e entrar' }).click();
  await b.getByRole('button', { name: 'Agora não' }).click();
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

  // Fechar e abrir o app de novo (nova aba): pede a senha (ou digital) antes de mostrar os dados
  const reaberto = await a.context().newPage();
  await reaberto.goto('/');
  await expect(reaberto.getByText('confirme que é você')).toBeVisible();
  await expect(reaberto.getByText('Ana 💜')).toHaveCount(0);
  await shot(reaberto, '08-bloqueio');
  await reaberto.getByLabel('Sua senha').fill('senha-da-ana-123');
  await reaberto.getByRole('button', { name: 'Desbloquear' }).click();
  await expect(reaberto.getByText('Ana 💜')).toBeVisible();
  await reaberto.close();

  // Tema escuro só para a Ana
  await a.getByRole('link', { name: 'Perfil' }).click();
  await a.getByRole('radio', { name: /Escuro/ }).click();
  await expect(a.locator('html')).toHaveAttribute('data-tema', 'escuro');
  await shot(a, '09-tema-escuro');
  await b.reload();
  await expect(b.locator('html')).toHaveAttribute('data-tema', 'claro');
  await a.getByRole('link', { name: 'Início' }).click();
  await a.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await shot(a, '10-rodape');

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
