import { spawn } from 'node:child_process';
import { writeFile, rm, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

function run(cmd: string, args: string[], input?: Buffer): Promise<{ stdout: Buffer; stderr: string; code: number }> {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: ['pipe', 'pipe', 'pipe'] });
    const out: Buffer[] = [];
    let err = '';
    p.stdout.on('data', (d) => out.push(d));
    p.stderr.on('data', (d) => (err += d.toString()));
    p.on('error', reject);
    p.on('close', (code) => resolve({ stdout: Buffer.concat(out), stderr: err, code: code ?? 1 }));
    if (input) p.stdin.end(input);
    else p.stdin.end();
  });
}

/** Cópia completa do banco no formato do pg_dump (compactado). */
export async function dumpDatabase(databaseUrl: string): Promise<Buffer> {
  const r = await run('pg_dump', ['--format=custom', '--no-owner', '--no-acl', '--dbname', databaseUrl]);
  if (r.code !== 0) throw new Error(`pg_dump falhou: ${r.stderr.slice(0, 500)}`);
  if (r.stdout.length < 100) throw new Error('pg_dump gerou um arquivo vazio');
  return r.stdout;
}

async function withTempFile<T>(buf: Buffer, fn: (path: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), 'cofrinho-'));
  const path = join(dir, 'backup.dump');
  await writeFile(path, buf);
  try {
    return await fn(path);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Confere se o arquivo de backup é legível (lista o conteúdo sem restaurar). */
export async function verifyDump(buf: Buffer): Promise<{ ok: boolean; tables: number; error?: string }> {
  return withTempFile(buf, async (path) => {
    const r = await run('pg_restore', ['--list', path]);
    if (r.code !== 0) return { ok: false, tables: 0, error: r.stderr.slice(0, 500) };
    const tables = r.stdout.toString().split('\n').filter((l) => / TABLE DATA /.test(l)).length;
    return { ok: tables > 0, tables, error: tables > 0 ? undefined : 'nenhuma tabela no backup' };
  });
}

/** Restaura o backup num banco (apaga e recria os objetos do backup nesse banco). */
export async function restoreDump(buf: Buffer, targetUrl: string): Promise<void> {
  await withTempFile(buf, async (path) => {
    const r = await run('pg_restore', ['--clean', '--if-exists', '--no-owner', '--no-acl', '--exit-on-error', '--dbname', targetUrl, path]);
    if (r.code !== 0) throw new Error(`pg_restore falhou: ${r.stderr.slice(0, 800)}`);
  });
}
