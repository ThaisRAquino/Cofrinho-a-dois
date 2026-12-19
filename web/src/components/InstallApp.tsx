import { useEffect, useState } from 'react';
import { isInstalled, isIos } from '../push';

// O Chrome avisa uma vez que o app pode ser instalado; guardamos o aviso para usar no botão.
let deferred: any = null;
const subs = new Set<() => void>();
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferred = e;
    subs.forEach((f) => f());
  });
  window.addEventListener('appinstalled', () => {
    deferred = null;
    subs.forEach((f) => f());
  });
}

export const canPromptInstall = () => !!deferred;
export async function promptInstall() {
  if (!deferred) return;
  deferred.prompt();
  await deferred.userChoice.catch(() => null);
  deferred = null;
  subs.forEach((f) => f());
}

/** Cartão "Instalar o app": botão quando o navegador deixa, senão o passo a passo do aparelho. */
export function InstallApp({ compact = false }: { compact?: boolean }) {
  const [, force] = useState(0);
  const [installed, setInstalled] = useState(isInstalled());
  useEffect(() => {
    const f = () => {
      force((n) => n + 1);
      setInstalled(isInstalled());
    };
    subs.add(f);
    return () => {
      subs.delete(f);
    };
  }, []);

  if (installed) return compact ? null : <div className="alerta ok">✅ Você está usando o app instalado.</div>;
  const android = /android/i.test(navigator.userAgent);
  if (compact && !deferred && !isIos()) return null;

  async function instalar() {
    if (!deferred) return;
    deferred.prompt();
    await deferred.userChoice.catch(() => null);
    deferred = null;
    force((n) => n + 1);
  }

  return (
    <section className="cartao" aria-labelledby="instalar">
      <h2 id="instalar">📲 Instalar o app no celular</h2>
      <p style={{ marginTop: 0 }}>Fica com ícone na tela inicial, abre em tela cheia e recebe as notificações.</p>
      {deferred ? (
        <button className="botao" onClick={instalar}>
          Instalar o Cofrinho
        </button>
      ) : isIos() ? (
        <ol className="passos">
          <li>Abra este site no <b>Safari</b>.</li>
          <li>
            Toque em <b>Compartilhar</b> (o quadrado com a setinha para cima).
          </li>
          <li>
            Toque em <b>Adicionar à Tela de Início</b>.
          </li>
        </ol>
      ) : android ? (
        <ol className="passos">
          <li>
            No Chrome, toque nos <b>três pontinhos ⋮</b> no canto de cima.
          </li>
          <li>
            Toque em <b>Instalar app</b> (ou <b>Adicionar à tela inicial</b>).
          </li>
          <li>
            Confirme em <b>Instalar</b>.
          </li>
        </ol>
      ) : (
        <p>
          No computador, clique no ícone de instalar na barra de endereço do Chrome ou Edge (um monitor com uma setinha), ou abra o site no
          celular.
        </p>
      )}
    </section>
  );
}
