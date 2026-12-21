import { FolhaAvisos } from './Avisos';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import Cropper, { type Area } from 'react-easy-crop';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import { AssistantKeys } from '../components/AssistantKeys';
import { ApiError, del, get, patch, post, put } from '../api';
import { useMe } from '../hooks';
import { aplicarTema, type Tema } from '../theme';
import { biometricAvailable, forgetBiometricOnThisDevice, registerBiometric } from '../biometric';
import { currentSubscription, disablePush, enablePush, isInstalled, isIos, pushSupported } from '../push';
import { useBoneco } from '../chibi/Chibi';
import { Avatar } from '../components/Avatar';
import { InstallApp } from '../components/InstallApp';
import { InviteCard } from '../components/InviteCard';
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

const TEMAS: { id: Tema; nome: string; icone: string }[] = [
  { id: 'claro', nome: 'Claro', icone: '☀️' },
  { id: 'escuro', nome: 'Escuro', icone: '🌙' },
  { id: 'sistema', nome: 'Igual ao celular', icone: '📱' },
];

/** Cada pessoa escolhe o seu tema; vale em todos os aparelhos dela. */
function ThemeChooser() {
  const me = useMe().data!;
  const qc = useQueryClient();
  const [saving, setSaving] = useState(false);
  async function escolher(theme: Tema) {
    if (theme === me.user.theme || saving) return;
    aplicarTema(theme);
    setSaving(true);
    try {
      await patch('/api/profile', { theme, version: me.user.version });
    } catch {
      toast('Não consegui salvar o tema. Tente de novo.');
    } finally {
      await qc.invalidateQueries({ queryKey: ['me'] });
      setSaving(false);
    }
  }
  return (
    <section className="cartao" aria-labelledby="tema">
      <h2 id="tema">Aparência</h2>
      <div className="temas" role="radiogroup" aria-labelledby="tema">
        {TEMAS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="radio"
            aria-checked={me.user.theme === t.id}
            className="tema-opcao"
            onClick={() => escolher(t.id)}
          >
            <span aria-hidden="true">{t.icone}</span> {t.nome}
          </button>
        ))}
      </div>
      <p className="quando" style={{ marginBottom: 0 }}>
        Só muda para você. A outra pessoa escolhe o tema dela.
      </p>
    </section>
  );
}

/** Digital do celular para desbloquear o app (WebAuthn: a digital nunca sai do aparelho). */
function Biometric() {
  const me = useMe().data!;
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ['biometric'], queryFn: () => get<{ items: { id: string; deviceName: string | null; createdAt: string; lastUsedAt: string | null }[] }>('/api/auth/biometric') });
  const [available, setAvailable] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => {
    biometricAvailable().then(setAvailable);
  }, []);

  async function ativar() {
    setBusy(true);
    setMsg(null);
    try {
      await registerBiometric(me.user.id);
      setMsg({ ok: true, text: 'Digital ativada! Da próxima vez que abrir o app, é só encostar o dedo.' });
      qc.invalidateQueries({ queryKey: ['biometric'] });
    } catch (e) {
      setMsg({ ok: false, text: e instanceof ApiError ? e.message : 'A digital não foi cadastrada. Tente de novo.' });
    } finally {
      setBusy(false);
    }
  }
  async function remover(id: string) {
    if (!confirm('Desativar a digital deste aparelho? Você vai continuar podendo entrar com a senha.')) return;
    await del(`/api/auth/biometric/${encodeURIComponent(id)}`);
    if (items.length <= 1) forgetBiometricOnThisDevice();
    qc.invalidateQueries({ queryKey: ['biometric'] });
  }

  const items = list.data?.items ?? [];
  return (
    <section className="cartao" aria-labelledby="digital">
      <h2 id="digital">Digital e bloqueio</h2>
      <p style={{ marginTop: 0 }}>
        O app pede sua digital ou senha sempre que é aberto e depois de 5 minutos parado. A digital é conferida pelo próprio celular e nunca
        sai dele.
      </p>
      {msg && <div className={`alerta ${msg.ok ? 'ok' : 'erro'}`}>{msg.text}</div>}
      {items.length > 0 && (
        <ul className="lista">
          {items.map((c) => (
            <li key={c.id}>
              <div>
                <b>👆 {c.deviceName ?? 'Aparelho'}</b>
                <div className="quando">Ativada em {fmtData(c.createdAt)}</div>
              </div>
              <button className="botao texto" onClick={() => remover(c.id)}>
                Remover
              </button>
            </li>
          ))}
        </ul>
      )}
      {available === false ? (
        <div className="alerta info">Este aparelho não tem leitor de digital disponível. Você continua entrando com a senha.</div>
      ) : (
        <button className="botao" disabled={busy || available === null} onClick={ativar}>
          {busy ? 'Aguardando a digital...' : '👆 Ativar digital neste aparelho'}
        </button>
      )}
    </section>
  );
}

/** Liga/desliga as notificações NESTE aparelho (cada celular liga o seu). */
function Notifications() {
  const [escolher, setEscolher] = useState(false);
  const [state, setState] = useState<'carregando' | 'ligado' | 'desligado' | 'bloqueado' | 'sem-suporte' | 'ios-instalar'>('carregando');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  async function refresh() {
    if (!pushSupported()) return setState(isIos() && !isInstalled() ? 'ios-instalar' : 'sem-suporte');
    if (Notification.permission === 'denied') return setState('bloqueado');
    const sub = await currentSubscription();
    if (!sub) return setState('desligado');
    // Garante que o servidor conhece este aparelho (ex.: depois de trocar de conta).
    await post('/api/push/subscribe', sub.toJSON()).catch(() => {});
    setState('ligado');
  }
  useEffect(() => {
    refresh();
  }, []);

  async function ligar() {
    setBusy(true);
    setMsg(null);
    try {
      const r = await enablePush();
      if (r === 'denied') setMsg('Você não permitiu. Se mudar de ideia, libere nas configurações do navegador.');
      if (r === 'ok') {
        await post('/api/push/test');
        setMsg('Pronto! Mandei uma notificação de teste.');
      }
    } catch (e) {
      setMsg(e instanceof ApiError ? e.message : 'Não consegui ligar as notificações agora.');
    } finally {
      setBusy(false);
      refresh();
    }
  }
  async function testar() {
    setBusy(true);
    setMsg(null);
    try {
      await post('/api/push/test');
      setMsg('Mandei uma notificação de teste. Ela deve aparecer em alguns segundos.');
    } catch (e) {
      setMsg(e instanceof ApiError ? e.message : 'Não deu certo.');
    } finally {
      setBusy(false);
    }
  }
  async function desligar() {
    setBusy(true);
    await disablePush();
    setBusy(false);
    setMsg('Notificações desligadas neste aparelho.');
    refresh();
  }

  return (
    <section className="cartao" aria-labelledby="notif">
      <h2 id="notif">Notificações</h2>
      <p style={{ marginTop: 0 }}>
        Avisos de tarefas, compromissos, contas e segurança chegam direto no celular. Avisos de segurança também vão por e-mail.
      </p>
      <button type="button" className="botao secundario" style={{ marginBottom: 12 }} onClick={() => setEscolher(true)}>
        Escolher avisos e horários
      </button>
      {escolher && <FolhaAvisos onClose={() => setEscolher(false)} />}
      {msg && <div className="alerta info">{msg}</div>}
      {state === 'ligado' && (
        <>
          <div className="alerta ok">✅ Ligadas neste aparelho.</div>
          <div className="linha-botoes">
            <button className="botao secundario" disabled={busy} onClick={testar}>
              Mandar teste
            </button>
            <button className="botao perigo" disabled={busy} onClick={desligar}>
              Desligar
            </button>
          </div>
        </>
      )}
      {state === 'desligado' && (
        <button className="botao" disabled={busy} onClick={ligar}>
          {busy ? 'Ligando...' : '🔔 Ligar notificações neste aparelho'}
        </button>
      )}
      {state === 'bloqueado' && (
        <div className="alerta erro">
          As notificações estão bloqueadas para este site. Toque no cadeado ao lado do endereço → Permissões → Notificações → Permitir.
        </div>
      )}
      {state === 'ios-instalar' && (
        <div className="alerta info">
          No iPhone, primeiro coloque o Cofrinho na tela de início (Compartilhar → Adicionar à Tela de Início) e abra por lá.
        </div>
      )}
      {state === 'sem-suporte' && <div className="alerta info">Este navegador não aceita notificações. Use o Chrome no celular.</div>}
    </section>
  );
}

export function Profile() {
  const me = useMe().data!;
  const qc = useQueryClient();
  const nav = useNavigate();
  const temChibi = !!useBoneco(me.user.id);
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
    await disablePush().catch(() => {}); // este aparelho para de receber avisos desta conta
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
        <Link className="botao" to="/perfil/chibizinho" style={{ marginTop: 12 }}>
          🧸 {temChibi ? 'Vestir e ver a lojinha' : 'Meu chibizinho'}
        </Link>
        <div className="linha-botoes" style={{ marginTop: 12 }} hidden={temChibi}>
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
          {temChibi ? 'Seu chibizinho só aparece para vocês dois.' : 'Sua foto só aparece para vocês dois.'}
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

      {!me.partner && <InviteCard />}
      <nav className="cartao" aria-label="Mais opções">
        <Link className="atalho" to="/perfil/atualizacoes">
          <span aria-hidden>🕓</span>
          <b>Atualizações do sistema</b>
        </Link>
        <Link className="atalho" to="/lembretes">
          <span aria-hidden>⏰</span>
          <b>Lembretes programados</b>
        </Link>
        <Link className="atalho" to="/conferir">
          <span aria-hidden>🤖</span>
          <b>Conferir cálculos</b>
        </Link>
        <Link className="atalho" to="/entradas">
          <span aria-hidden>💰</span>
          <b>Entradas de dinheiro</b>
        </Link>
      </nav>
      <InstallApp />
      <Biometric />
      <Notifications />
      <ThemeChooser />
      <ChangePassword />
      <Sessions />
      <AssistantKeys />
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
