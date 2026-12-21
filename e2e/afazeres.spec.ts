import { test, expect, type BrowserContext, type Page } from '@playwright/test';

// Afazeres da casa com dois "celulares" ao mesmo tempo, só com dados fictícios.
// Requer um servidor com banco vazio (separado do casal.spec.ts) e SETUP_CODE=dev-setup.
const shots = process.env.SHOTS_DIR;
const shot = (p: Page, name: string) => (shots ? p.screenshot({ path: `${shots}/${name}.png`, fullPage: true }) : Promise.resolve());

async function entrar(ctx: BrowserContext, data: { password: string; [k: string]: string }) {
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

test('criar, ticar, ver quem fez, editar, pausar e apagar', async ({ browser }) => {
  const celA = await browser.newContext();
  const celB = await browser.newContext();
  const a = await entrar(celA, { displayName: 'Ana', email: 'ana@example.com', password: 'senha-da-ana-123', setupCode: 'dev-setup' });
  const convite = (await (await celA.request.post('/api/couple/invites', { data: {} })).json()).code;
  const b = await entrar(celB, { displayName: 'Bruno', email: 'bruno@example.com', password: 'senha-do-bruno-456', inviteToken: convite });
  await a.reload();

  await a.getByRole('navigation', { name: 'Menu principal' }).getByRole('link', { name: 'Agenda' }).click();
  await b.goto('/afazeres'); // endereço antigo continua valendo
  await shot(a, 'a1-vazio');
  const nova = async (sugestao: string, quem: string) => {
    await a.getByRole('button', { name: '+ Novo' }).click();
    await a.getByRole('radio', { name: 'Tarefa da casa' }).click();
    await a.getByRole('button', { name: sugestao }).click();
    await a.getByRole('radiogroup', { name: 'Responsável' }).getByRole('radio', { name: quem }).click();
    if (sugestao === 'Lavar roupas') await shot(a, 'a2-nova');
    await a.getByRole('button', { name: 'Salvar tarefa' }).click();
    await expect(a.getByRole('dialog')).toHaveCount(0);
  };
  await nova('Lavar a louça', 'Eu');
  await nova('Tirar o lixo', 'Bruno');
  await nova('Arrumar a cama', 'Nós dois');
  await nova('Lavar roupas', 'Bruno');

  // Bruno faz a tarefa da Ana; aparece na hora no celular dela, com nome e horário
  await b.getByRole('button', { name: 'Marcar "Lavar a louça" como feita' }).click();
  await expect(b.getByText(/Feito por você às \d+h/)).toBeVisible();
  await expect(a.getByText(/Feito por Bruno às \d+h/)).toBeVisible({ timeout: 10_000 });
  await a.getByRole('button', { name: 'Marcar "Arrumar a cama" como feita' }).click();
  await expect(a.getByText(/Feito por você às/)).toBeVisible();
  await a.waitForTimeout(3800); // o aviso "Feito!" some
  await shot(a, 'a3-hoje');

  // Só quem marcou desfaz
  await a.getByRole('button', { name: 'Lavar a louça: feita' }).click();
  await expect(a.getByText('Só quem marcou pode desfazer')).toBeVisible();
  b.once('dialog', (d) => d.accept());
  await b.getByRole('button', { name: 'Lavar a louça: feita' }).click();
  await expect(b.getByRole('button', { name: 'Marcar "Lavar a louça" como feita' })).toBeVisible();
  await b.getByRole('button', { name: 'Marcar "Lavar a louça" como feita' }).click();

  await a.getByRole('tab', { name: 'Semana' }).click();
  await expect(a.getByRole('region', { name: /^Domingo/ })).toBeVisible();
  await a.waitForTimeout(3800);
  await shot(a, 'a4-semana');
  await a.getByRole('button', { name: 'Próxima semana' }).click();
  await expect(a.getByRole('region', { name: /^Terça/ }).getByText('Lavar roupas')).toBeVisible();

  await a.getByRole('tab', { name: 'Tarefas' }).click();
  await shot(a, 'a5-tarefas');
  await a.getByRole('button', { name: /Lavar a louça/ }).click();
  await expect(a.getByText(/^Bruno às/)).toBeVisible();
  await shot(a, 'a6-editar');
  await a.getByLabel('Tarefa', { exact: true }).fill('Louça e pia');
  await a.getByRole('button', { name: 'Salvar tarefa' }).click();
  await a.getByRole('button', { name: /Louça e pia/ }).click();
  await a.getByRole('button', { name: 'Pausar' }).click();
  await expect(a.getByRole('heading', { name: 'Pausadas' })).toBeVisible();
  await a.getByRole('button', { name: /Louça e pia/ }).click();
  a.once('dialog', (d) => d.accept());
  await a.getByRole('button', { name: 'Apagar' }).click();
  await expect(a.getByText('Louça e pia')).toHaveCount(0);
  // Mesmo apagada, o que foi feito hoje continua, com o nome da época
  await a.getByRole('tab', { name: 'Hoje' }).click();
  await expect(a.getByText('Lavar a louça')).toBeVisible();

  await a.getByRole('link', { name: 'Início' }).click();
  await expect(a.getByRole('heading', { name: 'Tarefas de hoje' })).toBeVisible();
  // Tarefa da semana que cai hoje aparece em destaque, e dá para ticar ali mesmo
  const hoje = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Sao_Paulo' })).getDay();
  await celB.request.post('/api/chores', { data: { title: 'Limpar a casa', kind: 'semanal', weekdays: [hoje] } });
  await celA.request.post('/api/bills', { data: { name: 'Conta de luz', amountCents: 18000, dueDay: 31, shared: true } });
  await celA.request.post('/api/bills', { data: { name: 'Internet', amountCents: 12000, dueDay: 28, shared: true } });
  await expect(a.getByText(/é dia de/)).toBeVisible({ timeout: 10_000 });
  await expect(a.getByText('Conta de luz')).toBeVisible({ timeout: 10_000 });
  await a.waitForTimeout(3800);
  await shot(a, 'a7-inicio');
  // Cada um escolhe os horários dos avisos
  await a.getByRole('button', { name: /Avisos às 9h, 14h e 20h/ }).click();
  await a.getByRole('button', { name: '20h', exact: true }).click();
  await a.getByRole('button', { name: '19h', exact: true }).click();
  await a.getByRole('button', { name: 'Salvar', exact: true }).click();
  await expect(a.getByRole('button', { name: /Avisos às 9h, 14h e 19h/ })).toBeVisible();
  await a.getByRole('button', { name: 'Marcar "Limpar a casa" como feita' }).click();
  await expect(a.getByText(/é dia de/)).toHaveCount(0);
  await a.getByRole('navigation', { name: 'Menu principal' }).getByRole('link', { name: 'Finanças' }).click();
  await expect(a.getByRole('heading', { name: /Saldo de/ })).toBeVisible();
  await shot(a, 'a8-financas');
  await a.goto('/perfil/atualizacoes');
  await expect(a.getByText(/fez a tarefa Lavar a louça/).first()).toBeVisible();
});
