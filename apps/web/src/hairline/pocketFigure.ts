// Pocket: the empty folder's line figure (ADR 0020). An expanding file
// standing slightly open, with nothing inside. Six boards stand on a rounded
// floor: the back cover with its flap thrown back, four dividers with
// graduated tabs, and a low front cover with a thumb notch. Pleated gussets
// join them at both sides. The pocket nearest the pointer opens: the boards
// behind it lean back, the ones in front lean forward, staggered out from
// it, and the gussets stretch flat. The value is how far a pocket opens, in
// degrees.
//
// A port of the Hairline figure pocket.js to TypeScript: the same geometry,
// behaviour and numbers, drawn with the vendored kernel (vendor/kernel.js).

import {
  HL,
  type ScreenPoint,
  type ShapePoint,
  type Tween,
  type WorldPoint,
} from "./vendor/kernel.js";

const {
  Cam,
  clamp,
  facing,
  fillet,
  fit,
  poly,
  proj,
  rad,
  rings,
  prism,
  open,
  tdone,
  tset,
  tval,
  tween,
  disposer,
  mk,
  place,
  pointer,
  reflect,
  register,
  solid,
  put,
} = HL;

/** Where a figure is drawn. */
export interface FigureHost {
  /** The stage: the box that takes the pointer. */
  stage: HTMLElement;
  /** The svg inside the stage, viewBox `0 0 400 320`, empty. */
  svg: SVGSVGElement;
  /** Takes the figure's one-line read-out, for example "pocket 2 · 0". */
  read: { textContent: string | null };
}

/** A mounted figure. */
export interface FigureHandle {
  /** Sets how far a pocket opens, in degrees (10 to 28). */
  set: (value: number) => void;
  /** Stops the figure and empties the svg. */
  destroy: () => void;
}

/** The default value: a pocket opens 20°, the middle of the range 10 to 28. */
export const value = 20;

const N = 6,
  G = 12,
  W = 92,
  TK = 1.3,
  TW = 18,
  TH = 7,
  FL = 30;
const H = [72, 62, 62, 62, 62, 44];
const REST = [-15, -10, -5, 1, 6, 12];
const STEP = 40,
  MIN = -36,
  MAX = 32;

/** Entry `i` of a list the figure indexes within its bounds. */
function nth<T>(list: readonly T[], i: number): T {
  const item = list[i];
  if (item === undefined) throw new RangeError(`No entry ${String(i)}`);
  return item;
}

/** Plate i's outline, upright in its own plane: covers plain, dividers tabbed, the front cover notched. */
function outline(i: number): ShapePoint[] {
  const h = nth(H, i);
  if (i === 0)
    return fillet(
      [
        [0, 0],
        [W, 0],
        [W, h],
        [0, h],
      ],
      [1, 1, 3, 3],
    );
  if (i === N - 1) {
    const m = W / 2;
    return fillet(
      [
        [0, 0],
        [W, 0],
        [W, h],
        [m + 10, h],
        [m + 5, h - 6],
        [m - 5, h - 6],
        [m - 10, h],
        [0, h],
      ],
      [1, 1, 4, 2, 4, 4, 2, 4],
    );
  }
  const t0 = 6 + (i - 1) * 21;
  return fillet(
    [
      [0, 0],
      [W, 0],
      [W, h],
      [t0 + TW, h],
      [t0 + TW, h + TH],
      [t0, h + TH],
      [t0, h],
      [0, h],
    ],
    [1, 1, 3, 1.6, 2.2, 2.2, 1.6, 3],
  );
}

/** World point on plate i leaning th degrees: u across, v up its face; `back` steps to the far skin. */
function onPlate(
  i: number,
  th: number,
  u: number,
  v: number,
  back = 0,
): WorldPoint {
  const s = Math.sin(rad(th)),
    c = Math.cos(rad(th));
  return [u, i * G + v * s - back * c, v * c + back * s];
}

/** The flap's outline in the world and the point its clasp sits on. */
interface Flap {
  pts: WorldPoint[];
  clasp: WorldPoint;
}

/** The flap, hinged on the back cover's top edge and thrown back 50° past it; its clasp sits near the point. */
function flap(th: number): Flap {
  const top = onPlate(0, th, 0, nth(H, 0)),
    phi = rad(th - 50);
  const at = (u: number, v: number): WorldPoint => [
    u,
    top[1] + v * Math.sin(phi),
    top[2] + v * Math.cos(phi),
  ];
  const shape = fillet(
    [
      [0, 0],
      [W, 0],
      [W, 10],
      [W / 2 + 9, FL],
      [W / 2 - 9, FL],
      [0, 10],
    ],
    [0.5, 0.5, 4, 5, 5, 4],
  );
  return { pts: shape.map(([u, v]) => at(u, v)), clasp: at(W / 2, FL - 7) };
}

/** A gusset's outline and its fold line, in the world. */
interface Gusset {
  body: WorldPoint[];
  fold: WorldPoint[];
}

/** The gusset between plates i and i + 1 at side x = X, folding inward by an amount that shrinks as the pocket opens. */
function gusset(i: number, X: number, thA: number, thB: number): Gusset {
  const hg = Math.min(nth(H, i), nth(H, i + 1)) - 6,
    sg = X === 0 ? 1 : -1;
  const tA = onPlate(i, thA, X, hg),
    tB = onPlate(i + 1, thB, X, hg);
  const gap = Math.hypot(tB[1] - tA[1], tB[2] - tA[2]);
  const D = clamp(10 - gap * 0.2, 1.5, 9);
  const f: WorldPoint = [X + sg * D, (tA[1] + tB[1]) / 2, (tA[2] + tB[2]) / 2];
  const fb: WorldPoint = [X + sg * D * 0.35, (i + 0.5) * G, 0];
  return {
    body: [[X, i * G, 0], tA, f, tB, [X, (i + 1) * G, 0], fb],
    fold: [f, fb],
  };
}

/** Lean of plate i when pocket a is open by `op` degrees (a < 0: the rest fan). */
function lean(i: number, a: number, op: number): number {
  if (a < 0) return nth(REST, i);
  return i <= a
    ? clamp(-op - (a - i) * 3, MIN, MAX)
    : clamp(op + (i - a - 1) * 3, MIN, MAX);
}

/** One board: its outline, its two skins and its lean. */
interface Plate {
  shape: ShapePoint[];
  back: SVGPathElement;
  face: SVGPathElement;
  a: Tween;
  last: number;
}

/** One pocket's two gussets and the near one's fold. */
interface Pocket {
  far: SVGPathElement;
  near: SVGPathElement;
  fold: SVGPathElement;
}

/**
 * Draws the figure into the host's svg and starts answering its pointer.
 * @param host The stage, its empty svg and the read-out.
 * @param initial How far a pocket opens, in degrees; usually {@link value}.
 * @returns The handle: `set` changes the opening, `destroy` stops and clears.
 */
export function mount(
  { stage, svg, read }: FigureHost,
  initial: number,
): FigureHandle {
  const bag = disposer();
  let op = initial;

  const C = Cam(45, 0.5, 1.5);
  const ext: WorldPoint[] = [
    [-2, -3, -4],
    [W + 2, (N - 1) * G + 3, -4],
    [W, (N - 1) * G, 0],
    [0, -3, 0],
  ];
  for (const th of [MIN, nth(REST, 0)]) ext.push(...flap(th).pts);
  for (const th of [MAX, nth(REST, N - 1)])
    ext.push(
      onPlate(N - 1, th, 0, nth(H, N - 1)),
      onPlate(N - 1, th, W, nth(H, N - 1)),
    );
  ext.push(
    onPlate(1, MIN, 0, nth(H, 1) + TH),
    onPlate(4, MAX, W, nth(H, 4) + TH),
  );
  fit(C, ext, 200, 170);
  const P = proj(C),
    front = facing(C),
    pp = (q: WorldPoint): ScreenPoint => P(q[0], q[1], q[2]);

  const g = mk("g", {}, svg);
  const [ring, inner] = rings(-3, -4, W + 3, (N - 1) * G + 4, 5, 1.6);
  reflect(svg, g, P, front, ring, -4, 12);
  put(solid(g), prism(P, front, ring, inner, -4, 0));

  const flapEl = mk("path", { class: "sil" }, g);
  const clasp = mk("circle", { r: 1.7, class: "dot" }, g);
  const plates: Plate[] = [],
    pockets: Pocket[] = [];
  for (let i = 0; i < N; i++) {
    const grp = mk("g", {}, g);
    plates.push({
      shape: outline(i),
      back: mk("path", { class: "lo" }, grp),
      face: mk("path", { class: "sil" }, grp),
      a: tween(nth(REST, i)),
      last: NaN,
    });
    if (i < N - 1) {
      const gg = mk("g", {}, g);
      pockets.push({
        far: mk("path", { class: "lo" }, gg),
        near: mk("path", { class: "sil" }, gg),
        fold: mk("path", { class: "nf lo" }, gg),
      });
    }
  }

  const th = (i: number, now: number): number => tval(nth(plates, i).a, now);
  function drawPlate(i: number, t: number): void {
    const p = nth(plates, i);
    p.back.setAttribute(
      "d",
      poly(p.shape.map(([u, v]) => pp(onPlate(i, t, u, v, TK)))),
    );
    p.face.setAttribute(
      "d",
      poly(p.shape.map(([u, v]) => pp(onPlate(i, t, u, v)))),
    );
    if (i === 0) {
      const fl = flap(t);
      flapEl.setAttribute("d", poly(fl.pts.map(pp)));
      place(clasp, pp(fl.clasp));
    }
  }
  function drawPocket(i: number, tA: number, tB: number): void {
    const far = gusset(i, 0, tA, tB),
      near = gusset(i, W, tA, tB);
    const pocket = nth(pockets, i);
    pocket.far.setAttribute("d", poly(far.body.map(pp)));
    pocket.near.setAttribute("d", poly(near.body.map(pp)));
    pocket.fold.setAttribute("d", open(near.fold.map(pp)));
  }

  const B = register(stage, (_dt, now) => {
    let moving = false;
    const t = plates.map((_, i) => th(i, now));
    const changed = t.map((v, i) => v !== nth(plates, i).last);
    t.forEach((v, i) => {
      const p = nth(plates, i);
      if (nth(changed, i)) {
        drawPlate(i, v);
        p.last = v;
      }
      if (!tdone(p.a, now)) moving = true;
    });
    pockets.forEach((_, i) => {
      if (nth(changed, i) || nth(changed, i + 1))
        drawPocket(i, nth(t, i), nth(t, i + 1));
    });
    return moving;
  });
  bag.add(B.unregister);

  // Hit test on the pockets' REST mouths: fixed screen points that never move.
  const mouth = pockets.map((_, i) => {
    const h = Math.min(nth(H, i), nth(H, i + 1)) * 0.7;
    const a = onPlate(i, nth(REST, i), W / 2, h),
      b = onPlate(i + 1, nth(REST, i + 1), W / 2, h);
    return P(W / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
  });
  function hit([x, y]: ScreenPoint): number {
    let best = -1,
      bd = 70;
    mouth.forEach(([mx, my], i) => {
      const d = Math.hypot(x - mx, (y - my) * 1.6);
      if (d < bd) {
        bd = d;
        best = i;
      }
    });
    return best;
  }

  let act = -1;
  function setActive(a: number): void {
    if (a === act) return;
    const now = performance.now(),
      from = a >= 0 ? a + 0.5 : act + 0.5;
    act = a;
    plates.forEach((p, i) => {
      tset(p.a, lean(i, a, op), now, Math.abs(i - from) * STEP);
      p.face.classList.toggle("hi", i === a);
    });
    clasp.setAttribute("class", a < 0 ? "dot" : "dot m");
    read.textContent = a < 0 ? "rest" : `pocket ${String(a + 1)} · 0`;
    B.wake();
  }

  bag.add(
    pointer(stage, {
      move: (p) => {
        setActive(hit(p));
      },
      leave: () => {
        setActive(-1);
      },
    }),
  );
  bag.add(() => {
    svg.replaceChildren();
  });

  return {
    set: (v) => {
      op = v;
      if (act >= 0) {
        const now = performance.now();
        plates.forEach((p, i) => {
          tset(p.a, lean(i, act, op), now, 0);
        });
        B.wake();
      }
    },
    destroy: bag.dispose,
  };
}
