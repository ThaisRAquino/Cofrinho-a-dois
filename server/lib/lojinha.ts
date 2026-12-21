/** Catálogo da lojinha dos chibizinhos: nome, preço e onde o item vai. A aparência fica em web/src/chibi/itens.ts. */
export const LUGARES = ['cabelo', 'roupa', 'baixo', 'cabeca', 'rosto', 'pescoco', 'fundo', 'moldura'] as const;
export type Lugar = (typeof LUGARES)[number];
export interface ItemLoja {
  id: string;
  lugar: Lugar;
  nome: string;
  preco: number;
  raro?: boolean;
  /** Já é de todo mundo, sem gastar moedinhas. */
  presente?: boolean;
}
const i = (lugar: Lugar, id: string, nome: string, preco: number, raro = false): ItemLoja => ({ id, lugar, nome, preco, ...(raro && { raro }) });

export const LOJINHA: ItemLoja[] = [
  { ...i('cabeca', 'gorro-natal', 'Gorro de Natal', 0), presente: true },
  { ...i('roupa', 'roupa-natal', 'Roupa de Natal', 0), presente: true },
  { ...i('baixo', 'baixo-natal', 'De Natal', 0), presente: true },
  i('cabeca', 'laco', 'Laço rosa', 60),
  i('cabeca', 'festa', 'Chapéu de festa', 80),
  i('cabeca', 'orelhinhas', 'Orelhinhas de gato', 120),
  i('cabeca', 'tiara-flores', 'Tiara de flores', 120),
  i('cabeca', 'fone', 'Fone de ouvido', 150),
  i('cabeca', 'aureola', 'Auréola', 350, true),
  i('cabeca', 'coroa', 'Coroa de ouro', 500, true),
  i('rosto', 'bochechas', 'Bochechas coradas', 30),
  i('rosto', 'oculos-escuros', 'Óculos escuros', 100),
  i('rosto', 'oculos-coracao', 'Óculos de coração', 150),
  i('pescoco', 'gravatinha', 'Gravatinha', 50),
  i('pescoco', 'colar-coracao', 'Colar de coração', 70),
  i('pescoco', 'cachecol', 'Cachecol', 90),
  i('pescoco', 'medalha', 'Medalha do casal', 300, true),
  i('cabelo', 'cabelo-castanho', 'Castanho', 60),
  i('cabelo', 'cabelo-loiro', 'Loiro', 60),
  i('cabelo', 'cabelo-ruivo', 'Ruivo', 60),
  i('cabelo', 'cabelo-rosa', 'Rosa', 80),
  i('cabelo', 'cabelo-roxo', 'Roxo', 80),
  i('cabelo', 'cabelo-azul', 'Azul', 80),
  i('cabelo', 'cabelo-menta', 'Menta', 80),
  i('cabelo', 'cabelo-galaxia', 'Galáxia', 400, true),
  i('roupa', 'roupa-rosa', 'Rosa', 40),
  i('roupa', 'roupa-menta', 'Menta', 40),
  i('roupa', 'roupa-azul', 'Azul', 40),
  i('roupa', 'roupa-amarela', 'Amarela', 40),
  i('roupa', 'roupa-vermelha', 'Vermelha', 40),
  i('roupa', 'roupa-preta', 'Preta', 40),
  i('roupa', 'roupa-listrada', 'Listrada', 120),
  i('roupa', 'roupa-coracoes', 'De corações', 250, true),
  i('baixo', 'baixo-azul', 'Azul', 40),
  i('baixo', 'baixo-lilas', 'Lilás', 40),
  i('baixo', 'baixo-preto', 'Preta', 40),
  i('baixo', 'baixo-vermelho', 'Vermelha', 40),
  i('fundo', 'fundo-nuvens', 'Nuvens', 50),
  i('fundo', 'fundo-jardim', 'Jardim', 90),
  i('fundo', 'fundo-praia', 'Praia', 90),
  i('fundo', 'fundo-noite', 'Noite estrelada', 120),
  i('fundo', 'fundo-arcoiris', 'Arco-íris', 150),
  i('fundo', 'fundo-galaxia', 'Galáxia', 350, true),
  i('moldura', 'moldura-coracoes', 'Rosa', 60),
  i('moldura', 'moldura-menta', 'Menta', 60),
  i('moldura', 'moldura-arcoiris', 'Arco-íris', 150),
  i('moldura', 'moldura-ouro', 'De ouro', 400, true),
];
export const PRESENTES = LOJINHA.filter((x) => x.presente).map((x) => x.id);
export const ITEM = new Map(LOJINHA.map((x) => [x.id, x]));
