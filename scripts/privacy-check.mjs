#!/usr/bin/env node
// Verificação de privacidade: procura nomes proibidos, e-mails reais e possíveis segredos
// em todos os arquivos versionados e em todo o histórico de commits (conteúdo e mensagens).
//
// Os nomes proibidos NÃO ficam no repositório: vêm do arquivo local .privacy-terms (ignorado pelo git)
// ou da variável PRIVACY_TERMS (segredo do GitHub Actions), um termo por linha ou separados por vírgula.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });

const raw = [process.env.PRIVACY_TERMS ?? '', existsSync('.privacy-terms') ? readFileSync('.privacy-terms', 'utf8') : ''].join('\n');
const terms = raw
  .split(/[\n,]/)
  .map((t) => t.trim())
  .filter((t) => t && !t.startsWith('#'));

const allowedEmailDomains = ['example.com', 'example.org', 'exemplo.com', 'demo.cofrinho', 'users.noreply.github.com', 'anthropic.com'];
const emailRe = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const secretRes = [
  /xkeysib-[a-z0-9-]{20,}/i, // Brevo
  /AKIA[0-9A-Z]{16}/, // AWS
  /-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----/,
  /postgres(ql)?:\/\/[^:\s]+:[^@\s]{6,}@(?!localhost|127\.0\.0\.1)[^\s'"]+/i, // URL de banco com senha
];

const problems = [];
const termRes = terms.map((t) => ({ t, re: new RegExp(t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') }));

function scanText(where, text) {
  for (const { t, re } of termRes) if (re.test(text)) problems.push(`${where}: contém termo proibido "${t[0]}***"`);
  for (const m of text.match(emailRe) ?? []) {
    const domain = m.split('@')[1].toLowerCase();
    if (!allowedEmailDomains.some((d) => domain === d || domain.endsWith('.' + d))) problems.push(`${where}: e-mail ${m.replace(/^(.).*@/, '$1***@')}`);
  }
  for (const re of secretRes) if (re.test(text)) problems.push(`${where}: parece conter um segredo (${re.source.slice(0, 20)}...)`);
}

const SKIP = /(^|\/)(package-lock\.json|node_modules\/)|\.(png|jpg|jpeg|webp|ico|woff2?)$/;

// 1) Arquivos atuais
for (const f of git('ls-files').split('\n').filter(Boolean)) {
  if (SKIP.test(f) || !existsSync(f)) continue;
  scanText(f, readFileSync(f, 'utf8'));
}

// 2) Histórico completo: mensagens e conteúdo de todas as versões
let hasHistory = true;
try {
  git('rev-parse', 'HEAD');
} catch {
  hasHistory = false;
}
if (hasHistory) {
  const log = git('log', '--all', '--format=%H%n%an <%ae>%n%B%n---END---');
  for (const block of log.split('---END---')) {
    const [hash, author, ...msg] = block.trim().split('\n');
    if (!hash) continue;
    // autor é a dona do repositório; checamos só nomes proibidos nele
    for (const { t, re } of termRes) if (re.test(author)) problems.push(`commit ${hash.slice(0, 7)} autor: termo proibido "${t[0]}***"`);
    scanText(`mensagem do commit ${hash.slice(0, 7)}`, msg.join('\n'));
  }
  const blobs = git('rev-list', '--all', '--objects')
    .split('\n')
    .map((l) => l.split(' '))
    .filter(([, path]) => path && !SKIP.test(path));
  const seen = new Set();
  for (const [sha, path] of blobs) {
    if (seen.has(sha)) continue;
    seen.add(sha);
    let type;
    try {
      type = git('cat-file', '-t', sha).trim();
    } catch {
      continue;
    }
    if (type !== 'blob') continue;
    scanText(`histórico ${path} (${sha.slice(0, 7)})`, git('cat-file', '-p', sha));
  }
}

const unique = [...new Set(problems)];
if (!terms.length) console.warn('Aviso: nenhum termo proibido configurado (.privacy-terms ou PRIVACY_TERMS).');
if (unique.length) {
  console.error(`❌ Verificação de privacidade encontrou ${unique.length} problema(s):\n` + unique.map((p) => ' - ' + p).join('\n'));
  process.exit(1);
}
console.log(`✅ Verificação de privacidade OK (${terms.length} termo(s) proibido(s), arquivos atuais e histórico completo).`);
