// Types for the vendored Hairline kernel (kernel.js, MIT, see LICENSE), hand
// written: only the parts of `HL` that src/hairline/pocketFigure.ts calls.
// The index comment at the top of kernel.js describes each function.

/** A point on the screen, in viewBox units (400 × 320). */
export type ScreenPoint = readonly [x: number, y: number];

/** A point in the world: x and y on the ground, z up. */
export type WorldPoint = readonly [x: number, y: number, z: number];

/** A point on a flat shape, before it is placed in the world. */
export type ShapePoint = readonly [u: number, v: number];

/** A camera; `fit` moves its origin. */
export interface Camera {
  /** Azimuth, in radians. */
  az: number;
  /** The sine of the elevation (0.5 is the 2:1 view). */
  k: number;
  /** Scale: viewBox units per world unit. */
  S: number;
  /** Screen x of the world origin. */
  ox: number;
  /** Screen y of the world origin. */
  oy: number;
}

/** A camera's projection: a world point to a screen point. */
export type Projection = (x: number, y: number, z: number) => ScreenPoint;

/** One sample of a ring: a point of a rounded footprint and its outward normal. */
export interface RingSample {
  /** Across. */
  u: number;
  /** Along. */
  v: number;
  /** The normal's u. */
  nu: number;
  /** The normal's v. */
  nv: number;
}

/** Whether a ring sample faces the camera. */
export type Facing = (sample: RingSample) => boolean;

/** A solid's outline and crease, as two path strings. */
export interface PrismPaths {
  /** The silhouette, closed. */
  sil: string;
  /** The crease along the top's visible front, open. */
  crease: string;
}

/** A group holding a silhouette path and a crease path. */
export interface Solid {
  /** The group. */
  g: SVGGElement;
  /** The silhouette path. */
  sil: SVGPathElement;
  /** The crease path. */
  cr: SVGPathElement;
}

/** A number that eases to a new target over 700 ms. */
export interface Tween {
  /** Where it started. */
  from: number;
  /** Where it goes. */
  to: number;
  /** When it started, in ms (`performance.now()`). */
  t0: number;
  /** How long it takes, in ms. */
  dur: number;
}

/** Collects tear-down functions. */
export interface Disposer {
  /** Adds one; they run in reverse order. */
  add: (fn: () => void) => void;
  /** Runs them all, once. */
  dispose: () => void;
}

/** A figure's place in the one frame loop. */
export interface Board {
  /** Asks for frames again after the tick said it was done. */
  wake: () => void;
  /** Leaves the loop. */
  unregister: () => void;
}

/** What a stage's pointer does to the figure. Points are in viewBox units. */
export interface PointerHandlers {
  /** The pointer moved over the stage. */
  move: (point: ScreenPoint) => void;
  /** The pointer left the stage. */
  leave: () => void;
}

/** The kernel's API, as `HL`. */
export interface Hairline {
  /** A camera at azimuth `azDeg` degrees, elevation sine `k`, scale `S`. */
  Cam: (azDeg: number, k: number, S: number) => Camera;
  /** `v` held between `a` and `b`. */
  clamp: (v: number, a: number, b: number) => number;
  /** A test of whether a ring sample faces the camera. */
  facing: (C: Camera) => Facing;
  /** Rounds every vertex of a closed polygon, one radius per vertex. */
  fillet: (
    points: readonly ShapePoint[],
    radii: readonly number[],
    n?: number,
  ) => ShapePoint[];
  /** Centres the screen box of the points on (cx, cy); call before `proj`. */
  fit: (
    C: Camera,
    points: readonly WorldPoint[],
    cx: number,
    cy: number,
  ) => void;
  /** A closed path string through screen points. */
  poly: (points: readonly ScreenPoint[]) => string;
  /** The camera's projection. */
  proj: (C: Camera) => Projection;
  /** Degrees to radians. */
  rad: (deg: number) => number;
  /** A rounded footprint and its crease ring, inset by `b`. */
  rings: (
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    r: number,
    b: number,
  ) => [ring: RingSample[], inner: RingSample[]];
  /** A solid standing on `ring` from `z0` to `z1`. */
  prism: (
    P: Projection,
    front: Facing,
    ring: readonly RingSample[],
    inner: readonly RingSample[] | null,
    z0: number,
    z1: number,
  ) => PrismPaths;
  /** An open polyline string through screen points. */
  open: (points: readonly ScreenPoint[]) => string;
  /** Whether a tween has landed. */
  tdone: (tw: Tween, now: number) => boolean;
  /** Retargets a tween from where it is, after `delay` ms. */
  tset: (tw: Tween, to: number, now: number, delay: number) => void;
  /** A tween's value at `now`. */
  tval: (tw: Tween, now: number) => number;
  /** A tween at rest on `v`. */
  tween: (v: number, dur?: number) => Tween;
  /** A new collector of tear-down functions. */
  disposer: () => Disposer;
  /** One svg element with these attributes, appended to `parent`. */
  mk: <K extends keyof SVGElementTagNameMap>(
    tag: K,
    attrs: Readonly<Record<string, string | number>>,
    parent?: Node,
  ) => SVGElementTagNameMap[K];
  /** Moves a circle to a screen point. */
  place: (el: Element, point: ScreenPoint) => void;
  /** Listens to the stage's pointer; returns the disposer. */
  pointer: (stage: HTMLElement, handlers: PointerHandlers) => () => void;
  /** A fading mirror of a solid under its floor. */
  reflect: (
    svg: SVGSVGElement,
    parent: Element,
    P: Projection,
    front: Facing,
    ring: readonly RingSample[],
    z0: number,
    depth: number,
  ) => void;
  /** Joins the frame loop; `tick` returns true to ask for another frame. */
  register: (
    stage: Element,
    tick: (dt: number, now: number) => boolean,
  ) => Board;
  /** A group with a silhouette path and a crease path. */
  solid: (parent: Element) => Solid;
  /** Writes `prism`'s paths into a solid's paths. */
  put: (el: Solid, paths: PrismPaths) => void;
}

/** The Hairline kernel. */
export declare const HL: Hairline;
