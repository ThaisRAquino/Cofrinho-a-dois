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
  await shot(a, '04-casal-conectado');

  // B muda o nome; aparece no celular de A na hora
  await b.getByRole('link', { name: 'Perfil' }).click();
  await b.getByLabel('Nome que aparece').fill('Bruninho');
  await b.getByRole('button', { name: 'Azul-céu' }).click();
  await b.getByRole('button', { name: 'Salvar', exact: true }).click();
  await expect(b.getByText('Perfil salvo!')).toBeVisible();
  await shot(b, '05-perfil');
  await expect(a.locator('section', { hasText: 'estão conectados' }).getByText('Bruninho')).toBeVisible({ timeout: 10_000 });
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

  // ---------- Módulos: contas, gastos, metas, entradas, painel ----------
  // Ana cadastra uma conta do casal; Bruninho vê na hora
  await a.getByRole('link', { name: 'Contas' }).first().click();
  await a.getByRole('button', { name: '+ Nova conta' }).click();
  await a.getByLabel('Nome da conta').fill('Aluguel');
  await a.getByLabel('Valor').fill('1500,00');
  await a.getByLabel('Vence todo dia').fill('28');
  await a.getByRole('radio', { name: /Nós dois/ }).click();
  await a.getByRole('button', { name: 'Cadastrar conta' }).click();
  await expect(a.getByText('Conta cadastrada.')).toBeVisible();
  await b.goto('/contas');
  await expect(b.getByRole('button', { name: /Aluguel/ })).toBeVisible();
  await a.getByRole('button', { name: '+ Nova conta' }).click();
  await a.getByLabel('Nome da conta').fill('Internet');
  await a.getByLabel('Valor').fill('120');
  await a.getByLabel('Vence todo dia').fill('1');
  await a.getByRole('button', { name: 'Cadastrar conta' }).click();
  await expect(a.getByText('Conta cadastrada.')).toBeVisible();
  await shot(a, '11-contas');
  await a.getByRole('button', { name: /Aluguel/ }).click();
  await shot(a, '12-conta-detalhe');
  await a.getByRole('button', { name: '✓ Marcar como paga' }).click();
  await expect(a.getByText('Conta marcada como paga.')).toBeVisible();
  await a.getByRole('button', { name: 'Fechar' }).click();
  await expect(b.locator('.item.paga', { hasText: 'Aluguel' })).toBeVisible({ timeout: 10_000 });

  // Lembrete dia 5 e 20
  await a.goto('/lembretes');
  await a.getByRole('button', { name: '+ Novo' }).click();
  await shot(a, '13-lembrete');
  await a.getByRole('button', { name: 'Salvar lembrete' }).click();
  await expect(a.getByText('Todo dia 5 e 20, às 9h')).toBeVisible();

  // Entrada (salário) e gastos
  await a.goto('/entradas');
  await a.getByRole('button', { name: '+ Entrada' }).click();
  await a.getByLabel('Valor').fill('4000');
  await a.getByRole('button', { name: 'Lançar entrada' }).click();
  await expect(a.getByText('Entrada lançada.')).toBeVisible();
  await a.getByRole('link', { name: /Gastos/ }).first().click();
  await a.getByRole('button', { name: '+ Gasto' }).click();
  await a.getByLabel('Valor').fill('350,90');
  await a.getByLabel('O que foi').fill('Mercado do mês');
  await shot(a, '14-novo-gasto');
  await a.getByRole('button', { name: 'Lançar gasto' }).click();
  await expect(a.getByText('Gasto lançado.')).toBeVisible();
  // Cartão + compra no crédito em 3x
  await a.getByRole('button', { name: '+ Gasto' }).click();
  await a.getByLabel('Valor').fill('900');
  await a.getByLabel('O que foi').fill('Tênis');
  await a.getByRole('radio', { name: 'Crédito' }).click();
  await a.getByRole('button', { name: 'Cadastrar cartão' }).click();
  await a.getByLabel('Nome do cartão').fill('Roxinho');
  await a.getByLabel('Fecha dia').fill('25');
  await a.getByLabel('Vence dia').fill('5');
  await a.getByRole('button', { name: 'Salvar', exact: true }).click();
  await expect(a.getByLabel('Cartão', { exact: true })).toBeVisible();
  await a.getByLabel('Parcelas').selectOption('3');
  await a.getByRole('button', { name: 'Lançar gasto' }).click();
  await expect(a.getByText('Gasto lançado.')).toBeVisible();
  await shot(a, '15-gastos');

  // Compra parcelada antiga: parcela 8 de 10
  await a.goto('/parcelas');
  await a.getByRole('button', { name: '+ Parcelado' }).click();
  await a.getByLabel('O que foi comprado').fill('Geladeira');
  await a.getByLabel('Parcela', { exact: true }).fill('250');
  await a.getByLabel('Qual parcela vem na fatura deste mês?').fill('8');
  await a.getByRole('button', { name: 'Lançar compra' }).click();
  await expect(a.getByText('Compra parcelada lançada.')).toBeVisible();
  // Parcela em carnê (sem cartão)
  await a.getByRole('button', { name: '+ Parcelado' }).click();
  await a.getByLabel('Onde é pago').selectOption('+novo');
  await a.getByLabel('Nome (loja ou carnê)').fill('Carnê do armário');
  await a.getByLabel('Vence dia').fill('15');
  await a.getByRole('button', { name: 'Salvar', exact: true }).click();
  await expect(a.getByText('Cadastrado.', { exact: true })).toBeVisible();
  await a.getByLabel('Onde é pago').selectOption({ label: '🧾 Carnê do armário' });
  await a.getByLabel('O que foi comprado').fill('Armário');
  await a.getByLabel('Parcela', { exact: true }).fill('180');
  await a.getByLabel('Nº de parcelas').fill('12');
  await a.getByLabel('Qual parcela vem na fatura deste mês?').fill('5');
  await a.getByRole('button', { name: 'Lançar compra' }).click();
  await expect(a.getByText('Compra parcelada lançada.')).toBeVisible();
  await a.getByRole('tab', { name: 'Parcelas' }).click();
  await expect(a.locator('.item', { hasText: 'Geladeira' }).getByText('faltam 3 parcelas')).toBeVisible();
  await expect(a.locator('.item', { hasText: 'Armário' }).getByText('faltam 8 parcelas')).toBeVisible();
  // Conta fixa com o mesmo nome do carnê: pagar a conta dá baixa na parcela
  await a.goto('/contas');
  await a.getByRole('button', { name: '+ Nova conta' }).click();
  await a.getByLabel('Nome da conta').fill('Carnê do armário');
  await a.getByLabel('Valor').fill('180');
  await a.getByLabel('Vence todo dia').fill('15');
  await expect(a.getByText('Pagar esta conta dá baixa em "Carnê do armário"')).toBeVisible();
  await a.getByRole('button', { name: 'Cadastrar conta' }).click();
  await a.getByRole('button', { name: /Carnê do armário/ }).click();
  await a.getByRole('button', { name: '✓ Marcar como paga' }).click();
  await expect(a.getByText('Conta marcada como paga.')).toBeVisible();
  await a.getByRole('button', { name: 'Fechar' }).click();
  await a.goto('/parcelas?aba=parcelas');
  await expect(a.locator('.item', { hasText: 'Armário' }).getByText('faltam 7 parcelas')).toBeVisible();
  await shot(a, '16-parcelas');

  // Meta com quadradinhos; Bruninho marca um e Ana vê
  await a.goto('/metas');
  await a.getByRole('button', { name: '+ Nova meta' }).click();
  await a.getByLabel('Nome da meta').fill('Viagem');
  await a.getByLabel('Valor da meta').fill('3000');
  await a.getByLabel('Nº de quadradinhos').fill('30');
  await a.getByRole('button', { name: 'Criar meta' }).click();
  await expect(a.getByText('Meta criada.')).toBeVisible();
  await b.goto('/metas');
  await b.getByRole('link', { name: /Viagem/ }).click();
  await b.getByRole('button', { name: /^R\$\s100,00$/ }).first().click();
  await expect(a.locator('.quadradinho.marcado')).toHaveCount(1, { timeout: 10_000 });
  await a.getByRole('button', { name: /^R\$\s100,00$/ }).first().click();
  await expect(a.locator('.quadradinho.marcado')).toHaveCount(2);
  await expect(b.locator('.quadradinho.marcado')).toHaveCount(2, { timeout: 10_000 });
  await shot(a, '17-meta');

  // Painel na tela inicial
  await a.getByRole('link', { name: 'Início' }).click();
  await expect(a.getByText('Entradas x saídas')).toBeVisible();
  await shot(a, '18-painel-pre');
  await expect(a.getByText('Maiores gastos do mês')).toBeVisible();
  await expect(a.getByText('Últimas novidades')).toHaveCount(0);
  await shot(a, '18-painel');
  await a.evaluate(() => window.scrollTo(0, 900));
  await shot(a, '18b-painel');

  // Atualizações ficam no Perfil
  await a.getByRole('link', { name: 'Perfil' }).click();
  await a.getByRole('link', { name: 'Atualizações do sistema' }).click();
  await expect(a.getByText('lançou o gasto Mercado do mês')).toBeVisible();
  await shot(a, '19-atualizacoes');

  // Sair e entrar de novo
  await a.getByRole('link', { name: 'Perfil', exact: true }).click();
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
