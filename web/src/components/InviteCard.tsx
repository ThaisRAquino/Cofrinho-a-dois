import { useState } from 'react';
import { ApiError, del, post } from '../api';
import { toast } from './Layout';

/** Convite para a outra pessoa do casal criar a conta (fica no Perfil). */
export function InviteCard() {
  const [link, setLink] = useState<{ url: string; expiresAt: string } | null>(null);
  const [busy, setBusy] = useState(false);
  async function gerar() {
    setBusy(true);
    try {
      setLink(await post('/api/couple/invites'));
    } catch (e) {
      toast(e instanceof ApiError ? e.message : 'Não consegui gerar o convite.');
    } finally {
      setBusy(false);
    }
  }
  async function compartilhar() {
    if (!link) return;
    const texto = `Vem cuidar do nosso dinheiro comigo no Cofrinho a Dois 💜 ${link.url}`;
    if (navigator.share) {
      try {
        await navigator.share({ title: 'Cofrinho a Dois', text: texto });
        return;
      } catch {
        /* cancelou */
      }
    }
    window.open(`https://wa.me/?text=${encodeURIComponent(texto)}`, '_blank', 'noopener');
  }
  async function copiar() {
    if (!link) return;
    await navigator.clipboard?.writeText(link.url);
    toast('Link copiado!');
  }
  return (
    <section className="cartao suave" aria-labelledby="convite-titulo">
      <h2 id="convite-titulo">Convide seu amor 💌</h2>
      <p style={{ marginTop: 0 }}>Gere um link e mande para a outra pessoa criar a conta dela. O link vale 7 dias e só pode ser usado uma vez.</p>
      {link ? (
        <>
          <input type="text" readOnly value={link.url} aria-label="Link do convite" onFocus={(e) => e.target.select()} style={{ marginBottom: 10 }} />
          <div className="linha-botoes">
            <button className="botao" onClick={compartilhar}>
              Enviar
            </button>
            <button className="botao secundario" onClick={copiar}>
              Copiar
            </button>
          </div>
          <button
            className="botao texto"
            style={{ marginTop: 6 }}
            onClick={async () => {
              await del('/api/couple/invites');
              setLink(null);
              toast('Convite cancelado.');
            }}
          >
            Cancelar convite
          </button>
        </>
      ) : (
        <button className="botao" onClick={gerar} disabled={busy}>
          {busy ? 'Gerando...' : 'Gerar link de convite'}
        </button>
      )}
    </section>
  );
}

