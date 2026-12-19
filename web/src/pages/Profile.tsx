import { useEffect, useRef, useState, type FormEvent } from 'react';
import Cropper, { type Area } from 'react-easy-crop';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { ApiError, del, get, patch, post, put } from '../api';
import { useMe } from '../hooks';
import { Avatar } from '../components/Avatar';
import { toast } from '../components/Layout';

const CORES = [
  { hex: '#a855f7', nome: 'Lilás' },
  { hex: '#ec4899', nome: 'Rosa' },
  { hex: '#d946ef', nome: 'Magenta' },
  { hex: '#3b82f6', nome: 'Azul' },
  { hex: '#0ea5e9', nome: 'Azul-céu' },
  { hex: '#14b8a6', nome: 'Verde-água' },
  { hex: '#f59e0b', nome: 'Amarelo' },
  { hex: '#ef4444', nome: 'Vermelho' },
];

const MAX_ORIGINAL = 25 * 1024 * 1024;

/** Recorta no celular e reduz para 512x512 JPEG (fica leve, ~50-150 KB). */
async function cropToJpeg(src: string, area: Area): Promise<string> {
  const img = new Image();
  img.src = src;
  await img.decode();
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(img, area.x, area.y, area.width, area.height, 0, 0, 512, 512);
  return canvas.toDataURL('image/jpeg', 0.85);
}

function PhotoEditor({ onDone }: { onDone: () => void }) {
  const qc = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [src, setSrc] = useState<string | null>(null);
  const [crop, setCrop] = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);
  const [area, setArea] = useState<Area | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => () => void (src && URL.revokeObjectURL(src)), [src]);

  function pick(file?: File) {
    setError(null);
    if (!file) return;
    if (!file.type.startsWith('image/')) return setError('Escolha uma foto (JPG, PNG ou WEBP).');
    if (file.size > MAX_ORIGINAL) return setError('Essa foto é muito grande (máximo 25 MB). Tente outra.');
    const url = URL.createObjectURL(file);
    const test = new Image();
    test.onload = () => setSrc(url);
    test.onerror = () => setError('Não consegui abrir essa foto. Se for HEIC, tente tirar um print dela ou usar outra.');
    test.src = url;
  }

  async function save() {
    if (!src || !area) return;
    setBusy(true);
    setError(null);
    try {
      const image = await cropToJpeg(src, area);
      await put('/api/profile/avatar', { image });
      await qc.invalidateQueries({ queryKey: ['me'] });
      toast('Foto atualizada!');
      onDone();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Não consegui salvar a foto.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="cartao" aria-label="Trocar foto">
      {error && (
        <div className="alerta erro" role="alert">
          {error}
        </div>
      )}
      <input ref={input} type="file" accept="image/*" hidden onChange={(e) => pick(e.target.files?.[0])} />
      {!src ? (
        <button className="botao" onClick={() => input.current?.click()}>
          Escolher foto
        </button>
      ) : (
        <>
          <div className="recorte">
            <Cropper
              image={src}
              crop={crop}
              zoom={zoom}
              aspect={1}
              cropShape="round"
              showGrid={false}
              onCropChange={setCrop}
              onZoomChange={setZoom}
              onCropComplete={(_, px) => setArea(px)}
            />
          </div>
          <label className="campo">
            <span>Zoom</span>
            <input type="range" min={1} max={3} step={0.05} value={zoom} onChange={(e) => setZoom(Number(e.target.value))} />
          </label>
          <div className="linha-botoes">
            <button className="botao secundario" onClick={() => input.current?.click()} disabled={busy}>
              Outra foto
            </button>
            <button className="botao" onClick={save} disabled={busy}>
              {busy ? 'Salvando...' : 'Salvar foto'}
            </button>
          </div>
        </>
      )}
      <button className="botao texto" onClick={onDone} style={{ marginTop: 8 }}>
        Cancelar
      </button>
    </section>
  );
}

function ChangePassword() {
  const [current, setCurrent] = useState('');
  const [password, setPassword] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      await post('/api/auth/change-password', { current, password });
      setCurrent('');
      setPassword('');
      setMsg({ ok: true, text: 'Senha trocada. Os outros aparelhos foram desconectados.' });
    } catch (err) {
      setMsg({ ok: false, text: err instanceof ApiError ? err.message : 'Não deu certo.' });
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="cartao" onSubmit={submit} noValidate>
      <h2>Trocar senha</h2>
      {msg && <div className={`alerta ${msg.ok ? 'ok' : 'erro'}`}>{msg.text}</div>}
      <div className="campo">
        <label htmlFor="atual">Senha atual</label>
        <input id="atual" type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} />
      </div>
      <div className="campo">
        <label htmlFor="nova">Senha nova</label>
        <input id="nova" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        <span className="dica">Pelo menos 10 caracteres.</span>
      </div>
      <button className="botao secundario" disabled={busy}>
        {busy ? 'Salvando...' : 'Trocar senha'}
      </button>
    </form>
  );
}

function aparelho(ua: string | null) {
  if (!ua) return 'Aparelho';
  if (/iphone/i.test(ua)) return 'iPhone';
  if (/android/i.test(ua)) return 'Android';
  if (/mac os/i.test(ua)) return 'Mac';
  if (/windows/i.test(ua)) return 'Windows';
  return 'Navegador';
}

function Sessions() {
  const q = useQuery({ queryKey: ['sessions'], queryFn: () => get<{ sessions: any[] }>('/api/auth/sessions') });
  return (
    <section className="cartao">
      <h2>Aparelhos conectados</h2>
      <ul className="lista">
        {q.data?.sessions.map((s) => (
          <li key={s.id} style={{ justifyContent: 'space-between' }}>
            <div>
              <div>
                {aparelho(s.userAgent)} {s.current && <span className="etiqueta">este</span>}
              </div>
              <div className="quando">Último uso: {new Date(s.lastSeenAt).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })}</div>
            </div>
            {!s.current && (
              <button
                className="botao texto"
                onClick={async () => {
                  await del(`/api/auth/sessions/${s.id}`);
                  q.refetch();
                  toast('Aparelho desconectado.');
                }}
              >
                Sair dele
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

function fmtData(iso?: string | null) {
  if (!iso) return '';
  return new Date(iso).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}

function DataSafety() {
  const q = useQuery({ queryKey: ['backup-status'], queryFn: () => get<any>('/api/backups/status') });
  const [busy, setBusy] = useState<null | 'run' | 'test'>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  async function run(kind: 'run' | 'test') {
    setBusy(kind);
    setMsg(null);
    try {
      if (kind === 'run') {
        await post('/api/backups/run');
        setMsg({ ok: true, text: 'Backup feito e conferido.' });
      } else {
        const r = await post<any>('/api/backups/restore-test');
        setMsg(
          r.ok
            ? { ok: true, text: `Restauração testada: ${r.rows} registros e ${r.filesInBackup} arquivo(s) conferidos. Tudo certo!` }
            : { ok: false, text: 'O teste encontrou diferenças. Me avise para eu olhar.' },
        );
      }
      q.refetch();
    } catch (e) {
      setMsg({ ok: false, text: e instanceof ApiError ? e.message : 'Não deu certo.' });
    } finally {
      setBusy(null);
    }
  }
  const d = q.data;
  if (q.isError) return null;
  return (
    <section className="cartao" aria-labelledby="seg">
      <h2 id="seg">Segurança dos dados</h2>
      {d?.files && !d.files.ok && (
        <div className="alerta erro">
          Problema no bucket de arquivos (fotos).
          {d.files.missing?.length ? <> Variáveis vazias: {d.files.missing.join(', ')}.</> : null}
          {d.files.error ? <> Erro: {d.files.error}.</> : null}
        </div>
      )}
      {!d ? (
        <p className="quando">Carregando...</p>
      ) : !d.enabled ? (
        <div className="alerta erro">
          Backup desligado: falta configurar o bucket de backup.
          {d.missing?.length ? <> Variáveis vazias no servidor: {d.missing.join(', ')}.</> : null}
        </div>
      ) : (
        <>
          {d.backupError && <div className="alerta erro">Problema no bucket de backup. Erro: {d.backupError}.</div>}
          <p style={{ marginTop: 0 }}>
            Backup automático todo dia depois das {d.hour}h
            {d.mode === 'mesmo-bucket' ? ' (guardado numa pasta separada do bucket de arquivos)' : ''}.{' '}
            {d.lastOk ? (
              <>
                Último backup: <b>{fmtData(d.lastOk.finishedAt)}</b> ✅
              </>
            ) : (
              'Nenhum backup feito ainda.'
            )}
          </p>
          {d.last?.status === 'failed' && <div className="alerta erro">O último backup falhou: {d.last.error}</div>}
          {d.lastRestoreTest && (
            <p className="quando">
              Último teste de restauração: {fmtData(d.lastRestoreTest.at)} {d.lastRestoreTest.ok ? '✅' : '⚠️'}
            </p>
          )}
          {msg && <div className={`alerta ${msg.ok ? 'ok' : 'erro'}`}>{msg.text}</div>}
          <div className="linha-botoes">
            <button className="botao secundario" disabled={!!busy} onClick={() => run('run')}>
              {busy === 'run' ? 'Fazendo...' : 'Backup agora'}
            </button>
            <button className="botao secundario" disabled={!!busy || !d.lastOk} onClick={() => run('test')}>
              {busy === 'test' ? 'Testando...' : 'Testar restauração'}
            </button>
          </div>
        </>
      )}
    </section>
  );
}

export function Profile() {
  const me = useMe().data!;
  const qc = useQueryClient();
  const nav = useNavigate();
  const [editingPhoto, setEditingPhoto] = useState(false);
  const [name, setName] = useState(me.user.displayName);
  const [color, setColor] = useState(me.user.color);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Se o perfil mudar em outro aparelho, atualiza os campos (se a pessoa não estiver editando).
  const dirty = name !== me.user.displayName || color !== me.user.color;
  useEffect(() => {
    if (!dirty) {
      setName(me.user.displayName);
      setColor(me.user.color);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me.user.version]);

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await patch('/api/profile', { displayName: name, color, version: me.user.version });
      await qc.invalidateQueries({ queryKey: ['me'] });
      toast('Perfil salvo!');
    } catch (err) {
      if (err instanceof ApiError && err.code === 'stale') {
        await qc.invalidateQueries({ queryKey: ['me'] });
        setName(err.details.current.displayName);
        setColor(err.details.current.color);
      }
      setError(err instanceof ApiError ? err.message : 'Não deu certo.');
    } finally {
      setBusy(false);
    }
  }

  async function logout() {
    await post('/api/auth/logout');
    qc.clear();
    nav('/entrar', { replace: true });
  }

  return (
    <>
      <header className="topo">
        <h1>Seu perfil</h1>
      </header>

      <section className="cartao" style={{ textAlign: 'center' }}>
        <Avatar person={{ ...me.user, displayName: name, color }} size={112} />
        <div className="linha-botoes" style={{ marginTop: 12 }}>
          <button className="botao secundario" onClick={() => setEditingPhoto(true)}>
            {me.user.avatarUrl ? 'Trocar foto' : 'Colocar foto'}
          </button>
          {me.user.avatarUrl && (
            <button
              className="botao perigo"
              onClick={async () => {
                if (!confirm('Tirar sua foto de perfil?')) return;
                await del('/api/profile/avatar');
                qc.invalidateQueries({ queryKey: ['me'] });
              }}
            >
              Tirar foto
            </button>
          )}
        </div>
        <p className="quando" style={{ marginBottom: 0 }}>
          Sua foto só aparece para vocês dois.
        </p>
      </section>

      {editingPhoto && <PhotoEditor onDone={() => setEditingPhoto(false)} />}

      <form className="cartao" onSubmit={save} noValidate>
        {error && <div className="alerta erro">{error}</div>}
        <div className="campo">
          <label htmlFor="nome">Nome que aparece</label>
          <input id="nome" type="text" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
        </div>
        <fieldset className="campo" style={{ border: 'none', padding: 0 }}>
          <legend style={{ fontWeight: 600, marginBottom: 8 }}>Sua cor</legend>
          <div className="cores">
            {CORES.map((c) => (
              <button
                type="button"
                key={c.hex}
                className="cor"
                aria-label={c.nome}
                aria-pressed={color === c.hex}
                style={{ background: c.hex }}
                onClick={() => setColor(c.hex)}
              />
            ))}
          </div>
        </fieldset>
        <button className="botao" disabled={busy || !dirty}>
          {busy ? 'Salvando...' : 'Salvar'}
        </button>
      </form>

      <ChangePassword />
      <Sessions />
      {!me.user.isDemo && <DataSafety />}

      <button className="botao perigo" onClick={logout}>
        Sair desta conta
      </button>
      <p className="quando" style={{ textAlign: 'center' }}>
        Entrando como {me.user.email}
      </p>
    </>
  );
}
