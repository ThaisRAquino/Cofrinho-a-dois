export type Tema = 'claro' | 'escuro' | 'sistema';

const KEY = 'cofrinho-tema';
const media = typeof window !== 'undefined' ? window.matchMedia('(prefers-color-scheme: dark)') : null;
let atual: Tema = 'sistema';

function pintar() {
  const escuro = atual === 'escuro' || (atual === 'sistema' && !!media?.matches);
  document.documentElement.dataset.tema = escuro ? 'escuro' : 'claro';
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', escuro ? '#311d57' : '#7c3aed');
}

/** Aplica o tema escolhido pela pessoa e lembra neste aparelho (para a tela de entrada já abrir certa). */
export function aplicarTema(tema: Tema) {
  atual = tema;
  try {
    localStorage.setItem(KEY, tema);
  } catch {
    /* modo privado */
  }
  pintar();
}

export function temaInicial() {
  let salvo: string | null = null;
  try {
    salvo = localStorage.getItem(KEY);
  } catch {
    /* modo privado */
  }
  atual = salvo === 'claro' || salvo === 'escuro' ? salvo : 'sistema';
  pintar();
  media?.addEventListener('change', pintar);
}

/** Cor da pessoa usada em texto: no escuro ela é clareada para o nome ficar fácil de ler. */
export function corNome(cor: string | undefined) {
  return cor && `color-mix(in srgb, ${cor} var(--cor-pessoa), white)`;
}
