import { useEffect, useState } from 'react';
import { useMe } from '../hooks';
import { ApiError, post } from '../api';
import { biometricAvailable, biometricOnThisDevice, registerBiometric } from '../biometric';
import { currentSubscription, enablePush, isInstalled, pushSupported } from '../push';
import { canPromptInstall, promptInstall } from './InstallApp';

type Step = 'digital' | 'avisos' | 'instalar';

const NEVER = (s: Step, uid: string) => `cofrinho-nao-perguntar:${s}:${uid}`;
const LATER = (s: Step) => `cofrinho-depois:${s}`;

function flag(store: Storage, key: string) {
  try {
    return store.getItem(key) === '1';
  } catch {
    return false;
  }
}
function setFlag(store: Storage, key: string) {
  try {
    store.setItem(key, '1');
  } catch {
    /* ok */
  }
}

/**
 * Convites que aparecem sozinhos depois de entrar: digital, avisos no celular e instalar o app.
 * Um por vez. "Agora não" vale até a próxima abertura do app; "Não perguntar mais" vale para sempre neste aparelho.
 */
export function Welcome() {
  const me = useMe().data!;
  const uid = me.user.id;
  const [step, setStep] = useState<Step | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function nextStep(): Promise<Step | null> {
    const skip = (s: Step) => flag(localStorage, NEVER(s, uid)) || flag(sessionStorage, LATER(s));
    if (!skip('digital') && !biometricOnThisDevice(uid) && (await biometricAvailable())) return 'digital';
    if (!skip('avisos') && pushSupported() && Notification.permission !== 'denied') {
      const sub = await currentSubscription();
      if (!sub || Notification.permission !== 'granted') return 'avisos';
    }
    if (!skip('instalar') && !isInstalled() && canPromptInstall()) return 'instalar';
    return null;
  }

  useEffect(() => {
    if (me.user.isDemo) return;
    const t = setTimeout(() => nextStep().then(setStep), 800); // deixa a tela carregar antes
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uid]);

  async function advance() {
    setMsg(null);
    setStep(await nextStep());
  }
  function later() {
    if (step) setFlag(sessionStorage, LATER(step));
    advance();
  }
  function never() {
    if (step) setFlag(localStorage, NEVER(step, uid));
    advance();
  }

  async function accept() {
    setBusy(true);
    setMsg(null);
    try {
      if (step === 'digital') {
        await registerBiometric(uid);
        setMsg({ ok: true, text: 'Digital ativada. Na próxima vez, basta usar a digital para desbloquear.' });
        setTimeout(advance, 1800);
      } else if (step === 'avisos') {
        const r = await enablePush();
        if (r === 'ok') {
          await post('/api/push/test').catch(() => {});
          setMsg({ ok: true, text: 'Avisos ativados. Enviamos uma notificação de teste.' });
          setTimeout(advance, 1800);
        } else if (r === 'denied') {
          setMsg({
            ok: false,
            text: 'A permissão foi negada. Para ativar depois: toque no cadeado ao lado do endereço do site → Permissões → Notificações → Permitir.',
          });
        } else {
          setMsg({ ok: false, text: 'Este navegador não permite notificações. Use o Chrome ou instale o app.' });
        }
      } else if (step === 'instalar') {
        await promptInstall();
        advance();
      }
    } catch (e) {
      setMsg({ ok: false, text: e instanceof ApiError ? e.message : 'Não foi possível concluir agora. Você pode tentar de novo pelo Perfil.' });
    } finally {
      setBusy(false);
    }
  }

  if (!step) return null;
  const c = CONTENT[step];
  return (
    <div className="janela-fundo" role="presentation">
      <div className="janela" role="dialog" aria-modal="true" aria-labelledby="janela-titulo">
        <div className="janela-icone" aria-hidden>
          {c.icon}
        </div>
        <h2 id="janela-titulo">{c.title}</h2>
        <p>{c.text}</p>
        {c.note && <p className="dica-suave" style={{ marginTop: 0 }}>{c.note}</p>}
        {msg && <div className={`alerta ${msg.ok ? 'ok' : 'erro'}`}>{msg.text}</div>}
        <button className="botao" disabled={busy} onClick={accept}>
          {busy ? 'Aguarde...' : c.yes}
        </button>
        <button className="botao secundario" style={{ marginTop: 10 }} disabled={busy} onClick={later}>
          Agora não
        </button>
        <button className="botao-link" disabled={busy} onClick={never}>
          Não perguntar mais neste aparelho
        </button>
      </div>
    </div>
  );
}

const CONTENT: Record<Step, { icon: string; title: string; text: string; note?: string; yes: string }> = {
  digital: {
    icon: '👆',
    title: 'Desbloquear com a digital?',
    text: 'Por segurança, o app pede confirmação sempre que é aberto. Com a digital, basta encostar o dedo em vez de digitar a senha.',
    note: 'A digital é verificada pelo próprio celular e não é enviada nem armazenada pelo Cofrinho.',
    yes: 'Ativar digital',
  },
  avisos: {
    icon: '🔔',
    title: 'Ativar avisos no celular?',
    text: 'Receba um aviso quando uma conta estiver perto do vencimento e sempre que houver um novo acesso à sua conta.',
    note: 'Ao tocar em Ativar, o celular vai pedir sua permissão. Você pode desativar a qualquer momento no Perfil.',
    yes: 'Ativar avisos',
  },
  instalar: {
    icon: '📲',
    title: 'Instalar o app na tela inicial?',
    text: 'O Cofrinho fica com um ícone no celular, abre em tela cheia e recebe os avisos com mais facilidade.',
    yes: 'Instalar',
  },
};
