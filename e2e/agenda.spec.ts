import { test, expect, type BrowserContext, type Page } from '@playwright/test';

// Agenda com dois "celulares" ao mesmo tempo, só com dados fictícios.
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

test('criar, concluir, repetir, mudar só um dia, filtrar e esconder', async ({ browser }) => {
  const celA = await browser.newContext();
  const celB = await browser.newContext();
  const a = await entrar(celA, { displayName: 'Ana', email: 'ana@example.com', password: 'senha-da-ana-123', setupCode: 'dev-setup' });
  const convite = (await (await celA.request.post('/api/couple/invites', { data: {} })).json()).code;
  const b = await entrar(celB, { displayName: 'Bruno', email: 'bruno@example.com', password: 'senha-do-bruno-456', inviteToken: convite });
  await a.reload();
  await a.getByRole('navigation', { name: 'Menu principal' }).getByRole('link', { name: 'Agenda' }).click();
  await b.goto('/agenda');

  const novo = async (titulo: string, quem: string, extra: () => Promise<void> = async () => {}) => {
    await a.getByRole('button', { name: '+ Novo' }).click();
    await a.getByLabel('Compromisso', { exact: true }).fill(titulo);
    await a.getByRole('radiogroup', { name: 'De quem é' }).getByRole('radio', { name: quem }).click();
    await extra();
    await a.getByRole('button', { name: 'Salvar compromisso' }).click();
    if (titulo === 'Mercado') await a.getByRole('dialog', { name: 'Editar compromisso' }).getByRole('button', { name: 'Fechar' }).click(); // compras abre a lista
    await expect(a.getByRole('dialog')).toHaveCount(0);
  };
  await novo('Mercado', 'Nós dois', async () => {
    await a.getByRole('radio', { name: 'Compras' }).click();
    await a.getByLabel('Começa').fill('09:30');
  });
  await novo('Consulta', 'Bruno', async () => {
    await a.getByLabel('Começa').fill('14:00');
    await a.getByLabel('Termina').fill('15:00');
    await a.getByRole('radio', { name: '15 min antes' }).click();
    await expect(a.getByText('Chega só para Bruno.')).toBeVisible();
  });
  await novo('Surpresa', 'Eu', async () => {
    await a.getByText('Só eu vejo').click();
  });

  // Chega no outro celular, em ordem de hora, sem o que é só da Ana
  await expect(b.getByRole('button', { name: /^Concluir/ })).toHaveCount(2, { timeout: 10_000 });
  await expect(b.getByText('14h às 15h')).toBeVisible();
  await expect(b.getByText('Surpresa')).toHaveCount(0);
  await b.getByRole('button', { name: 'Concluir "Mercado"' }).click();
  await expect(a.getByText(/Feito por Bruno às/)).toBeVisible({ timeout: 10_000 });
  await a.getByRole('button', { name: 'Mercado: concluído' }).click();
  await expect(a.getByText('Só quem marcou pode desfazer')).toBeVisible();

  // Filtros
  await a.getByRole('radio', { name: 'De Bruno' }).click();
  await expect(a.getByText('Consulta')).toBeVisible();
  await expect(a.getByText('Mercado')).toHaveCount(0);
  await a.getByRole('radio', { name: 'Todos' }).click();

  // Repetido: mudar só um dia
  await novo('Aula', 'Eu', async () => {
    await a.getByRole('radio', { name: 'Toda semana' }).click();
  });
  await a.getByRole('tab', { name: 'Semana' }).click();
  await a.getByRole('button', { name: 'Próxima semana' }).click();
  await a.getByRole('button', { name: /Aula/ }).last().click();
  await a.getByLabel('Compromisso', { exact: true }).fill('Prova');
  await a.getByRole('button', { name: 'Salvar compromisso' }).click();
  await a.getByRole('button', { name: 'Só este dia' }).click();
  await expect(a.getByText('Prova')).toBeVisible();
  await expect(a.getByText('Aula')).toHaveCount(0);
  await a.getByRole('button', { name: 'Próxima semana' }).click();
  await expect(a.getByText('Aula')).toBeVisible();

  // Apagar este e os próximos
  await a.getByRole('button', { name: /Aula/ }).last().click();
  await a.getByRole('button', { name: 'Apagar' }).click();
  await a.getByRole('button', { name: 'Este e os próximos' }).click();
  await expect(a.getByText('Aula')).toHaveCount(0);

  // Mês: tocar num dia e criar nele
  await a.getByRole('tab', { name: 'Mês' }).click();
  await a.getByRole('button', { name: 'Próximo mês' }).click();
  await a.getByRole('group', { name: 'Dias do mês' }).getByRole('button', { name: /^15\// }).click();
  await a.getByRole('button', { name: '+ neste dia' }).click();
  await a.getByLabel('Compromisso', { exact: true }).fill('Cinema');
  await a.getByRole('radio', { name: 'Lazer' }).click();
  await a.getByRole('button', { name: 'Salvar compromisso' }).click();
  await expect(a.getByRole('region', { name: /15\// }).getByText('Cinema')).toBeVisible();
  await expect(a.getByRole('button', { name: /^15\/.*1 compromisso/ })).toBeVisible();

  const hojeISO = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
  // Conta e assinatura no dia delas; tocar abre em Finanças
  const dia = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Sao_Paulo', day: 'numeric' }).format(new Date()));
  await celB.request.post('/api/bills', { data: { name: 'Conta de luz', amountCents: 18000, dueDay: dia, shared: true } });
  await celB.request.post('/api/subscriptions', { data: { name: 'Filmes', amountCents: 3990, chargeDay: dia, paymentMethod: 'pix', shared: true } });
  await a.getByRole('tab', { name: 'Hoje' }).click();
  const contas = a.getByRole('region', { name: 'Contas de hoje' });
  await expect(contas.getByText('Vence hoje')).toBeVisible({ timeout: 10_000 });
  await contas.getByRole('link', { name: /Filmes/ }).click();
  await expect(a.getByRole('dialog', { name: 'Filmes' })).toBeVisible();
  await a.goBack();
  await contas.getByRole('link', { name: /Conta de luz/ }).click();
  await expect(a.getByRole('dialog', { name: 'Conta de luz' })).toBeVisible();
  await a.getByRole('dialog').getByRole('button', { name: 'Fechar' }).click();

  await a.getByRole('navigation', { name: 'Menu principal' }).getByRole('link', { name: 'Início' }).click();
  await expect(a.getByRole('heading', { name: 'Hoje na agenda' })).toBeVisible();

  // Avisos: resumo da manhã e silêncio de cada um
  const itens = (await (await celA.request.get(`/api/agenda?from=${hojeISO}&to=${hojeISO}`)).json()).items;
  expect(itens.find((i: { title: string }) => i.title === 'Consulta').remind).toBe(15);
  await a.goto('/perfil');
  await a.getByRole('button', { name: 'Escolher avisos e horários' }).click();
  const avisos = a.getByRole('dialog', { name: 'Meus avisos' });
  await avisos.getByText('Resumo da manhã').click();
  await avisos.getByLabel('Das', { exact: true }).selectOption('20');
  await avisos.getByRole('button', { name: 'Salvar' }).click();
  await expect(avisos).toHaveCount(0);
  expect(await (await celA.request.get('/api/notify/settings')).json()).toMatchObject({ choreHours: [9, 14], quietFrom: 20, quietTo: 7, morningHour: 8 });
  expect(await (await celB.request.get('/api/notify/settings')).json()).toMatchObject({ choreHours: [9, 14, 20], quietFrom: 22, morningHour: null });
});
