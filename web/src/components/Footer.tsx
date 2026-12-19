import { Link } from 'react-router-dom';

/** Rodapé com LGPD, links dos termos e autoria. */
export function Footer() {
  return (
    <footer className="rodape">
      <p className="rodape-lgpd">
        <span aria-hidden>🛡️</span> Seus dados são protegidos conforme a <b>LGPD</b> (Lei nº 13.709/2018).
      </p>
      <p>
        <Link to="/termos">Termos de uso</Link> · <Link to="/privacidade">Política de privacidade</Link>
      </p>
      <p className="rodape-autoria">
        Cofrinho a Dois © {new Date().getFullYear()} · Desenvolvido e projetado por <b>Thais R. Aquino</b>
      </p>
    </footer>
  );
}
