/**
 * Motor dos chibizinhos: recebe as partes do desenho (cabelo, rosto, braços, corpo) e anima tudo
 * como um boneco articulado, com profundidade e luz. Um único WebGL serve todos os bonecos da tela.
 *
 * Nenhum desenho de pessoa mora no código: as partes vêm de um arquivo guardado só dentro do sistema.
 */
import { acessorio, type Peca } from './itens';

export interface Rig {
  armS: [number, number];
  upRot: [number, number];
  shoulder: number[];
  shoulderR: number[];
  shoulderDown: number[];
  neck: number[];
  headTop: number[];
  face: number[];
  eyes: number[][];
  lens: number;
  eyeDist: number;
  tilt: number;
  chest: number[];
  hip: number[];
  feet: number[];
  chin: number[];
  mouth: number[];
  brow: number[][];
  bbox: number[];
  ref: [number, number, number];
  /** Onde passam a barra da blusa, os punhos e a estampa do peito: usado pelas roupas com detalhe. */
  barra?: number[];
  punhoUp?: number[];
  punhoDown?: number[];
  emblema?: number[];
}
interface Part {
  x: number;
  y: number;
  w: number;
  h: number;
  u: number;
  v: number;
  uw: number;
  uh: number;
}
export interface CharData {
  rig: Rig;
  parts: Record<string, Part>;
  size: [number, number];
  atlas: string;
  mask: string;
}
export interface Look {
  cabelo?: string;
  roupa?: string;
  baixo?: string;
  cabeca?: string;
  rosto?: string;
  pescoco?: string;
  fundo?: string;
  moldura?: string;
}
export interface Pose {
  /** Giro da cabeça em graus. */
  rot: number;
  /** Rosto virando para os lados e para cima (-1 a 1): é o que dá a profundidade. */
  yaw: number;
  pitch: number;
  /** Respiração (0 a 1). */
  ar: number;
  /** Corpo inclinando. */
  lean: number;
  /** Achatar e esticar (0 = normal). */
  squash: number;
  /** Altura do pulo. */
  pulo: number;
  /** Braços: 0 = abaixado, 1 = levantado. */
  bracoE: number;
  bracoD: number;
  giroE: number;
  giroD: number;
  olhos: 'abertos' | 'fechados' | 'felizes';
  boca: 'normal' | 'aberta' | 'preocupada';
  /** Sobrancelhas de preocupação (0 a 1) ou levantadas (negativo). */
  sobrancelha: number;
  /** Balanço do cabelo, atrasado em relação à cabeça. */
  cabelo: number;
  objeto?: 'caderno' | 'caneca' | null;
  objetoGiro?: number;
}
export const POSE: Pose = {
  rot: 0, yaw: 0, pitch: 0, ar: 0, lean: 0, squash: 0, pulo: 0, bracoE: 0, bracoD: 0, giroE: 0, giroD: 0,
  olhos: 'abertos', boca: 'normal', sobrancelha: 0, cabelo: 0, objeto: null, objetoGiro: 0,
};

const VS = `attribute vec2 p;attribute vec2 t;attribute vec2 n;uniform vec4 v;varying vec2 q;varying vec2 m;
void main(){q=t;m=n;gl_Position=vec4(p.x*v.x+v.z,p.y*v.y+v.w,0.,1.);}`;
const FS = `precision highp float;varying vec2 q;varying vec2 m;
uniform sampler2D a;uniform sampler2D k;uniform vec4 ch;uniform vec4 ch2;uniform vec4 ct;uniform vec4 cb;uniform vec3 rf;uniform vec2 luz;uniform float liso;uniform float op;uniform vec2 dim;uniform float est;uniform float zona;uniform vec2 cen;uniform vec4 barra;uniform vec4 emb;uniform vec4 pun;uniform float pg;
vec3 tinta(vec3 c,vec3 alvo,float r){float l=dot(c,vec3(.299,.587,.114))/r;vec3 x=alvo*min(l,1.35);return mix(x,vec3(1.),clamp((l-1.25)*.55,0.,.75));}
float coracao(vec2 p){p=fract(p)*2.4-1.2;p.y=-p.y+.15;float d=p.x*p.x+p.y*p.y-.35;return step(d*d*d-p.x*p.x*p.y*p.y*p.y*.9,0.);}
// roupa de Papai Noel: barra e punhos de pelinho, cinto preto e fivela dourada
vec3 noel(vec3 r,inout float g){vec2 P=cen+vec2(210.,620.)*m+vec2(0.,60.);float o=3.*sin(P.x*.17)+2.5*sin(P.y*.19+P.x*.05);
float l=clamp(dot(r,vec3(.299,.587,.114))/rf.y,.55,1.15);
if(zona<1.5){vec2 e=smoothstep(emb.xy-26.,emb.xy+4.,P)*(1.-smoothstep(emb.zw-4.,emb.zw+26.,P));if(e.x*e.y>.01){g=max(g,e.x*e.y);l=mix(l,1.05,e.x*e.y);}}
vec3 k=tinta(vec3(l*rf.y),ct.rgb,rf.y);vec3 pelo=vec3(.99,.965,.985)*(.74+.26*l)*(.98+.02*sin(P.x*.5)*sin(P.y*.47));float f=0.;
if(zona<1.5){float xm=(barra.z+barra.w)*.5;float u=(P.x-xm)/(barra.w-barra.z)*2.;float d=mix(barra.y,barra.x,min(u*u,1.))-P.y;float X=abs(P.x-xm-2.);
f=max(1.-smoothstep(39.,43.,d+o),(1.-smoothstep(22.,25.,X+o*.6))*step(120.,d));k=mix(k,pelo,f);
float b=smoothstep(70.,73.,d)*(1.-smoothstep(120.,123.,d));k=mix(k,vec3(.13,.10,.14)*(.7+.5*l),b);
float Y=abs(d-96.5);float q1=step(X,40.)*step(Y,33.);float q2=step(X,26.)*step(Y,19.);k=mix(k,vec3(1.,.80,.32)*(.86+.2*smoothstep(-30.,30.,d-96.5)),q1*(1.-q2));k=mix(k,vec3(.45,.26,.05),q1*step(37.,X)+q1*step(30.,Y)*.9*(1.-step(37.,X)));}
else{vec2 v=normalize(pun.zw-pun.xy);float d=abs(dot(P-pun.xy,vec2(-v.y,v.x)));f=1.-smoothstep(pg*.5-2.,pg*.5+2.,d+o*.6);k=mix(k,pelo,f);}
return k;}
void main(){vec4 c=texture2D(a,q);if(c.a<.004)discard;vec3 r=c.rgb/c.a;
if(liso<.5){vec3 w=texture2D(k,q).rgb;
if(ch.a>0.)r=mix(r,tinta(r,mix(ch.rgb,ch2.rgb,ch2.a*smoothstep(-.35,.75,m.y)),rf.x),w.r);
if(ct.a>0.){vec3 alvo=ct.rgb;vec2 g=q*dim;
if(est>.5&&est<1.5)alvo=mix(alvo,vec3(1.),smoothstep(.44,.52,fract(g.y/34.))*(1.-smoothstep(.94,1.,fract(g.y/34.)))*.88);
if(est>1.5&&est<2.5)alvo=mix(alvo,vec3(1.,.96,.98),coracao(g/44.)*.9);
if(est>2.5&&zona>.5){float g=w.g;vec3 k=noel(r,g);r=mix(r,k,g);}else r=mix(r,tinta(r,alvo,rf.y),w.g);}
if(cb.a>0.)r=mix(r,tinta(r,cb.rgb,rf.z),w.b);
vec2 s=clamp(m,-1.,1.);float z=sqrt(max(0.,1.-dot(s,s)*.8));vec3 N=normalize(vec3(s,z+.15));vec3 L=normalize(vec3(luz,.75));
float d=dot(N,L);r*=.90+.17*d;
float e=pow(max(dot(N,normalize(L+vec3(0.,0.,1.))),0.),22.);r+=w.r*e*.16*vec3(1.,.93,1.)*smoothstep(.12,.6,dot(r,vec3(.33)));
float b=pow(1.-z,3.);r+=b*.10*vec3(.82,.72,1.)*step(s.y,.4);}
gl_FragColor=vec4(clamp(r,0.,1.)*c.a,c.a)*op;}`;

const hex = (h?: string): [number, number, number, number] => {
  if (!h) return [0, 0, 0, 0];
  const n = parseInt(h.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255, 1];
};

interface Tex {
  t: WebGLTexture;
  w: number;
  h: number;
}
const carregar = (src: string) =>
  new Promise<HTMLImageElement>((ok, no) => {
    const i = new Image();
    i.onload = () => ok(i);
    i.onerror = () => no(new Error('imagem'));
    i.src = src;
  });

const MAX = 900;
let motor: Motor | null = null;
/** Um motor só para a página toda. Devolve null quando o aparelho não tem WebGL. */
export function pegarMotor(): Motor | null {
  if (motor && !motor.gl.isContextLost()) return motor;
  try {
    motor = new Motor();
  } catch {
    motor = null;
  }
  return motor;
}

type Fn = (x: number, y: number) => [number, number, number];

export class Motor {
  canvas = document.createElement('canvas');
  gl: WebGLRenderingContext;
  private loc: Record<string, WebGLUniformLocation | null> = {};
  private vb: WebGLBuffer;
  private ib: WebGLBuffer;
  private data = new Float32Array(18 * 18 * 6);
  private chars = new WeakMap<CharData, Promise<{ a: Tex; k: Tex }>>();
  private prontos = new WeakMap<CharData, { a: Tex; k: Tex }>();
  private pecas = new Map<string, Tex | 'indo'>();
  /** Avisa quando um acessório termina de carregar (para redesenhar as figurinhas paradas). */
  aoCarregar = new Set<() => void>();

  constructor() {
    this.canvas.width = this.canvas.height = MAX;
    const gl = this.canvas.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: true, preserveDrawingBuffer: false });
    if (!gl) throw new Error('sem webgl');
    this.gl = gl;
    const sh = (tipo: number, src: string) => {
      const s = gl.createShader(tipo)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'shader');
      return s;
    };
    const pr = gl.createProgram()!;
    gl.attachShader(pr, sh(gl.VERTEX_SHADER, VS));
    gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, FS));
    gl.linkProgram(pr);
    gl.useProgram(pr);
    for (const n of ['v', 'a', 'k', 'ch', 'ch2', 'ct', 'cb', 'rf', 'luz', 'liso', 'op', 'dim', 'est', 'zona', 'cen', 'barra', 'emb', 'pun', 'pg']) this.loc[n] = gl.getUniformLocation(pr, n);
    this.vb = gl.createBuffer()!;
    this.ib = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vb);
    ['p', 't', 'n'].forEach((n, i) => {
      const l = gl.getAttribLocation(pr, n);
      gl.enableVertexAttribArray(l);
      gl.vertexAttribPointer(l, 2, gl.FLOAT, false, 24, i * 8);
    });
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.uniform1i(this.loc.a!, 0);
    gl.uniform1i(this.loc.k!, 1);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.ib);
  }

  private textura(img: TexImageSource & { width: number; height: number }): Tex {
    const gl = this.gl;
    const t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
    for (const [k, v] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR]])
      gl.texParameteri(gl.TEXTURE_2D, k, v);
    return { t, w: img.width, h: img.height };
  }

  preparar(c: CharData) {
    let p = this.chars.get(c);
    if (!p) {
      p = Promise.all([carregar('data:image/webp;base64,' + c.atlas), carregar('data:image/webp;base64,' + c.mask)]).then(([a, k]) => {
        // reduz pela metade antes de desenhar pequeno fica por conta do canvas 2D; aqui vai a imagem inteira
        const r = { a: this.textura(a), k: this.textura(k) };
        this.prontos.set(c, r);
        return r;
      });
      this.chars.set(c, p);
      // Avisa uma vez só, e não uma vez por boneco que estava esperando.
      p.then(() => this.aoCarregar.forEach((f) => f())).catch(() => this.chars.delete(c));
    }
    return p;
  }

  private peca(p: Peca): Tex | null {
    const t = this.pecas.get(p.id);
    if (t === 'indo') return null;
    if (t) return t;
    this.pecas.set(p.id, 'indo');
    carregar('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(p.svg))
      .then((img) => {
        const cv = document.createElement('canvas');
        cv.width = p.tw;
        cv.height = p.th;
        cv.getContext('2d')!.drawImage(img, 0, 0, p.tw, p.th);
        this.pecas.set(p.id, this.textura(cv));
        this.aoCarregar.forEach((f) => f());
      })
      .catch(() => this.pecas.delete(p.id));
    return null;
  }

  private malha(r: { x: number; y: number; w: number; h: number }, uv: number[], n: number, f: Fn, norm: (x: number, y: number) => [number, number]) {
    const gl = this.gl;
    const d = this.data;
    let o = 0;
    for (let j = 0; j <= n; j++)
      for (let i = 0; i <= n; i++) {
        const x = r.x + (r.w * i) / n;
        const y = r.y + (r.h * j) / n;
        const [X, Y] = f(x, y);
        const [a, b] = norm(x, y);
        d[o++] = X; d[o++] = Y;
        d[o++] = uv[0] + (uv[2] * i) / n; d[o++] = uv[1] + (uv[3] * j) / n;
        d[o++] = a; d[o++] = b;
      }
    gl.bufferData(gl.ARRAY_BUFFER, d.subarray(0, o), gl.DYNAMIC_DRAW);
    if (this.nAtual !== n) {
      const ix = new Uint16Array(n * n * 6);
      let q = 0;
      for (let j = 0; j < n; j++)
        for (let i = 0; i < n; i++) {
          const a = j * (n + 1) + i;
          ix.set([a, a + 1, a + n + 1, a + 1, a + n + 2, a + n + 1], q);
          q += 6;
        }
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, ix, gl.STATIC_DRAW);
      this.nAtual = n;
    }
    gl.drawElements(gl.TRIANGLES, n * n * 6, gl.UNSIGNED_SHORT, 0);
  }
  private nAtual = 0;
  /** Ainda falta chegar o desenho de algum acessório? */
  get carregando() {
    return [...this.pecas.values()].includes('indo');
  }

  /** Desenha um chibizinho no canvas 2D. `quadro` é o pedaço do desenho que aparece. Devolve false se ainda está carregando. */
  desenhar(ctx: CanvasRenderingContext2D, c: CharData, pose: Pose, look: Look, quadro: { x: number; y: number; w: number; h: number }, W: number, H: number) {
    const T = this.prontos.get(c);
    if (!T) {
      this.preparar(c).catch(() => {});
      return false;
    }
    const gl = this.gl;
    const R = c.rig;
    // figurinha pequena: desenha maior e reduz, para o traço não serrilhar
    const esc = Math.min(MAX / Math.max(W, H), Math.max(1, 440 / Math.max(W, H)));
    const w = Math.max(1, Math.round(W * esc));
    const h = Math.max(1, Math.round(H * esc));
    gl.viewport(0, MAX - h, w, h);
    gl.scissor(0, MAX - h, w, h);
    gl.enable(gl.SCISSOR_TEST);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniform4f(this.loc.v!, 2 / quadro.w, -2 / quadro.h, (-2 * quadro.x) / quadro.w - 1, (2 * quadro.y) / quadro.h + 1);

    const hc = look.cabelo ? acessorio(look.cabelo) : null;
    const tc = look.roupa ? acessorio(look.roupa) : null;
    const bc = look.baixo ? acessorio(look.baixo) : null;
    gl.uniform4f(this.loc.ch!, ...hex(hc?.cor));
    gl.uniform4f(this.loc.ch2!, ...hex(hc?.cor2));
    gl.uniform4f(this.loc.ct!, ...hex(tc?.cor));
    gl.uniform4f(this.loc.cb!, ...hex(bc?.cor));
    gl.uniform1f(this.loc.est!, tc?.estampa === 'listras' ? 1 : tc?.estampa === 'coracoes' ? 2 : tc?.estampa === 'noel' && R.barra ? 3 : 0);
    gl.uniform2f(this.loc.cen!, R.chest[0], R.chest[1]);
    const [b0, b1, b2, b3] = R.barra ?? [0, 0, 0, 1];
    gl.uniform4f(this.loc.barra!, b0, b1, b2, b3);
    const [e0, e1, e2, e3] = R.emblema ?? [0, 0, 0, 0];
    gl.uniform4f(this.loc.emb!, e0, e1, e2, e3);
    gl.uniform3f(this.loc.rf!, ...R.ref);
    gl.uniform2f(this.loc.dim!, c.size[0], c.size[1]);
    gl.uniform2f(this.loc.luz!, -0.55 - pose.yaw * 0.5, -0.75 + pose.pitch * 0.4);
    gl.uniform1f(this.loc.op!, 1);

    // ---- movimento
    const [fx, fy] = R.face;
    const [nx, ny] = R.neck;
    const pe = R.feet[1];
    const sx = 1 + pose.squash * 0.5;
    const sy = 1 - pose.squash;
    const altura = pe - R.headTop[1];
    const global = (x: number, y: number): [number, number, number] => {
      const t = (pe - y) / altura;
      const X = R.feet[0] + (x - R.feet[0]) * sx + pose.lean * 60 * t * t;
      const Y = pe + (y - pe) * sy - pose.pulo * (0.9 + 0.1 * t);
      return [X, Y, 0];
    };
    const respira = (x: number, y: number): [number, number] => {
      const k = Math.max(0, Math.min(1, (R.hip[1] + 40 - y) / 260));
      const g = Math.exp(-(((x - R.chest[0]) / 190) ** 2) - ((y - R.chest[1]) / 120) ** 2);
      return [x + (x - R.chest[0]) * 0.022 * pose.ar * g + pose.yaw * 7 * k, y - pose.ar * 7 * k];
    };
    const corpo: Fn = (x, y) => global(...respira(x, y));
    const sen = Math.sin((pose.rot * Math.PI) / 180);
    const cos = Math.cos((pose.rot * Math.PI) / 180);
    const [pescX, pescY] = respira(nx, ny);
    const cabeca = (fundo: number): Fn => (x, y) => {
      const dx = (x - fx) / 330;
      const dy = (y - fy + 60) / 400;
      const dome = Math.sqrt(Math.max(0, 1 - Math.min(1, dx * dx + dy * dy)));
      const z = fundo ? dome * 0.35 - 0.35 : dome;
      // sobrancelhas: a ponta de dentro sobe na preocupação
      let py = y;
      if (!fundo && pose.sobrancelha) {
        for (let i = 0; i < 2; i++) {
          const [bx, by] = R.brow[i];
          const g = Math.exp(-(((x - bx) / 62) ** 2) - ((y - by) / 34) ** 2);
          const lado = (i ? -1 : 1) * ((x - bx) / 55);
          py -= g * (pose.sobrancelha > 0 ? pose.sobrancelha * (6 + 13 * lado) : -pose.sobrancelha * 13);
        }
      }
      const longe = Math.max(0, (y - fy + 120) / 480);
      const sway = pose.cabelo * (fundo ? 26 : 26 * Math.min(1, Math.max(0, (y - R.chin[1]) / 160 + 0.15))) * longe * longe;
      const X = x + pose.yaw * (z * 30 - 4) - dx * Math.abs(pose.yaw) * 6 + sway - nx;
      const Y = py + pose.pitch * (z * 24 - 4) + Math.abs(pose.cabelo) * -2 * longe - ny;
      return global(pescX + X * cos - Y * sen, pescY + X * sen + Y * cos);
    };
    const nCab = (x: number, y: number): [number, number] => [(x - fx - 20) / 420, (y - fy + 40) / 520];
    const nCorpo = (x: number, y: number): [number, number] => [(x - R.chest[0]) / 210, (y - R.chest[1] - 60) / 620];

    const usar = (t: Tex, liso: boolean) => {
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, T.k.t);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, t.t);
      gl.uniform1f(this.loc.liso!, liso ? 1 : 0);
    };
    const parte = (nome: string, n: number, f: Fn, norm = nCorpo) => {
      const p = c.parts[nome];
      if (!p) return;
      const punho = nome === 'armUp' ? R.punhoUp : nome === 'armDown' ? R.punhoDown : null;
      gl.uniform1f(this.loc.zona!, nome === 'body' ? 1 : punho ? 2 : 0);
      if (punho) {
        gl.uniform4f(this.loc.pun!, punho[0], punho[1], punho[2], punho[3]);
        gl.uniform1f(this.loc.pg!, punho[4]);
      }
      usar(T.a, false);
      this.malha(p, [p.u / c.size[0], p.v / c.size[1], p.uw / c.size[0], p.uh / c.size[1]], n, f, norm);
    };
    const braco = (lado: 0 | 1, alto: boolean, giro: number) => {
      const S = lado === 0 ? (alto ? 0 : R.armS[0]) : alto ? R.armS[1] : 0;
      const o = alto ? (lado === 0 ? R.shoulder : R.shoulderR) : lado === 0 ? [R.armS[0] - R.shoulderDown[0], R.shoulderDown[1]] : R.shoulderDown;
      const s = Math.sin((giro * Math.PI) / 180);
      const k = Math.cos((giro * Math.PI) / 180);
      parte(alto ? 'armUp' : 'armDown', 6, (x, y) => {
        const X = (S ? S - x : x) - o[0];
        const Y = y - o[1];
        return corpo(o[0] + X * k - Y * s, o[1] + X * s + Y * k);
      });
    };
    const ligar = (lado: 0 | 1) => {
      const v = lado ? pose.bracoD : pose.bracoE;
      const g = lado ? pose.giroD : pose.giroE;
      const sinal = lado ? -1 : 1;
      return v < 0.5
        ? { alto: false, giro: sinal * v * 2 * 62 + g }
        : { alto: true, giro: R.upRot[lado] - sinal * (1 - v) * 2 * 58 + g };
    };
    const e = ligar(0);
    const d = ligar(1);

    const peca = (p: Peca | null, f: Fn, base: { x: number; y: number; w: number; rot?: number }) => {
      if (!p) return;
      const t = this.peca(p);
      if (!t) return;
      const larg = base.w * p.escala;
      const alt = (larg * p.th) / p.tw;
      const a = ((base.rot ?? 0) * Math.PI) / 180;
      const s = Math.sin(a);
      const k = Math.cos(a);
      const ox = base.x + (p.dx * base.w) / 100 * k - (p.dy * base.w) / 100 * s;
      const oy = base.y + (p.dx * base.w) / 100 * s + (p.dy * base.w) / 100 * k;
      usar(t, true);
      this.malha({ x: -larg * p.ax, y: -alt * p.ay, w: larg, h: alt }, [0, 0, 1, 1], 8, (x, y) => f(ox + x * k - y * s, oy + x * s + y * k), () => [0, 0]);
    };

    const tras = cabeca(1);
    const frente = cabeca(0);
    const item = (s?: string) => (s ? acessorio(s) : null);
    const chapeu = item(look.cabeca);
    const baseCab = { x: R.headTop[0], y: R.headTop[1], w: 400, rot: R.tilt };
    if (chapeu?.atras) peca(chapeu.atras, tras, baseCab);
    parte('hairBack', 16, tras, nCab);
    if (e.alto) braco(0, true, e.giro);
    if (d.alto) braco(1, true, d.giro);
    parte('body', 14, corpo);
    if (!e.alto) braco(0, false, e.giro);
    if (!d.alto) braco(1, false, d.giro);
    peca(item(look.pescoco), corpo, { x: R.chest[0] + 8, y: R.chin[1] + 40, w: 260, rot: R.tilt * 0.3 });
    if (pose.objeto) peca(acessorio(pose.objeto), corpo, { x: R.chest[0], y: R.hip[1] - 10, w: 260, rot: pose.objetoGiro ?? 0 });
    if (pose.objeto === 'caderno') peca(acessorio('lapis'), corpo, { x: R.chest[0] + 62 + (pose.objetoGiro ?? 0) * 9, y: R.hip[1] - 42 + Math.abs(pose.objetoGiro ?? 0) * 4, w: 260, rot: 28 });
    parte('head', 16, frente, nCab);
    if (pose.olhos !== 'abertos') parte(pose.olhos === 'felizes' ? 'eyesHappy' : 'eyesClosed', 8, frente, nCab);
    if (pose.boca !== 'normal') parte(pose.boca === 'aberta' ? 'mouthOpen' : 'mouthWorry', 6, frente, nCab);
    const [o1, o2] = R.eyes;
    peca(item(look.rosto), frente, { x: (o1[0] + o2[0]) / 2, y: (o1[1] + o2[1]) / 2, w: R.eyeDist * 2, rot: R.tilt });
    peca(chapeu, frente, baseCab);

    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(this.canvas, 0, 0, w, h, 0, 0, W, H);
    return true;
  }
}

/** Quadros prontos: corpo inteiro ou só o rostinho. */
export function quadroCorpo(R: Rig, folga = 1) {
  const [x0, y0, x1, y1] = R.bbox;
  // sobra em cima para o chapéu e o pulo, e dos lados para os braços abertos
  const h = (y1 - y0) * 1.2 * folga;
  const w = h * 0.86;
  return { x: (x0 + x1) / 2 - w / 2, y: y1 + 50 - h, w, h };
}
export function quadroRosto(R: Rig, comChapeu = false) {
  const l = comChapeu ? 890 : 800;
  return { x: R.face[0] + 25 - l / 2, y: R.face[1] - (comChapeu ? 130 : 85) - l / 2, w: l, h: l };
}
