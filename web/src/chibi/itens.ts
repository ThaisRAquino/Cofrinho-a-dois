/** Aparência dos itens da lojinha. Nome e preço vêm do servidor (server/lib/lojinha.ts), ligados pelo id. */
export interface Peca {
  id: string;
  svg: string;
  /** Tamanho da textura. */
  tw: number;
  th: number;
  /** Largura em relação à base (cabeça, óculos ou peito). */
  escala: number;
  /** Ponto do desenho que encosta na âncora (0 a 1). */
  ax: number;
  ay: number;
  /** Deslocamento em % da base. */
  dx: number;
  dy: number;
  cor?: string;
  cor2?: string;
  estampa?: 'listras' | 'coracoes' | 'noel';
  atras?: Peca;
}

const svg = (vb: string, corpo: string, defs = '') => {
  const [, , w, h] = vb.split(' ').map(Number);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb}" width="${w * 2}" height="${h * 2}"><defs>${defs}</defs><g stroke-linejoin="round" stroke-linecap="round">${corpo}</g></svg>`;
};
const grad = (id: string, a: string, b: string, c?: string) =>
  `<linearGradient id="${id}" x1="0" y1="0" x2=".35" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="${c ? 0.5 : 1}" stop-color="${b}"/>${c ? `<stop offset="1" stop-color="${c}"/>` : ''}</linearGradient>`;
const TR = '#4a2433';

function peca(id: string, vb: string, corpo: string, o: Partial<Peca> & { defs?: string }): Peca {
  const [, , w, h] = vb.split(' ').map(Number);
  const k = 440 / Math.max(w, h);
  return { id, svg: svg(vb, corpo, o.defs), tw: Math.round(w * k), th: Math.round(h * k), escala: 1, ax: 0.5, ay: 0.5, dx: 0, dy: 0, ...o };
}
const cor = (id: string, c: string, extra: Partial<Peca> = {}): Peca => ({ id, svg: '', tw: 0, th: 0, escala: 1, ax: 0, ay: 0, dx: 0, dy: 0, cor: c, ...extra });
const coracao = (x: number, y: number, s: number, f: string, extra = '') =>
  `<path transform="translate(${x} ${y}) scale(${s})" d="M0 8C-14-2-10-12-4-12 -1-12 0-9 0-8 0-9 1-12 4-12 10-12 14-2 0 8Z" fill="${f}" ${extra}/>`;
const flor = (x: number, y: number, s: number, f: string, meio = '#ffd45e') =>
  `<g transform="translate(${x} ${y}) scale(${s})">${[0, 72, 144, 216, 288].map((a) => `<ellipse rx="7" ry="10" cy="-10" transform="rotate(${a})" fill="${f}" stroke="${TR}" stroke-width="1.6"/>`).join('')}<circle r="6" fill="${meio}" stroke="${TR}" stroke-width="1.6"/></g>`;

const TUDO: Peca[] = [
  // ---- cabelos (cor)
  cor('cabelo-rosa', '#f27bb5'),
  cor('cabelo-azul', '#5b8def'),
  cor('cabelo-castanho', '#7a4a2e'),
  cor('cabelo-ruivo', '#cf5a2c'),
  cor('cabelo-loiro', '#e3b565'),
  cor('cabelo-menta', '#58c9a4'),
  cor('cabelo-roxo', '#8a2fb5'),
  cor('cabelo-galaxia', '#ff7ac6', { cor2: '#4c5bff' }),
  // ---- roupas
  cor('roupa-rosa', '#f59ac0'),
  cor('roupa-menta', '#8fd9bd'),
  cor('roupa-azul', '#7fb0f2'),
  cor('roupa-amarela', '#f6cf6a'),
  cor('roupa-vermelha', '#d9434f'),
  cor('roupa-preta', '#3b3440'),
  cor('roupa-listrada', '#5a7fd6', { estampa: 'listras' }),
  cor('roupa-coracoes', '#e0558f', { estampa: 'coracoes' }),
  cor('roupa-natal', '#d3202f', { estampa: 'noel' }),
  cor('baixo-natal', '#c91d2d'),
  cor('baixo-azul', '#4d78b8'),
  cor('baixo-lilas', '#b79be6'),
  cor('baixo-preto', '#3d3642'),
  cor('baixo-vermelho', '#cf4754'),
  // ---- cabeça (base = topo da cabeça, largura 400)
  peca('laco', '0 0 120 80',
    `<path d="M58 40C40 8 14 4 8 14 2 26 4 58 12 66 22 74 44 62 58 40Z" fill="url(#a)" stroke="${TR}" stroke-width="3"/><path d="M62 40C80 8 106 4 112 14 118 26 116 58 108 66 98 74 76 62 62 40Z" fill="url(#a)" stroke="${TR}" stroke-width="3"/><path d="M50 40C38 34 26 34 18 38M70 40C82 34 94 34 102 38" stroke="#c23f78" stroke-width="3" fill="none"/><rect x="49" y="28" width="22" height="25" rx="9" fill="#ff8fbd" stroke="${TR}" stroke-width="3"/><path d="M18 18C24 12 34 16 40 22M80 22C86 16 94 12 101 17" stroke="#fff" stroke-opacity=".7" stroke-width="4" fill="none"/>`,
    { defs: grad('a', '#ff9fc8', '#f0609b'), escala: 0.42, dx: 27, dy: 14 }),
  peca('tiara-flores', '0 0 260 90',
    `<path d="M14 78Q130 -8 246 78" fill="none" stroke="#5d9c62" stroke-width="7"/><path d="M40 52l-10-10M78 30l-6-13M182 30l7-13M220 52l10-9" stroke="#5d9c62" stroke-width="6"/>${flor(30, 66, 1.1, '#ff9fc8')}${flor(66, 42, 1.25, '#fff')}${flor(106, 27, 1.4, '#c79bff')}${flor(152, 27, 1.45, '#ff9fc8')}${flor(194, 42, 1.25, '#fff')}${flor(231, 66, 1.1, '#c79bff')}`,
    { escala: 1.02, dy: 24, ay: 0.4 }),
  peca('orelhinhas', '0 0 260 110',
    `<path d="M24 104C10 56 20 18 34 10 60 14 86 44 94 74Z" fill="url(#a)" stroke="${TR}" stroke-width="4"/><path d="M36 84C28 54 34 34 40 28 56 34 70 52 76 70Z" fill="#ffb3d0"/><path d="M236 104C250 56 240 18 226 10 200 14 174 44 166 74Z" fill="url(#a)" stroke="${TR}" stroke-width="4"/><path d="M224 84C232 54 226 34 220 28 204 34 190 52 184 70Z" fill="#ffb3d0"/>`,
    { defs: grad('a', '#6b5a78', '#3e3148'), escala: 0.95, dy: 4, ay: 0.55 }),
  peca('festa', '0 0 120 150',
    `<path d="M60 12L104 134Q60 152 16 134Z" fill="url(#a)" stroke="${TR}" stroke-width="4"/><path d="M50 44Q62 52 74 48M38 76Q62 90 84 78M26 108Q60 126 96 110" stroke="#fff" stroke-width="7" fill="none" stroke-opacity=".85"/><circle cx="60" cy="14" r="12" fill="#ffd45e" stroke="${TR}" stroke-width="4"/>`,
    { defs: grad('a', '#8ec9ff', '#a66cf0'), escala: 0.36, dx: 4, dy: 9, ay: 0.95 }),
  peca('gorro-natal', '0 0 300 210',
    `<path d="M34 158C34 84 84 22 152 18 206 14 250 46 268 104 272 118 258 126 250 114 240 96 226 84 212 82 226 104 234 128 236 156Z" fill="url(#a)" stroke="${TR}" stroke-width="5"/><path d="M212 82C196 70 172 66 156 72M206 156C206 136 200 116 190 102" stroke="#9c1a28" stroke-width="5" fill="none" stroke-opacity=".7"/><path d="M116 38C86 54 64 84 58 122" stroke="#ff9a9a" stroke-width="9" fill="none" stroke-opacity=".65"/><path d="M22 170C12 150 24 136 42 142 50 128 70 126 80 134 92 122 114 120 124 129 138 119 158 120 168 130 182 122 202 126 208 137 224 131 244 138 246 152 258 166 248 184 232 182 222 194 204 192 196 182 184 190 166 188 158 178 146 186 126 185 118 177 106 188 88 188 80 180 68 194 48 196 42 184 30 188 22 182 22 170Z" fill="url(#b)" stroke="${TR}" stroke-width="5"/><path d="M262 92c12-6 26 2 27 14 9 9 5 24-7 28-8 10-24 8-29-3-12-4-15-19-6-28-1-6 6-12 15-11Z" fill="url(#b)" stroke="${TR}" stroke-width="5"/>`,
    { defs: grad('a', '#f0474f', '#b81c2c') + grad('b', '#ffffff', '#e6dff0'), escala: 1.2, dy: 34, dx: -3, ay: 0.8 }),
  peca('fone', '0 0 280 200',
    `<path d="M28 160C20 20 260 20 252 160" fill="none" stroke="${TR}" stroke-width="22"/><path d="M28 160C20 20 260 20 252 160" fill="none" stroke="url(#a)" stroke-width="14"/><rect x="6" y="128" width="42" height="66" rx="20" fill="url(#a)" stroke="${TR}" stroke-width="4"/><rect x="232" y="128" width="42" height="66" rx="20" fill="url(#a)" stroke="${TR}" stroke-width="4"/><path d="M18 144v24M262 144v24" stroke="#fff" stroke-opacity=".7" stroke-width="5"/>`,
    { defs: grad('a', '#ffb0d6', '#b06cf0'), escala: 1.58, dy: 2, dx: 3, ay: 0.22 }),
  peca('aureola', '0 0 200 70',
    `<ellipse cx="100" cy="35" rx="84" ry="22" fill="none" stroke="#fff2b0" stroke-opacity=".5" stroke-width="24"/><ellipse cx="100" cy="35" rx="84" ry="22" fill="none" stroke="#c98a1b" stroke-width="13"/><ellipse cx="100" cy="35" rx="84" ry="22" fill="none" stroke="url(#a)" stroke-width="8"/>`,
    { defs: grad('a', '#fff6c4', '#ffcf47'), escala: 0.56, dy: -7 }),
  peca('coroa', '0 0 180 120',
    `<path d="M20 104L10 34 52 64 90 12 128 64 170 34 160 104Q90 122 20 104Z" fill="url(#a)" stroke="#7a4a10" stroke-width="5"/><path d="M22 92Q90 110 158 92" stroke="#b9770f" stroke-width="5" fill="none"/><circle cx="10" cy="32" r="8" fill="#ff7ab0" stroke="#7a4a10" stroke-width="3"/><circle cx="170" cy="32" r="8" fill="#ff7ab0" stroke="#7a4a10" stroke-width="3"/><circle cx="90" cy="12" r="9" fill="#9b6bff" stroke="#7a4a10" stroke-width="3"/>${coracao(90, 78, 1.3, '#ff5c97', 'stroke="#7a4a10" stroke-width="2"')}<circle cx="48" cy="82" r="6" fill="#7fe0ff"/><circle cx="132" cy="82" r="6" fill="#7fe0ff"/><path d="M30 60L36 86" stroke="#fff" stroke-width="5" stroke-opacity=".75"/>`,
    { defs: grad('a', '#fff0a8', '#ffc93c', '#e79a1c'), escala: 0.52, dy: 11, dx: 1, ay: 0.95 }),
  // ---- rosto (base = 2x a distância dos olhos; cada lente a 25% e 75%)
  peca('oculos-coracao', '0 0 200 100',
    `<path d="M88 40Q100 32 112 40" stroke="#b01e58" stroke-width="6" fill="none"/>${[50, 150].map((x) => coracao(x, 54, 3.5, 'url(#a)', 'stroke="#b01e58" stroke-width="1.7"') + `<path d="M${x - 27} 28Q${x - 20} 18 ${x - 11} 20" stroke="#fff" stroke-width="5" stroke-opacity=".8" fill="none"/>`).join('')}`,
    { defs: `<linearGradient id="a" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ff5c9a" stop-opacity=".93"/><stop offset="1" stop-color="#ff9ac2" stop-opacity=".82"/></linearGradient>` }),
  peca('oculos-escuros', '0 0 200 90',
    `<path d="M84 34Q100 26 116 34" stroke="#17121c" stroke-width="7" fill="none"/>${[50, 150].map((x) => `<path d="M${x - 40} 20Q${x} 10 ${x + 40} 20 Q${x + 42} 58 ${x + 22} 72 Q${x} 82 ${x - 22} 72 Q${x - 42} 58 ${x - 40} 20Z" fill="url(#a)" stroke="#17121c" stroke-width="6"/><path d="M${x - 28} 30L${x - 10} 26M${x - 28} 42L${x - 16} 39" stroke="#fff" stroke-width="5" stroke-opacity=".55"/>`).join('')}`,
    { defs: `<linearGradient id="a" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#241c2e"/><stop offset="1" stop-color="#6f5a93" stop-opacity=".95"/></linearGradient>`, ay: 0.46 }),
  peca('bochechas', '0 0 200 60',
    `${[34, 166].map((x) => `<ellipse cx="${x}" cy="30" rx="26" ry="15" fill="url(#a)"/><path d="M${x - 11} 34l4-9M${x} 34l4-9M${x + 11} 34l4-9" stroke="#f0608c" stroke-width="2.6"/>`).join('')}`,
    { defs: `<radialGradient id="a"><stop offset="0" stop-color="#ff6f9c" stop-opacity=".75"/><stop offset="1" stop-color="#ff6f9c" stop-opacity="0"/></radialGradient>`, dy: 20 }),
  // ---- pescoço (base = peito, largura 260)
  peca('gravatinha', '0 0 120 70',
    `<path d="M56 35C40 10 18 6 10 12 4 24 4 46 10 58 18 64 40 60 56 35ZM64 35C80 10 102 6 110 12 116 24 116 46 110 58 102 64 80 60 64 35Z" fill="url(#a)" stroke="${TR}" stroke-width="3.5"/><rect x="49" y="23" width="22" height="24" rx="7" fill="#f06a77" stroke="${TR}" stroke-width="3.5"/>${[[24, 24], [28, 44], [92, 24], [96, 44]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="3.6" fill="#fff"/>`).join('')}`,
    { defs: grad('a', '#f47782', '#cf3347'), escala: 0.46, dy: 3 }),
  peca('cachecol', '0 0 240 170',
    `<path d="M136 48L176 50 192 146 150 156Z" fill="url(#a)" stroke="${TR}" stroke-width="4"/><path d="M150 152l-3 14M162 150l-1 14M174 148l2 14M186 146l4 13" stroke="#f28a5b" stroke-width="5"/><path d="M144 92L184 86M148 116L188 110" stroke="#ffe3c9" stroke-width="8"/><path d="M12 30Q120 84 228 26 240 44 226 58 120 116 16 62 2 48 12 30Z" fill="url(#a)" stroke="${TR}" stroke-width="4"/><path d="M50 48L46 74M94 60L92 88M146 60L150 88M190 46L196 72" stroke="#ffe3c9" stroke-width="8"/>`,
    { defs: grad('a', '#ffb07f', '#e8693f'), escala: 1.42, ay: 0.3 }),
  peca('colar-coracao', '0 0 160 120',
    `<path d="M14 8Q30 82 80 84 130 82 146 8" fill="none" stroke="#b9770f" stroke-width="6"/><path d="M14 8Q30 82 80 84 130 82 146 8" fill="none" stroke="#ffd45e" stroke-width="3" stroke-dasharray="1 6"/>${coracao(80, 94, 1.9, '#ff5c97', 'stroke="#8c1f4c" stroke-width="1.8"')}<path d="M69 78Q71 74 75 75" stroke="#fff" stroke-width="3"/>`,
    { escala: 0.6, ay: 0.2, dy: 1 }),
  peca('medalha', '0 0 140 170',
    `<path d="M20 6L62 98 78 98 120 6 96 6 70 70 44 6Z" fill="url(#b)" stroke="${TR}" stroke-width="3.5"/><circle cx="70" cy="122" r="38" fill="url(#a)" stroke="#7a4a10" stroke-width="5"/><circle cx="70" cy="122" r="27" fill="none" stroke="#b9770f" stroke-width="3"/>${coracao(70, 126, 1.6, '#fff8dc', 'stroke="#b9770f" stroke-width="1.6"')}<path d="M44 108Q50 94 62 91" stroke="#fff" stroke-opacity=".85" stroke-width="5" fill="none"/>`,
    { defs: grad('a', '#fff0a8', '#ffc93c', '#e79a1c') + grad('b', '#b48bff', '#7a45d8'), escala: 0.5, ay: 0.04, dy: -2 }),
  // ---- objetos das reações
  peca('caderno', '0 0 220 170',
    `<path d="M12 34Q62 18 110 34 158 18 208 34V148Q158 132 110 148 62 132 12 148Z" fill="#8d5fd3" stroke="${TR}" stroke-width="5"/><path d="M20 30Q66 16 110 32V138Q66 122 20 136Z" fill="#fffaf2" stroke="${TR}" stroke-width="3"/><path d="M200 30Q154 16 110 32V138Q154 122 200 136Z" fill="#fff" stroke="${TR}" stroke-width="3"/><path d="M36 52Q66 44 94 54M36 72Q66 64 94 74M36 92Q66 84 86 92M126 54Q154 44 184 52M126 74Q150 66 172 70" stroke="#c9b3ea" stroke-width="5" fill="none"/>${coracao(160, 104, 1.1, '#ff8fbd')}`,
    { escala: 0.92 }),
  peca('lapis', '0 0 60 200',
    `<path d="M18 40H42V160L30 192 18 160Z" fill="#ffc94d" stroke="${TR}" stroke-width="4"/><path d="M18 160L30 192 42 160Z" fill="#ffe7c2" stroke="${TR}" stroke-width="4"/><path d="M26 181L30 192 34 181Z" fill="${TR}"/><rect x="16" y="14" width="28" height="22" rx="8" fill="#ff8fbd" stroke="${TR}" stroke-width="4"/><path d="M26 44V156" stroke="#fff" stroke-opacity=".6" stroke-width="4"/>`,
    { escala: 0.2 }),
  peca('caneca', '0 0 150 130',
    `<path d="M106 48C142 40 146 92 104 94" fill="none" stroke="${TR}" stroke-width="17"/><path d="M106 48C142 40 146 92 104 94" fill="none" stroke="#ffb3d0" stroke-width="9"/><path d="M18 26H110V96Q108 120 64 120 20 120 18 96Z" fill="url(#a)" stroke="${TR}" stroke-width="5"/><ellipse cx="64" cy="27" rx="46" ry="11" fill="#8a4f33" stroke="${TR}" stroke-width="5"/>${coracao(64, 78, 1.8, '#fff')}<path d="M30 46V92" stroke="#fff" stroke-opacity=".7" stroke-width="6"/>`,
    { defs: grad('a', '#ffc6dd', '#f48ab6'), escala: 0.6 }),
];
const MAPA = new Map(TUDO.map((p) => [p.id, p]));
export const acessorio = (id: string): Peca | null => MAPA.get(id) ?? null;

/** Fundos e molduras são CSS: ficam atrás e em volta do boneco. */
export const FUNDOS: Record<string, string> = {
  'fundo-nuvens': 'radial-gradient(circle at 15% 85%, #e9d5ff 0 22%, transparent 23%), radial-gradient(circle at 85% 92%, #fbcfe8 0 26%, transparent 27%), radial-gradient(circle at 80% 12%, #ddd6fe 0 18%, transparent 19%), linear-gradient(160deg, #d8c4ff, #fbd3ea)',
  'fundo-noite': 'radial-gradient(circle at 78% 20%, #fff4c9 0 7%, #fff4c933 7.5% 12%, transparent 13%), radial-gradient(circle at 20% 22%, #fff 0 .7%, transparent 1.2%), radial-gradient(circle at 42% 12%, #fff 0 .5%, transparent 1%), radial-gradient(circle at 12% 52%, #fff 0 .6%, transparent 1.1%), radial-gradient(circle at 90% 48%, #fff 0 .7%, transparent 1.2%), radial-gradient(circle at 60% 30%, #fff 0 .5%, transparent 1%), linear-gradient(180deg, #1d1449, #4b2a86 60%, #8b4fb3)',
  'fundo-praia': 'radial-gradient(circle at 80% 20%, #fff3b0 0 9%, transparent 10%), radial-gradient(ellipse at 50% 108%, #ffe2ab 0 32%, transparent 33%), linear-gradient(180deg, #8fd8ff 0 45%, #38b6d9 46% 66%, #7fe0e6 82%)',
  'fundo-jardim': 'radial-gradient(circle at 12% 88%, #ff9fc8 0 3%, transparent 3.5%), radial-gradient(circle at 88% 84%, #fff 0 3%, transparent 3.5%), radial-gradient(circle at 76% 94%, #ffd45e 0 2.6%, transparent 3.1%), radial-gradient(circle at 26% 95%, #c79bff 0 2.8%, transparent 3.3%), radial-gradient(ellipse at 25% 100%, #7fcf87 0 36%, transparent 37%), radial-gradient(ellipse at 85% 104%, #5fb873 0 38%, transparent 39%), linear-gradient(180deg, #bfe8ff, #e8fbe6)',
  'fundo-arcoiris': 'radial-gradient(circle at 50% 92%, #e6f4ff 0 38%, #c79bff 38.5% 43%, #7fb0f2 43.5% 48%, #8fd9a8 48.5% 53%, #ffe07a 53.5% 58%, #ffb07f 58.5% 63%, #ff8fa6 63.5% 68%, transparent 68.5%), linear-gradient(180deg, #cfe9ff, #fbe4f4)',
  'fundo-galaxia': 'radial-gradient(circle at 24% 28%, #ff7ac699, transparent 36%), radial-gradient(circle at 78% 62%, #4cc3ff88, transparent 40%), radial-gradient(circle at 70% 16%, #fff 0 .8%, transparent 1.4%), radial-gradient(circle at 16% 66%, #fff 0 .7%, transparent 1.3%), radial-gradient(circle at 88% 34%, #fff 0 .6%, transparent 1.2%), radial-gradient(circle at 40% 10%, #fff 0 .6%, transparent 1.2%), linear-gradient(150deg, #160b3a, #4a1c7c 55%, #1a2a78)',
};
export const MOLDURAS: Record<string, string> = {
  'moldura-coracoes': 'linear-gradient(135deg, #ff9fc8, #ff5c97)',
  'moldura-menta': 'linear-gradient(135deg, #b8f2dc, #4fbf98)',
  'moldura-arcoiris': 'conic-gradient(from 45deg, #ff8fa6, #ffd45e, #8fd9a8, #7fb0f2, #c79bff, #ff8fa6)',
  'moldura-ouro': 'linear-gradient(135deg, #fff0a8, #e79a1c 45%, #fff0a8 60%, #c97f12)',
};
