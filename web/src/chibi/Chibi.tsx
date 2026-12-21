import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api, get } from '../api';
import { useMe } from '../hooks';
import { pegarMotor, POSE, quadroCorpo, quadroRosto, type CharData, type Look } from './engine';
import { DURACAO, pose, poseRosto, type Acao } from './poses';
import { FUNDOS, MOLDURAS } from './itens';

export interface ItemLoja {
  id: string;
  lugar: keyof Look;
  nome: string;
  preco: number;
  raro?: boolean;
}
export interface ChibiDados {
  pacote: string | null;
  primeiro: string | null;
  looks: Record<string, Look>;
  animar: boolean;
  moedas: number;
  meus: string[];
  valores: { diaria: number; semanal: number; compromisso: number };
  loja: ItemLoja[];
  mes: { mes: string; feitos: Record<string, number> };
  historico: { mes: string; feitos: Record<string, number> }[];
}

export function useChibi() {
  const logado = !!useMe().data;
  return useQuery({ queryKey: ['chibi'], queryFn: () => get<ChibiDados>('/api/chibi'), enabled: logado, staleTime: 60_000 }).data;
}
/** O desenho e as roupinhas de uma pessoa. null = ainda não tem chibizinho (fica a foto). */
export function useBoneco(id: string | undefined): { char: CharData; look: Look } | null {
  const d = useChibi();
  const pac = useQuery({
    queryKey: ['chibi-pacote', d?.pacote],
    queryFn: () => get<{ chars: CharData[] }>(d!.pacote!),
    enabled: !!d?.pacote,
    staleTime: Infinity,
    gcTime: Infinity,
  }).data;
  if (!d || !pac || !id) return null;
  const char = pac.chars[id === d.primeiro ? 0 : 1];
  return char ? { char, look: d.looks[id] ?? {} } : null;
}

const pedeMenos = () => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
/** Animações ligadas? Respeita o ajuste da pessoa e o "reduzir movimento" do aparelho. */
export function useAnimar() {
  const d = useChibi();
  const [menos, setMenos] = useState(pedeMenos);
  useEffect(() => {
    const m = matchMedia('(prefers-reduced-motion: reduce)');
    const h = () => setMenos(m.matches);
    m.addEventListener('change', h);
    return () => m.removeEventListener('change', h);
  }, []);
  return !!d?.animar && !menos;
}

// ---- um relógio só para todos os bonecos em movimento (no máximo 40 quadros por segundo)
const vivos = new Set<(T: number) => void>();
let rodando = 0;
let ultimo = 0;
function tique(ms: number) {
  rodando = vivos.size ? requestAnimationFrame(tique) : 0;
  if (ms - ultimo < 24 || document.visibilityState !== 'visible') return;
  ultimo = ms;
  vivos.forEach((f) => f(ms / 1000));
}
function animar(f: (T: number) => void) {
  vivos.add(f);
  if (!rodando) rodando = requestAnimationFrame(tique);
  return () => {
    vivos.delete(f);
  };
}

/** Boneco de corpo inteiro. Muda de ação com uma batida suave e volta sozinho para o estado de base. */
export function Boneco({ char, look, acao = 'parado', vez = 0, largura, lado = 0, semente = 0, rotulo }: { char: CharData; look: Look; acao?: Acao; vez?: number; largura: number; lado?: number; semente?: number; rotulo: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const mexe = useAnimar();
  const altura = Math.round(largura / 0.86);
  const est = useRef({ acao, inicio: -1 });
  useEffect(() => {
    est.current = { acao, inicio: -1 };
  }, [acao, vez]);
  useEffect(() => {
    const cv = ref.current;
    const ctx = cv?.getContext('2d');
    const m = pegarMotor();
    if (!cv || !ctx || !m) return;
    const dpr = Math.min(2.5, window.devicePixelRatio || 1);
    const W = (cv.width = Math.round(largura * dpr));
    const H = (cv.height = Math.round(altura * dpr));
    const quadro = quadroCorpo(char.rig);
    let visivel = true;
    const pinta = (T: number) => {
      if (!visivel) return;
      const e = est.current;
      if (e.inicio < 0) e.inicio = T;
      const t = T - e.inicio;
      const d = DURACAO[e.acao];
      const p = mexe ? pose(d && t > d ? 'parado' : e.acao, t, T, semente, lado) : parada(e.acao);
      ctx.clearRect(0, 0, W, H);
      // sombra no chão: encolhe quando pula
      const s = Math.max(0.55, 1 - p.pulo / 260);
      const chao = ((char.rig.feet[1] + 8 - quadro.y) / quadro.h) * H;
      const cx = ((char.rig.feet[0] - quadro.x) / quadro.w) * W;
      const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
      g.addColorStop(0, `rgba(18,4,40,${0.42 * s})`);
      g.addColorStop(1, 'rgba(18,4,40,0)');
      ctx.save();
      ctx.translate(cx, chao);
      ctx.scale(W * 0.27 * s, H * 0.028 * s);
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(0, 0, 1, 0, 7);
      ctx.fill();
      ctx.restore();
      m.desenhar(ctx, char, p, look, quadro, W, H);
    };
    if (!mexe) {
      const f = () => pinta(1);
      f();
      m.aoCarregar.add(f);
      return () => void m.aoCarregar.delete(f);
    }
    const io = new IntersectionObserver(([e]) => (visivel = e.isIntersecting));
    io.observe(cv);
    const parar = animar(pinta);
    return () => {
      parar();
      io.disconnect();
    };
  }, [char, look, largura, altura, mexe, semente, lado, acao, vez]);
  return <canvas ref={ref} role="img" aria-label={rotulo} className="boneco" style={{ width: largura, height: altura }} />;
}
/** Com as animações desligadas, cada estado vira uma figurinha parada. */
function parada(a: Acao) {
  const d = DURACAO[a];
  return a === 'parado' ? POSE : { ...pose(a, d ? d * 0.45 : 9, 1, 0), squash: 0 };
}

// ---- rostinho vivo no lugar da foto. A mesma pessoa no mesmo tamanho é desenhada uma vez por quadro
// e copiada para todos os círculos da tela, então uma lista cheia não pesa.
interface Filme {
  cv: HTMLCanvasElement;
  telas: Set<{ ctx: CanvasRenderingContext2D; visivel: boolean }>;
  parar?: () => void;
}
const filmes = new Map<string, Filme>();
export function Rostinho({ char, look, tamanho, nome, cor }: { char: CharData; look: Look; tamanho: number; nome: string; cor: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const mexe = useAnimar();
  const chave = JSON.stringify(look);
  useEffect(() => {
    const cv = ref.current;
    const ctx = cv?.getContext('2d');
    const m = pegarMotor();
    if (!cv || !ctx || !m) return;
    const px = (cv.width = cv.height = Math.round(tamanho * Math.min(3, window.devicePixelRatio || 1)));
    const semente = char.atlas.length % 7;
    const id = `${char.atlas.length}|${char.atlas.slice(200, 240)}|${chave}|${px}|${mexe}`;
    let f = filmes.get(id);
    if (!f) {
      const novo = document.createElement('canvas');
      novo.width = novo.height = px;
      f = { cv: novo, telas: new Set() };
      filmes.set(id, f);
    }
    const filme = f;
    const tela = { ctx, visivel: true };
    filme.telas.add(tela);
    const c2 = filme.cv.getContext('2d')!;
    const q = quadroRosto(char.rig, !!look.cabeca);
    const pinta = (T: number) => {
      if (![...filme.telas].some((t) => t.visivel)) return;
      c2.clearRect(0, 0, px, px);
      if (!m.desenhar(c2, char, mexe ? poseRosto(T, semente) : POSE, look, q, px, px)) return;
      for (const t of filme.telas)
        if (t.visivel) {
          t.ctx.clearRect(0, 0, px, px);
          t.ctx.drawImage(filme.cv, 0, 0);
        }
    };
    const agora = () => pinta(performance.now() / 1000);
    agora();
    m.aoCarregar.add(agora);
    if (mexe && !filme.parar) {
      let antes = 0;
      filme.parar = animar((T) => {
        if (T - antes < 0.045) return;
        antes = T;
        pinta(T);
      });
    }
    const io = new IntersectionObserver(([e]) => (tela.visivel = e.isIntersecting));
    io.observe(cv);
    return () => {
      io.disconnect();
      m.aoCarregar.delete(agora);
      filme.telas.delete(tela);
      if (!filme.telas.size) {
        filme.parar?.();
        filmes.delete(id);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [char, chave, tamanho, mexe]);
  return (
    <Moldura look={look} cor={cor} tamanho={tamanho}>
      <canvas ref={ref} role="img" aria-label={`Chibizinho de ${nome}`} style={{ width: '100%', height: '100%', display: 'block' }} />
    </Moldura>
  );
}

export function Moldura({ look, cor, tamanho, children }: { look: Look; cor: string; tamanho: number; children?: ReactNode }) {
  const borda = Math.max(2, Math.round(tamanho * 0.055));
  const estilo: CSSProperties = { width: tamanho, height: tamanho, padding: borda, background: MOLDURAS[look.moldura ?? ''] ?? cor };
  return (
    <span className="rostinho" style={estilo}>
      <span style={{ background: FUNDOS[look.fundo ?? ''] ?? 'linear-gradient(160deg, #e6d6ff, #fbd9ec)' }}>{children}</span>
    </span>
  );
}

export async function enviarPacote(arquivo: File) {
  let pacote: unknown;
  try {
    pacote = JSON.parse(await arquivo.text());
  } catch {
    throw new Error('Esse arquivo não é o dos chibizinhos. Escolha o arquivo chibizinhos.json.');
  }
  await api('PUT', '/api/chibi/pacote', { pacote });
}
