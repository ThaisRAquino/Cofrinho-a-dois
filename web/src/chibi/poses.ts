import { POSE, type Pose } from './engine';

export type Acao = 'parado' | 'aceno' | 'festa' | 'moedas' | 'preocupado' | 'anotar' | 'descanso' | 'juntos' | 'oi';
/** Duração de cada reação, em segundos. As outras (parado, descanso, preocupado) são estados e não terminam. */
export const DURACAO: Partial<Record<Acao, number>> = { aceno: 2, festa: 2, moedas: 2, anotar: 2, juntos: 2.2, oi: 1.4 };

const { sin, cos, PI, max, min, exp } = Math;
const lim = (x: number) => max(0, min(1, x));
const suave = (x: number) => {
  const t = lim(x);
  return t * t * (3 - 2 * t);
};
/** Entra com molinha: passa um pouquinho do ponto e volta. */
const mola = (t: number, v = 7) => (t <= 0 ? 0 : 1 - exp(-v * t) * cos(v * 1.25 * t));
/** Entra, fica e sai. */
const janela = (t: number, fim: number, ent = 0.3, sai = 0.35) => (t < fim - sai ? mola(t, 2.6 / ent) : 1 - suave((t - (fim - sai)) / sai));

/** Piscadas em intervalos irregulares, às vezes duas seguidas. */
function pisca(T: number, semente: number) {
  const ciclo = 3.4;
  const n = Math.floor(T / ciclo);
  const sorte = (k: number) => {
    const x = sin((n + 1) * 91.7 + k * 37.3 + semente * 17.1) * 43758.5;
    return x - Math.floor(x);
  };
  const quando = 0.4 + sorte(1) * 2.4;
  const t = (T % ciclo) - quando;
  return (t > 0 && t < 0.13) || (sorte(2) > 0.65 && t > 0.26 && t < 0.38);
}

/** Pulo com antecipação (agacha), voo e amortecida. */
function pulo(t: number, dur: number, alto: number) {
  if (t < 0 || t > dur) return { pulo: 0, squash: 0 };
  const x = t / dur;
  if (x < 0.18) return { pulo: 0, squash: 0.09 * sin((x / 0.18) * PI) };
  if (x < 0.78) {
    const v = (x - 0.18) / 0.6;
    return { pulo: alto * 4 * v * (1 - v), squash: -0.045 * cos(v * PI) ** 2 };
  }
  return { pulo: 0, squash: 0.08 * sin(((x - 0.78) / 0.22) * PI) };
}

/**
 * Pose de um instante. `t` conta desde o começo da ação e `T` é o relógio da vida (respirar, piscar).
 * `lado` é -1 para quem está à esquerda e 1 para quem está à direita: um olha para o outro.
 */
export function pose(acao: Acao, t: number, T: number, semente: number, lado = 0): Pose {
  const T2 = T + semente * 2.3;
  const p: Pose = { ...POSE };
  // vida: respirar, balançar de leve e olhar em volta
  p.ar = 0.5 + 0.5 * sin(T2 * 1.75);
  p.lean = 0.16 * sin(T2 * 0.62);
  p.rot = 1.5 * sin(T2 * 0.62 + 0.7) + 0.5 * sin(T2 * 1.75);
  p.yaw = -lado * 0.22 + 0.42 * sin(T2 * 0.41) * (0.6 + 0.4 * sin(T2 * 0.17));
  p.pitch = 0.16 * sin(T2 * 0.53 + 1);
  p.cabelo = 0.32 * sin(T2 * 0.62 - 0.6) + 0.12 * sin(T2 * 1.3);
  p.giroE = 1.6 * sin(T2 * 1.75 - 0.5);
  p.giroD = -1.6 * sin(T2 * 1.75 - 0.5);
  if (pisca(T, semente)) p.olhos = 'fechados';

  if (acao === 'aceno' || acao === 'oi') {
    const f = DURACAO[acao]!;
    const k = janela(t, f, 0.32);
    p.bracoE = k;
    p.giroE = 13 * sin(t * 11) * lim(k) * lim((f - t) / 0.4);
    p.rot += -4 * k + 1.2 * sin(t * 5.5) * k;
    p.lean -= 0.35 * k;
    p.yaw = p.yaw * (1 - k) - 0.35 * k;
    p.sobrancelha = -0.7 * k;
    p.cabelo += 0.9 * sin(t * 5.5 - 0.7) * k;
    if (t > 0.35 && t < f - 0.45) p.olhos = acao === 'oi' ? 'felizes' : t > 0.9 && t < 1.5 ? 'felizes' : p.olhos;
    if (t > 0.2 && t < f - 0.3) p.boca = 'aberta';
  } else if (acao === 'festa' || acao === 'moedas' || acao === 'juntos') {
    const f = DURACAO[acao]!;
    const k = janela(t, f, 0.26);
    const a = pulo(t - 0.05, 0.62, 95);
    const b = pulo(t - 0.72, 0.56, 62);
    p.pulo = a.pulo + b.pulo;
    p.squash = a.squash + b.squash;
    p.bracoE = k;
    p.bracoD = acao === 'moedas' ? k * 0.95 : k;
    p.giroE = (9 * sin(t * 13) - 4) * k;
    p.giroD = (-9 * sin(t * 13 + 0.6) + 4) * k;
    p.rot += 4.5 * sin(t * 6.5) * k;
    p.pitch = -0.55 * k * (acao === 'moedas' ? 1 : 0.4);
    p.sobrancelha = -k;
    p.cabelo += 1.5 * sin(t * 9 - 1) * k * lim((f - t) / 0.5) + p.pulo * 0.004;
    p.yaw = acao === 'juntos' ? -lado * 0.8 * k : 0.35 * sin(t * 4) * k;
    if (t > 0.14 && t < f - 0.3) {
      p.olhos = 'felizes';
      p.boca = 'aberta';
    }
  } else if (acao === 'anotar') {
    const f = DURACAO.anotar!;
    const k = janela(t, f, 0.24);
    p.objeto = t > 0.06 && t < f - 0.12 ? 'caderno' : null;
    p.objetoGiro = 1.5 * sin(t * 3);
    p.giroE = -24 * k + 1.5 * sin(t * 16) * k;
    p.giroD = 24 * k + 4 * sin(t * 18) * k;
    p.pitch = 0.75 * k;
    p.rot += (3 + 1.5 * sin(t * 4)) * k;
    p.yaw = 0.22 * sin(t * 5) * k;
    if (t > 1.35 && t < f - 0.2) p.olhos = 'felizes';
  } else if (acao === 'preocupado') {
    const k = mola(t, 5);
    p.bracoE = 0.66 * k;
    p.giroE = 4 * sin(T2 * 3.2) * k;
    p.sobrancelha = k;
    p.boca = 'preocupada';
    p.rot = 3 * k + 1.2 * sin(T2 * 1.1);
    p.yaw = -0.45 * k + 0.12 * sin(T2 * 0.8);
    p.lean = -0.2 * k + 0.1 * sin(T2 * 0.9);
  } else if (acao === 'descanso') {
    const k = mola(t, 3);
    p.objeto = 'caneca';
    p.giroE = -26 * k;
    p.giroD = 26 * k;
    p.olhos = 'fechados';
    p.ar = 0.5 + 0.5 * sin(T2 * 1.05);
    p.rot = 4 * k * (lado || 1) * -1 + 2 * sin(T2 * 0.52);
    p.pitch = 0.3 + 0.12 * sin(T2 * 1.05);
    p.lean = 0.12 * sin(T2 * 0.52);
    p.cabelo = 0.3 * sin(T2 * 0.52 - 0.6);
    p.yaw = -lado * 0.3;
  }
  return p;
}

/**
 * O rostinho da foto de perfil: nunca fica parado. Respira, balança, olha para os lados, pisca
 * e de vez em quando abre um sorriso ou dá um tchauzinho. Os gestos são maiores porque o círculo é pequeno.
 */
export function poseRosto(T: number, semente: number): Pose {
  const T2 = T + semente * 3.7;
  const p = pose('parado', 0, T, semente);
  p.rot = 4.2 * sin(T2 * 1.15) + 1.2 * sin(T2 * 2.3 + 1);
  p.yaw = 0.85 * sin(T2 * 0.72) * (0.65 + 0.35 * sin(T2 * 0.31));
  p.pitch = 0.4 * sin(T2 * 0.93 + 0.8);
  p.lean = 0.35 * sin(T2 * 1.15 - 0.4);
  p.cabelo = 0.95 * sin(T2 * 1.15 - 0.9) + 0.25 * sin(T2 * 2.6);
  // a cada 8 segundos, um gesto: sorriso, tchauzinho, sorriso...
  const ciclo = 8;
  const t = T2 % ciclo;
  const k = suave(t / 0.35) * (1 - suave((t - 1.5) / 0.4));
  if (k > 0) {
    p.sobrancelha = -0.9 * k;
    p.pulo = max(0, sin(t * 7)) * 16 * k;
    if (Math.floor(T2 / ciclo) % 2) {
      p.bracoE = k;
      p.giroE = 11 * sin(t * 11) * k;
    }
    if (k > 0.45) {
      p.olhos = 'felizes';
      p.boca = 'aberta';
    }
  }
  return p;
}
