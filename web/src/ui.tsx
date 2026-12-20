import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { ApiError, del, post, type MeResponse, type Person } from './api';
import { toast } from './components/Layout';

/* ---------- Dinheiro e datas ---------- */

const fmtBRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
export const brl = (cents: number) => fmtBRL.format(cents / 100);

/** "1.234,56" → 123456 centavos. */
export function parseMoney(s: string): number | null {
  const clean = s
    .replace(/[^\d,.-]/g, '')
    .replace(/\./g, '')
    .replace(',', '.');
  if (!clean) return null;
  const n = Number(clean);
  return Number.isFinite(n) ? Math.round(n * 100) : null;
}
const centsToField = (c: number | null | undefined) => (c == null ? '' : (c / 100).toFixed(2).replace('.', ','));

export const TZ = 'America/Sao_Paulo';
export function hojeSP() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}
export const mesAtual = () => hojeSP().slice(0, 7);
export function somaMes(m: string, n: number) {
  const [y, mm] = m.split('-').map(Number);
  const t = y * 12 + (mm - 1) + n;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`;
}
const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
export const nomeMes = (m: string, ano = true) => `${MESES[Number(m.slice(5, 7)) - 1]}${ano ? ` de ${m.slice(0, 4)}` : ''}`;
export const nomeMesCurto = (m: string) => `${MESES[Number(m.slice(5, 7)) - 1].slice(0, 3)}/${m.slice(2, 4)}`;
export const diaMes = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
export function diasAte(d: string) {
  return Math.round((Date.parse(d + 'T00:00:00Z') - Date.parse(hojeSP() + 'T00:00:00Z')) / 86400000);
}

/* ---------- Listas ---------- */

export const CATEGORIAS: Record<string, [string, string]> = {
  moradia: ['🏠', 'Moradia'],
  energia: ['💡', 'Energia'],
  agua: ['🚿', 'Água'],
  gas: ['🔥', 'Gás'],
  internet: ['📶', 'Internet'],
  telefone: ['📱', 'Telefone'],
  mercado: ['🛒', 'Mercado'],
  alimentacao: ['🍽️', 'Alimentação'],
  transporte: ['🚗', 'Transporte'],
  saude: ['🩺', 'Saúde'],
  educacao: ['📚', 'Educação'],
  lazer: ['🎬', 'Lazer'],
  assinaturas: ['📺', 'Assinaturas'],
  cartao: ['💳', 'Cartão'],
  pets: ['🐾', 'Pets'],
  beleza: ['💅', 'Beleza'],
  roupas: ['👕', 'Roupas'],
  presentes: ['🎁', 'Presentes'],
  impostos: ['🧾', 'Impostos'],
  investimento: ['📈', 'Investimento'],
  outros: ['📦', 'Outros'],
};
export const FORMAS: Record<string, string> = {
  pix: 'Pix',
  debito: 'Débito',
  credito: 'Crédito',
  dinheiro: 'Dinheiro',
  boleto: 'Boleto',
  debito_automatico: 'Débito automático',
  transferencia: 'Transferência',
};

/* ---------- Componentes de formulário ---------- */

export function Campo({ label, dica, children, id }: { label: string; dica?: ReactNode; children: ReactNode; id: string }) {
  return (
    <div className="campo">
      <label htmlFor={id}>{label}</label>
      {children}
      {dica && <span className="dica">{dica}</span>}
    </div>
  );
}

/** Campo de valor em reais. Guarda em centavos. */
export function MoneyInput({ id, value, onChange, placeholder = '0,00', autoFocus }: { id: string; value: number | null; onChange: (c: number | null) => void; placeholder?: string; autoFocus?: boolean }) {
  const [text, setText] = useState(centsToField(value));
  const last = useRef(value);
  useEffect(() => {
    if (value !== last.current) {
      setText(centsToField(value));
      last.current = value;
    }
  }, [value]);
  return (
    <div className="dinheiro">
      <span aria-hidden>R$</span>
      <input
        id={id}
        type="text"
        inputMode="decimal"
        autoComplete="off"
        placeholder={placeholder}
        autoFocus={autoFocus}
        value={text}
        onChange={(e) => {
          const t = e.target.value.replace(/[^\d,.]/g, '');
          setText(t);
          const c = parseMoney(t);
          last.current = c;
          onChange(c);
        }}
      />
    </div>
  );
}

export function Escolha<T extends string>({ value, onChange, options, label }: { value: T; onChange: (v: T) => void; options: [T, ReactNode][]; label: string }) {
  return (
    <div className="escolha" role="radiogroup" aria-label={label}>
      {options.map(([v, t]) => (
        <button key={v} type="button" role="radio" aria-checked={value === v} className="escolha-opcao" onClick={() => onChange(v)}>
          {t}
        </button>
      ))}
    </div>
  );
}

export function Interruptor({ checked, onChange, children, disabled }: { checked: boolean; onChange: (v: boolean) => void; children: ReactNode; disabled?: boolean }) {
  return (
    <label className={`interruptor ${disabled ? 'desligado' : ''}`}>
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span className="trilho" aria-hidden />
      <span>{children}</span>
    </label>
  );
}

/** Quem vê: só eu ou o casal. */
export function QuemVe({ shared, onChange, disabled, me }: { shared: boolean; onChange: (v: boolean) => void; disabled?: boolean; me: MeResponse }) {
  if (!me.partner) return null;
  return (
    <div className="campo">
      <span className="rotulo">Quem vê</span>
      <Escolha
        label="Quem vê"
        value={shared ? 's' : 'n'}
        onChange={(v) => !disabled && onChange(v === 's')}
        options={[
          ['n', '🔒 Só eu'],
          ['s', `💜 Nós dois`],
        ]}
      />
      {disabled && <span className="dica">Só quem criou pode mudar.</span>}
    </div>
  );
}

export function SelectCategoria({ id, value, onChange }: { id: string; value: string; onChange: (v: string) => void }) {
  return (
    <select id={id} value={value} onChange={(e) => onChange(e.target.value)}>
      {Object.entries(CATEGORIAS).map(([k, [e, t]]) => (
        <option key={k} value={k}>
          {e} {t}
        </option>
      ))}
    </select>
  );
}

/* ---------- Janela de baixo (formulários e detalhes) ---------- */

export function Folha({ titulo, onClose, children }: { titulo: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', h);
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', h);
      document.body.style.overflow = '';
    };
  }, [onClose]);
  return (
    <div className="janela-fundo" role="presentation" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="janela folha" role="dialog" aria-modal="true" aria-label={titulo}>
        <div className="folha-topo">
          <h2>{titulo}</h2>
          <button type="button" className="fechar" aria-label="Fechar" onClick={onClose}>
            ✕
          </button>
        </div>
        <div className="folha-corpo">{children}</div>
      </div>
    </div>
  );
}

/* ---------- Mês (‹ dezembro de 2026 ›) guardado no endereço ---------- */

export function useMes() {
  const [sp, setSp] = useSearchParams();
  const m = sp.get('mes');
  const mes = m && /^\d{4}-(0[1-9]|1[0-2])$/.test(m) ? m : mesAtual();
  const setMes = (v: string) => {
    const n = new URLSearchParams(sp);
    if (v === mesAtual()) n.delete('mes');
    else n.set('mes', v);
    setSp(n, { replace: true });
  };
  return [mes, setMes] as const;
}

export function SeletorMes({ mes, onChange }: { mes: string; onChange: (m: string) => void }) {
  return (
    <div className="seletor-mes">
      <button type="button" aria-label="Mês anterior" onClick={() => onChange(somaMes(mes, -1))}>
        ‹
      </button>
      <span>
        {nomeMes(mes).replace(/^./, (c) => c.toUpperCase())}
        {mes !== mesAtual() && (
          <button type="button" className="botao-link" onClick={() => onChange(mesAtual())}>
            voltar para hoje
          </button>
        )}
      </span>
      <button type="button" aria-label="Próximo mês" onClick={() => onChange(somaMes(mes, 1))}>
        ›
      </button>
    </div>
  );
}

/* ---------- Pessoa ---------- */

export function pessoa(me: MeResponse, id: string | null | undefined): Person | null {
  if (!id) return null;
  if (id === me.user.id) return me.user;
  if (me.partner?.id === id) return me.partner;
  return null;
}
export function Dono({ me, id, shared }: { me: MeResponse; id: string; shared: boolean }) {
  if (!me.partner) return null;
  if (shared) return <span className="selo casal">💜 Casal</span>;
  const p = pessoa(me, id);
  return (
    <span className="selo" style={{ color: p?.color }}>
      🔒 {p?.id === me.user.id ? 'Só eu' : p?.displayName}
    </span>
  );
}

/* ---------- Ações com tratamento de erro ---------- */

export function useAcao() {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  async function run<T>(fn: () => Promise<T>, opts: { ok?: string; keys?: string[][] } = {}): Promise<T | undefined> {
    setBusy(true);
    setErro(null);
    try {
      const r = await fn();
      if (opts.ok) toast(opts.ok);
      return r;
    } catch (e) {
      const msg = e instanceof ApiError ? e.message : 'Algo deu errado. Tente de novo.';
      setErro(msg);
      if (e instanceof ApiError && e.status === 409) toast(msg);
      return undefined;
    } finally {
      for (const k of opts.keys ?? []) qc.invalidateQueries({ queryKey: k });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
      setBusy(false);
    }
  }
  return { busy, erro, setErro, run };
}

export function Erro({ msg }: { msg: string | null }) {
  return msg ? (
    <div className="alerta erro" role="alert">
      {msg}
    </div>
  ) : null;
}

/* ---------- Anexos (comprovantes, notinhas) ---------- */

export interface Anexo {
  id: string;
  name: string | null;
  contentType: string;
  size: number;
}

/** Fotos grandes são reduzidas no próprio celular antes de enviar (mais rápido e economiza espaço). */
async function prepararArquivo(f: File): Promise<{ data: string; name: string }> {
  const name = f.name.slice(0, 80) || 'arquivo';
  if (f.type.startsWith('image/') && f.type !== 'image/gif') {
    try {
      const bmp = await createImageBitmap(f);
      const max = 1600;
      const s = Math.min(1, max / Math.max(bmp.width, bmp.height));
      const c = document.createElement('canvas');
      c.width = Math.round(bmp.width * s);
      c.height = Math.round(bmp.height * s);
      c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
      return { data: c.toDataURL('image/jpeg', 0.82).split(',')[1], name: name.replace(/\.\w+$/, '') + '.jpg' };
    } catch {
      /* segue com o original */
    }
  }
  const buf = new Uint8Array(await f.arrayBuffer());
  let bin = '';
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return { data: btoa(bin), name };
}

export async function enviarAnexo(kind: string, refId: string, f: File) {
  const { data, name } = await prepararArquivo(f);
  return post('/api/attachments', { kind, refId, name, dataBase64: data });
}

export function Anexos({ kind, refId, items, keys, rotulo = 'comprovante' }: { kind: string; refId: string; items: Anexo[]; keys: string[][]; rotulo?: string }) {
  const input = useRef<HTMLInputElement>(null);
  const { busy, erro, run } = useAcao();
  async function enviar(f?: File) {
    if (!f) return;
    if (f.size > 15 * 1024 * 1024) return run(async () => Promise.reject(new ApiError(400, 'too_large', 'Arquivo grande demais (máx. 15 MB).')));
    await run(() => enviarAnexo(kind, refId, f), { ok: 'Arquivo anexado.', keys });
    if (input.current) input.current.value = '';
  }
  return (
    <div className="anexos">
      {items.map((a) => (
        <div className="anexo" key={a.id}>
          <a href={`/api/attachments/${a.id}/file`} target="_blank" rel="noopener">
            {a.contentType.startsWith('image/') ? <img src={`/api/attachments/${a.id}/file`} alt={`Foto do ${rotulo}`} loading="lazy" /> : <span className="pdf">📄 PDF</span>}
          </a>
          <button type="button" className="botao-link" disabled={busy} onClick={() => confirm(`Remover este ${rotulo}?`) && run(() => del(`/api/attachments/${a.id}`), { keys })}>
            remover
          </button>
        </div>
      ))}
      <input ref={input} type="file" accept="image/*,application/pdf" hidden onChange={(e) => enviar(e.target.files?.[0])} />
      <button type="button" className="botao secundario" disabled={busy} onClick={() => input.current?.click()}>
        {busy ? 'Enviando...' : `📎 Anexar ${rotulo} (foto ou PDF)`}
      </button>
      <Erro msg={erro} />
    </div>
  );
}

/* ---------- Barra de progresso ---------- */

export function Barra({ pct, cor }: { pct: number; cor?: string }) {
  const p = Math.max(0, Math.min(100, pct));
  return (
    <div className="barra" role="progressbar" aria-valuenow={Math.round(p)} aria-valuemin={0} aria-valuemax={100}>
      <span style={{ width: `${p}%`, background: cor }} />
    </div>
  );
}

export function Vazio({ icone, children }: { icone: string; children: ReactNode }) {
  return (
    <div className="vazio">
      <span aria-hidden>{icone}</span>
      <div>{children}</div>
    </div>
  );
}

export function Cabecalho({ titulo, sub, acao }: { titulo: string; sub?: ReactNode; acao?: ReactNode }) {
  return (
    <header className="cabecalho">
      <div>
        <h1>{titulo}</h1>
        {sub && <p>{sub}</p>}
      </div>
      {acao}
    </header>
  );
}

/** Lista que abre e fecha com a setinha: mostra só o título, a quantidade e o total até tocar. Lembra se ficou aberta. */
const GRUPOS_KEY = 'cofrinho-grupos';
function grupoAberto(id: string, padrao: boolean) {
  try {
    const g = JSON.parse(localStorage.getItem(GRUPOS_KEY) ?? '{}') as Record<string, boolean>;
    return g[id] ?? g['*'] ?? padrao;
  } catch {
    return padrao;
  }
}
function lembrarGrupo(id: string, aberto: boolean) {
  try {
    const g = JSON.parse(localStorage.getItem(GRUPOS_KEY) ?? '{}') as Record<string, boolean>;
    g[id] = aberto;
    localStorage.setItem(GRUPOS_KEY, JSON.stringify(g));
  } catch {
    /* sem armazenamento: só não lembra */
  }
}

export function Grupo({ titulo, qtd, total, tom, aberto, id, children }: { titulo: ReactNode; qtd?: number; total?: number; tom?: 'alerta' | 'ok'; aberto?: boolean; id?: string; children: ReactNode }) {
  const chave = id ?? (typeof titulo === 'string' ? titulo : '');
  const [open] = useState(() => grupoAberto(chave, !!aberto));
  return (
    <details className={`grupo ${tom ?? ''}`} open={open} onToggle={(e) => lembrarGrupo(chave, (e.currentTarget as HTMLDetailsElement).open)}>
      <summary>
        <span className="grupo-nome">
          {titulo} {qtd !== undefined && <small>({qtd})</small>}
        </span>
        {total !== undefined && <b>{brl(total)}</b>}
        <span className="seta" aria-hidden>
          ▾
        </span>
      </summary>
      <div className="grupo-corpo">{children}</div>
    </details>
  );
}
