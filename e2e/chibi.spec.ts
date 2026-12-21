import { test, expect, type BrowserContext, type Page } from '@playwright/test';

// Chibizinhos com dois "celulares", dados fictícios e um boneco de mentira (bolinhas coloridas) desenhado aqui mesmo.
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

const bonecoDeMentira = (p: Page) =>
  p.evaluate(() => {
    const NOMES = ['hairBack', 'head', 'body', 'armUp', 'armDown', 'eyesClosed', 'eyesHappy', 'mouthOpen', 'mouthWorry'];
    const char = (cor: string) => {
      const cv = document.createElement('canvas');
      cv.width = 900;
      cv.height = 100;
      const c = cv.getContext('2d')!;
      NOMES.forEach((_, i) => {
        c.fillStyle = i === 2 ? '#8d5fd3' : cor;
        c.beginPath();
        c.arc(i * 100 + 50, 50, 46, 0, 7);
        c.fill();
      });
      const webp = cv.toDataURL('image/webp').split(',')[1];
      const area: Record<string, number[]> = { hairBack: [500, 150, 600, 700], head: [520, 200, 560, 620], body: [580, 780, 360, 720], armUp: [300, 450, 340, 480], armDown: [860, 860, 180, 340], eyesClosed: [600, 540, 380, 130], eyesHappy: [600, 540, 380, 130], mouthOpen: [690, 690, 140, 90], mouthWorry: [690, 690, 140, 90] };
      return {
        rig: { armS: [1500, 1500], upRot: [0, 0], shoulder: [620, 900], shoulderR: [870, 900], shoulderDown: [900, 900], neck: [780, 850], headTop: [800, 170], face: [790, 600], eyes: [[680, 600], [890, 600]], lens: 80, eyeDist: 210, tilt: 0, chest: [760, 1000], hip: [760, 1150], feet: [770, 1490], chin: [770, 820], mouth: [760, 740], brow: [[680, 510], [890, 510]], bbox: [280, 150, 1280, 1510], ref: [0.5, 0.5, 0.5] },
        parts: Object.fromEntries(NOMES.map((n, i) => [n, { x: area[n][0], y: area[n][1], w: area[n][2], h: area[n][3], u: i * 100, v: 0, uw: 100, uh: 100 }])),
        size: [900, 100],
        atlas: webp,
        mask: webp,
      };
    };
    return JSON.stringify({ format: 'cofrinho-chibi', v: 1, chars: [char('#e8a0c8'), char('#7fb0f2')] });
  });

test.use({ actionTimeout: 8000 });

test('trazer os desenhos, ganhar moedinhas, comprar, vestir e reagir no outro celular', async ({ browser }) => {
  const celA = await browser.newContext();
  const celB = await browser.newContext();
  const a = await entrar(celA, { displayName: 'Ana', email: 'ana@example.com', password: 'senha-da-ana-123', setupCode: 'dev-setup' });
  const convite = (await (await celA.request.post('/api/couple/invites', { data: {} })).json()).code;
  const b = await entrar(celB, { displayName: 'Bruno', email: 'bruno@example.com', password: 'senha-do-bruno-456', inviteToken: convite });
  const erros: string[] = [];
  for (const p of [a, b]) p.on('pageerror', (e) => erros.push(String(e)));

  await a.goto('/perfil');
  await a.getByRole('link', { name: 'Meu chibizinho' }).click();
  await a.locator('input[type=file]').setInputFiles({ name: 'errado.json', mimeType: 'application/json', buffer: Buffer.from('{"oi":1}') });
  await expect(a.getByText('Esse arquivo não é o dos chibizinhos')).toBeVisible();
  await a.locator('input[type=file]').setInputFiles({ name: 'chibizinhos.json', mimeType: 'application/json', buffer: Buffer.from(await bonecoDeMentira(a)) });
  await expect(a.getByRole('img', { name: 'Seu chibizinho' })).toBeVisible();

  // Tarefa feita: moedinhas para quem fez e reação nos dois celulares
  await celA.request.put('/api/chibi/ajustes', { data: { valores: { diaria: 45, semanal: 15, compromisso: 10 } } });
  await celA.request.post('/api/chores', { data: { title: 'Lavar a louça', kind: 'diaria' } });
  await b.goto('/financas');
  await a.goto('/');
  await expect(a.getByRole('button', { name: 'Dar oi para Bruno' })).toBeVisible();
  await a.getByRole('button', { name: /Lavar a louça/ }).first().click();
  await expect(a.getByText(/^Feito! \+45/)).toBeVisible();
  await expect(b.getByText('Ana fez uma tarefa da casa!')).toBeVisible({ timeout: 10_000 });
  await expect(a.getByText(/^Feito! \+45/)).toHaveCount(0, { timeout: 5000 });

  // Lojinha: prova, compra e já sai vestido
  await a.goto('/perfil/chibizinho?aba=loja');
  await a.getByRole('button', { name: /Coroa de ouro/ }).click();
  await expect(a.getByText('Faltam 455 moedinhas')).toBeVisible();
  await a.getByRole('region', { name: 'Blusa' }).getByRole('button', { name: /Menta/ }).click();
  await a.getByRole('button', { name: /Comprar por 40/ }).click();
  await expect(a.getByLabel('Você tem 5 moedinhas')).toBeVisible();
  await a.getByRole('radio', { name: 'Vestir' }).click();
  const blusa = a.getByRole('region', { name: 'Blusa' });
  await expect(blusa.getByRole('button', { name: 'Menta' })).toHaveAttribute('aria-pressed', 'true');
  await blusa.getByRole('button', { name: 'Original' }).click();
  await expect(blusa.getByRole('button', { name: 'Original' })).toHaveAttribute('aria-pressed', 'true');

  await a.getByRole('radio', { name: 'Nosso mês' }).click();
  await expect(a.getByText('Vocês cuidaram de 1 coisa neste mês.')).toBeVisible();

  // Desligar as animações: a reação aparece parada, sem chuva de moedinhas
  await a.getByRole('button', { name: 'Ajustes' }).click();
  await a.getByText('Animações ligadas para mim').click();
  await expect(a.getByText('Animações desligadas')).toBeVisible();
  expect(erros).toEqual([]);
});
