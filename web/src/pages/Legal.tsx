import type { ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Footer } from '../components/Footer';

/** Versão atual dos termos. Se mudar, cada pessoa precisa aceitar de novo. */
export const TERMS_VERSION = 1;
const ATUALIZADO = '19 de dezembro de 2026';

function LegalPage({ title, children }: { title: string; children: ReactNode }) {
  const nav = useNavigate();
  return (
    <main className="app legal">
      <button className="botao-link" style={{ width: 'auto', padding: '8px 0', textAlign: 'left' }} onClick={() => (history.length > 1 ? nav(-1) : nav('/'))}>
        ← Voltar
      </button>
      <h1>{title}</h1>
      <p className="quando">Última atualização: {ATUALIZADO}</p>
      <section className="cartao">{children}</section>
      <Footer />
    </main>
  );
}

export function Terms() {
  return (
    <LegalPage title="Termos de uso">
      <p>
        Estes termos explicam as regras para usar o <b>Cofrinho a Dois</b>, um aplicativo para organizar as finanças de um casal: metas de
        economia, contas do mês, parcelas, gastos e comprovantes. Ao criar sua conta, você concorda com estes termos e com a{' '}
        <Link to="/privacidade">Política de privacidade</Link>.
      </p>

      <h2>1. Quem pode usar</h2>
      <ul>
        <li>Pessoas maiores de 18 anos.</li>
        <li>Cada conta é pessoal. Um casal tem no máximo duas pessoas, ligadas por um convite que vale 7 dias e só pode ser usado uma vez.</li>
      </ul>

      <h2>2. Sua conta e sua senha</h2>
      <ul>
        <li>Use uma senha forte (pelo menos 10 caracteres) e não compartilhe com ninguém.</li>
        <li>O app pede sua digital ou senha ao ser aberto e depois de alguns minutos parado. Não desative a trava de tela do seu celular.</li>
        <li>Se perceber um acesso que não reconhece, troque sua senha e desconecte os aparelhos em Perfil.</li>
        <li>Você recebe aviso no celular e por e-mail sempre que houver um novo acesso ou troca de senha.</li>
      </ul>

      <h2>3. O que é compartilhado no casal</h2>
      <p>
        O que você marca como <b>do casal</b> aparece para as duas pessoas, em tempo real. O que é <b>individual</b> aparece só para você,
        a não ser que você escolha mostrar. Sua foto de perfil aparece só para vocês dois.
      </p>

      <h2>4. Uso correto</h2>
      <ul>
        <li>Coloque só informações suas ou do casal. Não envie dados de outras pessoas sem autorização.</li>
        <li>Não tente acessar contas de outras pessoas, burlar a segurança ou sobrecarregar o sistema.</li>
        <li>Fotos e comprovantes enviados devem ser seus e não podem ter conteúdo ilegal.</li>
      </ul>

      <h2>5. Assistente e integrações</h2>
      <p>
        Você pode autorizar um assistente (por exemplo, um assistente virtual) a registrar informações para você. Esse acesso usa uma chave
        própria, que você pode cancelar a qualquer momento, tem limite de uso e não permite apagar o histórico em massa nem trocar senhas.
      </p>

      <h2>6. Natureza do serviço</h2>
      <ul>
        <li>O Cofrinho a Dois é uma ferramenta de organização. Ele não movimenta dinheiro, não acessa sua conta no banco e não faz pagamentos.</li>
        <li>Os valores e lembretes dependem do que vocês registram. Confira sempre datas e valores com o banco ou com quem cobra.</li>
        <li>Fazemos backup diário e testes de restauração, mas recomendamos guardar também os comprovantes importantes.</li>
      </ul>

      <h2>7. Encerrar a conta</h2>
      <p>
        Você pode pedir a exclusão da sua conta e dos seus dados a qualquer momento. Dados que precisam ser guardados por lei, se houver,
        ficam guardados só pelo tempo obrigatório.
      </p>

      <h2>8. Mudanças nestes termos</h2>
      <p>Se estes termos mudarem, você será avisado no app e precisará aceitar a nova versão para continuar usando.</p>

      <h2>9. Lei aplicável</h2>
      <p>
        Estes termos seguem as leis do Brasil, incluindo a Lei Geral de Proteção de Dados (LGPD, Lei nº 13.709/2018) e o Marco Civil da
        Internet (Lei nº 12.965/2014).
      </p>

      <h2>10. Responsável</h2>
      <p>
        O Cofrinho a Dois foi desenvolvido e projetado por <b>Thais R. Aquino</b>, responsável pelo tratamento dos dados. Dúvidas e pedidos
        podem ser feitos diretamente a ela.
      </p>
    </LegalPage>
  );
}

export function Privacy() {
  return (
    <LegalPage title="Política de privacidade">
      <p>
        Esta política explica, de forma simples, quais dados o <b>Cofrinho a Dois</b> usa, por que, onde ficam guardados e quais são os seus
        direitos pela <b>LGPD</b> (Lei nº 13.709/2018).
      </p>

      <h2>1. Dados que usamos</h2>
      <ul>
        <li>
          <b>Cadastro:</b> nome, e-mail e senha. A senha é guardada de forma embaralhada (Argon2), ninguém consegue ler.
        </li>
        <li>
          <b>Perfil:</b> foto (opcional), cor e tema escolhidos.
        </li>
        <li>
          <b>Finanças:</b> metas, contas, vencimentos, parcelas, gastos, formas de pagamento, comentários e comprovantes que vocês registram.
        </li>
        <li>
          <b>Segurança:</b> aparelhos conectados (tipo de navegador e celular), datas de acesso e o histórico de alterações.
        </li>
      </ul>
      <p>Não usamos seus dados para propaganda, não vendemos e não compartilhamos com terceiros para outros fins.</p>

      <h2>2. Para que usamos</h2>
      <ul>
        <li>Fazer o app funcionar: mostrar e sincronizar as informações entre vocês dois (execução do serviço, art. 7º, V).</li>
        <li>Mandar lembretes de vencimento e avisos de segurança (execução do serviço e legítimo interesse em proteger sua conta).</li>
        <li>Manter backups para que nada se perca.</li>
      </ul>

      <h2>3. Permissões do celular</h2>
      <ul>
        <li>
          <b>Câmera e fotos:</b> só são usadas quando você escolhe tirar ou enviar uma foto (perfil ou comprovante). O app não acessa sua
          galeria sozinho.
        </li>
        <li>
          <b>Notificações:</b> só são ativadas se você permitir. Você pode desligar a qualquer momento em Perfil ou nas configurações do
          celular.
        </li>
        <li>
          <b>Digital / biometria:</b> quem confere a digital é o próprio celular. O app recebe apenas uma confirmação assinada; sua digital
          nunca sai do aparelho e nunca é guardada por nós.
        </li>
        <li>
          <b>Armazenamento do aparelho:</b> usado só para o app abrir mais rápido, lembrar o tema e guardar rascunhos do que você estiver
          digitando.
        </li>
      </ul>

      <h2>4. Cookies</h2>
      <p>
        Usamos apenas um cookie essencial, que mantém você conectado com segurança (protegido contra acesso por scripts). Não usamos cookies de
        propaganda nem de rastreamento.
      </p>

      <h2>5. Onde os dados ficam e com quem são compartilhados</h2>
      <ul>
        <li>
          <b>Hospedagem e banco de dados:</b> Railway (servidores nos Estados Unidos), com conexão criptografada (HTTPS). Isso é uma
          transferência internacional de dados, feita com fornecedor que adota medidas de segurança adequadas (art. 33 da LGPD).
        </li>
        <li>
          <b>Notificações:</b> são entregues pelo serviço do próprio celular (Google ou Apple), que recebe apenas o texto do aviso.
        </li>
        <li>
          <b>E-mails:</b> enviados por um provedor de e-mail transacional, só para avisos de segurança e recuperação de senha.
        </li>
        <li>Dentro do casal, cada pessoa vê o que é do casal e o que a outra escolheu mostrar.</li>
      </ul>

      <h2>6. Por quanto tempo guardamos</h2>
      <ul>
        <li>Enquanto sua conta existir.</li>
        <li>Backups: diários por 30 dias e um por mês por 12 meses. Depois disso são apagados automaticamente.</li>
        <li>Ao excluir a conta, seus dados saem do sistema e deixam de existir nos backups conforme eles vencem.</li>
      </ul>

      <h2>7. Como protegemos</h2>
      <ul>
        <li>Conexão sempre criptografada (HTTPS) e senha embaralhada com Argon2.</li>
        <li>Bloqueio do app com digital ou senha, limite de tentativas e aviso de novos acessos.</li>
        <li>Fotos e comprovantes em armazenamento privado, abertos só por links temporários para quem é do casal.</li>
        <li>Backup diário com teste de restauração.</li>
      </ul>

      <h2>8. Seus direitos (art. 18 da LGPD)</h2>
      <p>Você pode, a qualquer momento:</p>
      <ul>
        <li>confirmar se tratamos seus dados e ter acesso a eles;</li>
        <li>corrigir dados incompletos ou errados;</li>
        <li>pedir uma cópia dos seus dados (portabilidade);</li>
        <li>pedir a exclusão dos seus dados e da sua conta;</li>
        <li>saber com quem seus dados são compartilhados;</li>
        <li>revogar consentimentos, como notificações e biometria.</li>
      </ul>
      <p>
        Você também pode reclamar à Autoridade Nacional de Proteção de Dados (ANPD) em <a href="https://www.gov.br/anpd" target="_blank" rel="noreferrer">gov.br/anpd</a>.
      </p>

      <h2>9. Responsável pelos dados</h2>
      <p>
        <b>Thais R. Aquino</b>, que desenvolveu e projetou o Cofrinho a Dois, é a controladora dos dados. Pedidos sobre seus dados podem ser
        feitos diretamente a ela.
      </p>
    </LegalPage>
  );
}
