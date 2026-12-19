import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setup, reset, createCouple, TEST_DB, type Ctx } from './helpers';
import { sendOnce, type Mailer } from '../server/lib/email';
import { backupsToDelete, runDailyBackup } from '../server/backup/backup';
import { restoreTest } from '../server/backup/restore';
import { spToday, spMonth } from '../server/lib/time';

let ctx: Ctx;
beforeAll(async () => (ctx = await setup()));
afterAll(async () => {
  await ctx.app.close();
  await ctx.client.end();
});
beforeEach(() => reset(ctx));

const mail = { to: 'pessoa1@example.com', subject: 'Resumo', html: '<p>oi</p>', text: 'oi' };

describe('e-mail sem duplicar', () => {
  it('mesma referência envia uma vez só, mesmo chamando de novo (ex.: servidor reiniciou)', async () => {
    expect(await sendOnce(ctx.db, ctx.mailer, { kind: 'resumo.semanal', ref: '2027-W03', mail })).toBe('sent');
    expect(await sendOnce(ctx.db, ctx.mailer, { kind: 'resumo.semanal', ref: '2027-W03', mail })).toBe('duplicate');
    expect(ctx.mailer.sent).toHaveLength(1);
  });

  it('chamadas simultâneas também enviam uma vez só', async () => {
    const results = await Promise.all(
      Array.from({ length: 5 }, () => sendOnce(ctx.db, ctx.mailer, { kind: 'lembrete', ref: 'luz:2027-03:3d', mail })),
    );
    expect(results.filter((r) => r === 'sent')).toHaveLength(1);
    expect(ctx.mailer.sent).toHaveLength(1);
  });

  it('se o envio falhar, tenta de novo (até 3 vezes) sem duplicar', async () => {
    let calls = 0;
    const flaky: Mailer = {
      async send() {
        calls++;
        if (calls < 2) throw new Error('fora do ar');
      },
    };
    expect(await sendOnce(ctx.db, flaky, { kind: 'x', ref: 'r', mail })).toBe('failed');
    expect(await sendOnce(ctx.db, flaky, { kind: 'x', ref: 'r', mail })).toBe('sent');
    expect(await sendOnce(ctx.db, flaky, { kind: 'x', ref: 'r', mail })).toBe('duplicate');
    expect(calls).toBe(2);
  });
});

describe('fuso de São Paulo', () => {
  it('23h30 de 31/12 em SP ainda é 31/12, mesmo já sendo 1º/01 em UTC', () => {
    const d = new Date('2027-01-01T02:30:00Z');
    expect(spToday(d)).toBe('2026-12-31');
    expect(spMonth(d)).toBe('2026-12');
  });
});

describe('backup', () => {
  it('mantém 30 dias e o dia 1º dos últimos 12 meses', () => {
    const keys = ['db/2027-06-30.dump', 'db/2027-06-01.dump', 'db/2027-05-15.dump', 'db/2027-05-01.dump', 'db/2026-05-01.dump'];
    expect(backupsToDelete(keys, '2027-06-30')).toEqual(['db/2027-05-15.dump', 'db/2026-05-01.dump']);
  });

  it('faz backup do banco e dos arquivos, um por dia, e a restauração confere', async () => {
    const { a } = await createCouple(ctx);
    await a.put('/api/profile/avatar', {
      image: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    });
    const deps = { databaseUrl: TEST_DB, db: ctx.db, storage: ctx.storage, backups: ctx.backups, mailer: ctx.mailer };
    const r = await runDailyBackup(deps);
    expect(r.status).toBe('ok');
    expect((r as any).filesCopied).toBe(1);
    expect((await runDailyBackup(deps)).status).toBe('skipped');

    const dump = (await ctx.backups.get((r as any).dbKey))!;
    const test = await restoreTest({ databaseUrl: TEST_DB, dump, backups: ctx.backups });
    // a única diferença aceitável é a própria linha do backup, gravada depois do dump
    expect(test.diffs.filter((d) => d.table !== 'backups')).toEqual([]);
    expect(test.restored.users).toBe(2);
    expect(test.missingFiles).toEqual([]);
  });
});

describe('segurança dos dados (tela de perfil)', () => {
  it('faz backup, testa a restauração e mostra o status', async () => {
    const { a } = await createCouple(ctx);
    expect((await a.get('/api/backups/status')).json()).toMatchObject({ enabled: true, last: null });
    const run = await a.post('/api/backups/run');
    expect(run.statusCode).toBe(200);
    const test = await a.post('/api/backups/restore-test');
    expect(test.statusCode).toBe(200);
    expect(test.json()).toMatchObject({ ok: true, missingFiles: 0 });
    const st = (await a.get('/api/backups/status')).json();
    expect(st.lastOk.status).toBe('ok');
    expect(st.lastRestoreTest.ok).toBe(true);
  });
});
