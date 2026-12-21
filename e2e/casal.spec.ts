import { test, expect, type Page } from '@playwright/test';

// Fluxo completo da etapa 2 com dois "celulares" ao mesmo tempo, só com dados fictícios.
// Requer um servidor com banco vazio e SETUP_CODE=dev-setup.
const shots = process.env.SHOTS_DIR;
const shot = (p: Page, name: string) => (shots ? p.screenshot({ path: `${shots}/${name}.png` }) : Promise.resolve());

test('primeira conta, convite, perfil e tempo real entre dois celulares', async ({ browser }) => {
  const celA = await browser.newContext();
  // Nos testes, as listas com setinha já começam abertas (o app lembra a escolha de cada pessoa).
  const abrirListas = () => localStorage.setItem('cofrinho-grupos', JSON.stringify({ '*': true }));
  await celA.addInitScript(abrirListas);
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
  await celB.addInitScript(abrirListas);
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
  await expect(a.getByRole('img', { name: 'Bruno' })).toBeVisible({ timeout: 10_000 });
  await shot(a, '04-casal-conectado');

  // B muda o nome; aparece no celular de A na hora
  await b.getByRole('link', { name: 'Perfil' }).click();
  await b.getByLabel('Nome que aparece').fill('Bruninho');
  await b.getByRole('button', { name: 'Azul-céu' }).click();
  await b.getByRole('button', { name: 'Salvar', exact: true }).click();
  await expect(b.getByText('Perfil salvo!')).toBeVisible();
  await shot(b, '05-perfil');
  await expect(a.getByRole('img', { name: 'Bruninho' })).toBeVisible({ timeout: 10_000 });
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
  await a.getByRole('link', { name: 'Finanças' }).first().click();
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
  // digitando número por número, como nos apps de banco: já aparece com ponto e vírgula
  await a.getByLabel('Valor').pressSequentially('400000');
  await expect(a.getByLabel('Valor')).toHaveValue('4.000,00');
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

  // Gasto avulso no crédito (1x): fica só em Gastos
  await a.getByRole('button', { name: '+ Gasto' }).click();
  await a.getByLabel('Valor').fill('40');
  await a.getByLabel('O que foi').fill('Livro');
  await a.getByRole('radio', { name: 'Crédito' }).click();
  await a.getByRole('button', { name: 'Lançar gasto' }).click();
  await expect(a.getByText('Gasto lançado.')).toBeVisible();
  // Parcelas: cadastro único (cartão só com o nome; carnê com vencimento já cria a conta fixa)
  await a.getByRole('navigation', { name: 'Finanças' }).getByRole('link', { name: 'Parcelas' }).click();
  await a.getByRole('button', { name: '+ Parcelado' }).click();
  await a.getByLabel('O que foi parcelado').fill('Geladeira');
  await a.getByLabel('Em qual cartão?').fill('Roxinho');
  await a.getByLabel('Valor da parcela').fill('250');
  await a.getByLabel('Estou na parcela').fill('8');
  await a.getByLabel('De quantas').fill('10');
  await a.getByRole('button', { name: 'Cadastrar parcelado' }).click();
  await expect(a.getByText('Parcelado cadastrado.')).toBeVisible();
  await a.getByRole('button', { name: '+ Parcelado' }).click();
  await a.getByRole('radio', { name: /Carnê/ }).click();
  await a.getByLabel('O que foi parcelado').fill('Armário da cozinha');
  await a.getByLabel('Valor da parcela').fill('180');
  await a.getByLabel('Estou na parcela').fill('5');
  await a.getByLabel('De quantas').fill('12');
  await a.getByLabel('Vence todo dia').fill('15');
  await a.getByRole('button', { name: 'Cadastrar parcelado' }).click();
  await expect(a.getByText('A conta fixa já está em Contas')).toBeVisible();
  await expect(a.locator('.item', { hasText: 'Geladeira' }).getByText('faltam 3 parcelas')).toBeVisible();
  await expect(a.locator('.item', { hasText: 'Armário da cozinha' }).getByText('faltam 8 parcelas')).toBeVisible();
  await expect(a.locator('summary', { hasText: 'Roxinho' })).toBeVisible();
  // Compra à vista no crédito (gasto avulso) não aparece como parcela
  await expect(a.locator('.item', { hasText: 'Livro' })).toHaveCount(0);
  // Pagar a conta do carnê em Contas baixa a parcela e diz qual é a próxima
  await a.goto('/contas');
  await a.getByRole('button', { name: /Armário da cozinha/ }).click();
  await a.getByRole('button', { name: '✓ Marcar como paga' }).click();
  await expect(a.getByText('parcela 5 de 12 paga. A próxima é a 6 de 12.')).toBeVisible();
  await a.getByRole('button', { name: 'Fechar' }).click();
  // Conta do cartão em Contas (mesmo nome): pagar baixa as parcelas do cartão
  await a.getByRole('button', { name: '+ Nova conta' }).click();
  await a.getByLabel('Nome da conta').fill('Roxinho');
  await a.getByLabel('Valor').fill('1200');
  await a.getByLabel('Vence todo dia').fill('5');
  await expect(a.getByText('Pagar esta conta dá baixa em "Roxinho"')).toBeVisible();
  await a.getByRole('button', { name: 'Cadastrar conta' }).click();
  await a.getByRole('button', { name: /Roxinho/ }).click();
  await a.getByRole('button', { name: '✓ Marcar como paga' }).click();
  await expect(a.getByText(/Geladeira/).last()).toBeVisible();
  await a.getByRole('button', { name: 'Fechar' }).click();
  await a.getByRole('navigation', { name: 'Finanças' }).getByRole('link', { name: 'Parcelas' }).click();
  await expect(a.locator('.item', { hasText: 'Armário da cozinha' }).getByText('faltam 7 parcelas')).toBeVisible();
  await expect(a.locator('.item', { hasText: 'Geladeira' }).getByText('faltam 2 parcelas')).toBeVisible();
  // Conta fixa marcada como boleto parcelado (pela tela de Contas) também cria as parcelas
  await a.goto('/contas');
  await a.getByRole('button', { name: '+ Nova conta' }).click();
  await a.getByLabel('Nome da conta').fill('Curso de inglês');
  await a.getByLabel('Valor').fill('200');
  await a.getByLabel('Vence todo dia').fill('20');
  await a.getByLabel('Que tipo de conta é?').selectOption('boleto');
  await a.getByLabel('Total de parcelas').fill('6');
  await a.getByLabel('Nº da parcela deste mês').fill('2');
  await a.getByRole('button', { name: 'Cadastrar conta' }).click();
  await expect(a.getByText('Conta cadastrada.')).toBeVisible();
  await a.getByRole('navigation', { name: 'Finanças' }).getByRole('link', { name: 'Parcelas' }).click();
  await expect(a.locator('.item', { hasText: 'Curso de inglês' }).getByText('faltam 5 parcelas')).toBeVisible();
  await expect(a.getByText('Ainda falta pagar')).toBeVisible();
  await shot(a, '16-parcelas');
  // Editar parcelado: muda o nome
  await a.locator('.item', { hasText: 'Geladeira' }).click();
  await a.getByRole('button', { name: '✏️ Editar parcelado' }).click();
  await a.getByLabel('O que foi parcelado').fill('Geladeira nova');
  await a.getByRole('button', { name: 'Salvar', exact: true }).click();
  await expect(a.getByText('Parcelado atualizado.')).toBeVisible();
  await expect(a.locator('.item', { hasText: 'Geladeira nova' }).getByText('faltam 2 parcelas')).toBeVisible();
  // Previsão das faturas e adiantar parcela
  await expect(a.locator('summary', { hasText: 'Previsão das faturas' })).toBeVisible();
  await a.locator('.item', { hasText: 'Geladeira nova' }).click();
  await a.getByRole('button', { name: 'Adiantar 1 parcela' }).click();
  await expect(a.getByText('Liberou R$ 250,00 nas próximas faturas.')).toBeVisible();
  await expect(a.locator('.item', { hasText: 'Geladeira nova' }).getByText('falta 1 parcela')).toBeVisible();
  await shot(a, '16b-previsao');
  // Balanço do mês em Contas e no Início
  await a.goto('/financas');
  await expect(a.getByRole('heading', { name: 'Para onde foi' })).toBeVisible();
  await expect(a.getByRole('heading', { name: /Próxima fatura do cartão/ })).toBeVisible();
  await shot(a, '16c-balanco');
  await a.getByRole('heading', { name: /Próxima fatura do cartão/ }).scrollIntoViewIfNeeded();
  await shot(a, '16d-credito');
  // Conferidor: refaz as contas e tudo bate
  await a.getByRole('link', { name: /conferir cálculos/ }).click();
  await expect(a.getByText('Tudo certo ✓')).toBeVisible();
  await shot(a, '16e-conferir');
  await a.getByRole('navigation', { name: 'Finanças' }).getByRole('link', { name: 'Parcelas' }).click();
  // Aba Cartões: só fechamento e vencimento, com a conta ligada em Contas
  await a.getByRole('tab', { name: 'Cartões (fechamento)' }).click();
  await expect(a.locator('.item', { hasText: 'Roxinho' }).getByText(/Fecha dia 25 · vence dia 5/)).toBeVisible();
  await expect(a.getByText('🔗 Conta em Contas: Roxinho')).toBeVisible();
  await shot(a, '17-cartoes');

  // Assinatura em Gastos: aparece só como aviso, não soma no total
  await a.goto('/assinaturas');
  await a.getByRole('button', { name: '+ Assinatura' }).click();
  await a.getByLabel('Nome').fill('Streaming');
  await a.getByLabel('Valor previsto').fill('55,90');
  await a.getByLabel('Dia da cobrança').fill('28');
  await a.getByRole('button', { name: 'Cadastrar assinatura' }).click();
  await expect(a.getByText('Assinatura cadastrada.')).toBeVisible();
  await expect(a.locator('.item', { hasText: 'Streaming' })).toBeVisible();
  await shot(a, '18-assinaturas');
  await a.getByRole('link', { name: '🛒 Gastos' }).click();
  await expect(a.getByText(/Assinaturas \(só aviso\)/)).toBeVisible();
  await a.getByText(/Assinaturas \(só aviso\)/).scrollIntoViewIfNeeded();
  await shot(a, '19a-gastos-assinatura-aviso');
  await a.getByRole('radio', { name: 'Ana' }).click();
  await expect(a.getByRole('heading', { name: /Balanço de/ })).toBeVisible();
  await a.getByRole('radio', { name: /Escolher datas/ }).click();
  await expect(a.getByLabel('De', { exact: true })).toBeVisible();
  await shot(a, '19-gastos-balanco');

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
  // Início: só o que falta pagar (o aluguel já foi pago) e o resumo de cada aba
  await a.getByRole('link', { name: 'Início' }).click();
  const pagar = a.locator('section', { hasText: 'A pagar em' });
  await expect(pagar.getByText('Internet')).toBeVisible();
  await expect(pagar.getByText('Aluguel')).toHaveCount(0);
  await expect(a.getByText('Para onde foi')).toHaveCount(0);
  await expect(a.getByRole('link', { name: /Metas.*Viagem/ })).toBeVisible();
  await shot(a, '18-inicio');
  await a.getByRole('navigation', { name: 'Menu principal' }).getByRole('link', { name: 'Finanças' }).click();
  await expect(a.getByText('Para onde foi')).toBeVisible();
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
