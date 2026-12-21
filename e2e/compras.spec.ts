import { test, expect, type BrowserContext, type Page } from '@playwright/test';

// Lista de compras com dois "celulares" ao mesmo tempo, só com dados fictícios.
// Requer um servidor com banco vazio (separado dos outros specs) e SETUP_CODE=dev-setup.
async function entrar(ctx: BrowserContext, data: { password: string; [k: string]: string }): Promise<Page> {
  const r = await ctx.request.post('/api/auth/register', { data: { acceptTerms: true, ...data } });
  expect(r.status(), await r.text()).toBe(201);
  const p = await ctx.newPage();
  await p.goto('/');
  await p.getByLabel('Sua senha').fill(data.password);
  await p.getByRole('button', { name: 'Desbloquear' }).click();
  await p.getByRole('button', { name: 'Não perguntar mais neste aparelho' }).click();
  return p;
}

test.use({ actionTimeout: 8000 });

test('montar a lista, riscar, concluir e lançar o valor uma vez só', async ({ browser }) => {
  const celA = await browser.newContext();
  const celB = await browser.newContext();
  const a = await entrar(celA, { displayName: 'Ana', email: 'ana@example.com', password: 'senha-da-ana-123', setupCode: 'dev-setup' });
  const convite = (await (await celA.request.post('/api/couple/invites', { data: {} })).json()).code;
  const b = await entrar(celB, { displayName: 'Bruno', email: 'bruno@example.com', password: 'senha-do-bruno-456', inviteToken: convite });
  await a.reload();
  await a.getByRole('navigation', { name: 'Menu principal' }).getByRole('link', { name: 'Agenda' }).click();
  await a.getByRole('tab', { name: 'Compras' }).click();
  await b.goto('/agenda?aba=compras');

  const add = async (p: Page, nome: string, qtd = '') => {
    await p.getByLabel('Item', { exact: true }).fill(nome);
    await p.getByLabel('Quantidade', { exact: true }).fill(qtd);
    await p.getByRole('button', { name: 'Adicionar' }).click();
    await expect(p.getByLabel('Item', { exact: true })).toHaveValue('');
  };
  await add(a, 'Leite', '2 caixas');
  await add(a, 'Sabão');
  await add(b, 'leite');
  await expect(b.getByText('Esse item já está na lista.')).toBeVisible();
  await b.getByRole('button', { name: 'Comprei "Leite"' }).click();
  await expect(a.getByText('Comprado por Bruno')).toBeVisible({ timeout: 10_000 });

  // Conclui e lança: o gasto já vem preenchido
  await b.getByRole('button', { name: 'Concluir compra' }).click();
  await b.getByRole('button', { name: 'Lançar em Gastos' }).click();
  await expect(b.getByLabel('O que foi')).toHaveValue('Compras da casa');
  await b.getByLabel('Valor', { exact: true }).fill('45,90');
  await b.getByRole('button', { name: 'Lançar gasto' }).click();
  await expect(b.getByRole('dialog')).toHaveCount(0);
  await expect(a.getByText('R$ 45,90')).toBeVisible({ timeout: 10_000 });
  await expect(a.getByRole('button', { name: 'Lançar valor' })).toHaveCount(0);

  // Compra marcada na agenda: a lista abre ao criar
  await a.getByRole('tab', { name: 'Hoje' }).click();
  await expect(a.getByRole('link', { name: /Falta comprar.*Sabão/ })).toBeVisible();
  await a.getByRole('button', { name: '+ Novo' }).click();
  await a.getByLabel('Compromisso', { exact: true }).fill('Feira');
  await a.getByRole('radio', { name: 'Compras' }).click();
  await a.getByRole('button', { name: 'Salvar compromisso' }).click();
  const folha = a.getByRole('dialog', { name: 'Editar compromisso' });
  await add(a, 'Banana', '1 dúzia');
  await add(a, 'Alface');
  await folha.getByRole('button', { name: 'Comprei "Banana"' }).click();
  await folha.getByRole('button', { name: 'Fechar' }).click();
  await expect(a.getByText(/falta comprar 1/)).toBeVisible();

  // Já estava em Gastos: aponta o gasto, sem lançar de novo
  await celA.request.post('/api/expenses', { data: { description: 'Feira de hoje', amountCents: 3000, category: 'mercado', paymentMethod: 'pix', shared: true } });
  await a.getByRole('button', { name: 'Concluir "Feira"' }).click();
  await expect(a.getByRole('dialog', { name: 'Quanto deu a compra?' })).toBeVisible();
  await a.getByRole('button', { name: 'Feira de hoje' }).click({ timeout: 10_000 });
  await expect(a.getByRole('dialog')).toHaveCount(0);
  const gastos = (await (await celA.request.get('/api/expenses')).json()).items;
  expect(gastos).toHaveLength(2);

  // O que faltou voltou para a lista da casa
  await a.getByRole('tab', { name: 'Compras' }).click();
  await expect(a.getByRole('region', { name: 'Compras da casa' }).getByText('Alface')).toBeVisible();
  await a.getByRole('navigation', { name: 'Menu principal' }).getByRole('link', { name: 'Início' }).click();
  await expect(a.getByText('Faltam 2 itens')).toBeVisible();
});
