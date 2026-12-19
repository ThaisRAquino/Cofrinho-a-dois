import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { ApiError, post } from '../api';
import { Brand } from './Login';
import { TERMS_VERSION } from './Legal';
import { Footer } from '../components/Footer';

/** Aparece uma vez para quem ainda não aceitou a versão atual dos termos. */
export function AcceptTerms() {
  const qc = useQueryClient();
  const [aceite, setAceite] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function ok() {
    setBusy(true);
    setError(null);
    try {
      await post('/api/profile/accept-terms', { version: TERMS_VERSION });
      await qc.invalidateQueries({ queryKey: ['me'] });
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Não deu certo. Tente de novo.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="tela-login">
      <Brand subtitle="Atualizamos nossas regras de segurança e privacidade" />
      <section className="cartao">
        {error && <div className="alerta erro">{error}</div>}
        <p style={{ marginTop: 0 }}>
          Para proteger os dados de vocês, o Cofrinho a Dois agora tem Termos de uso e Política de privacidade, seguindo a LGPD. Eles explicam
          quais dados usamos, as permissões do celular (fotos, notificações e digital) e os seus direitos.
        </p>
        <label className="aceite">
          <input type="checkbox" checked={aceite} onChange={(e) => setAceite(e.target.checked)} />
          <span>
            Li e aceito os <Link to="/termos">Termos de uso</Link> e a <Link to="/privacidade">Política de privacidade</Link>.
          </span>
        </label>
        <button className="botao" disabled={!aceite || busy} onClick={ok}>
          {busy ? 'Salvando...' : 'Continuar'}
        </button>
      </section>
      <Footer />
    </main>
  );
}
