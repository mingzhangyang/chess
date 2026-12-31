// Draws the pieces of the 2.5D board: npx tsx scripts/renderPieces.ts [letters] [output folder]
//
// Each piece is a small solid described by distances (turned profiles, plus an
// inflated outline for the knight), traced from above at an angle and saved
// with its shadow as a WebP. Run it again after changing a shape or the light.
// The letters choose the pieces to draw, such as NB.
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { chromium } from '@playwright/test';
import { SPRITE } from '../src/utils/boardTilt';

type Solid = (x: number, y: number, z: number) => number;
type Point = [number, number];
type Rgb = [number, number, number];

const PIXELS_PER_SQUARE = 220;
const SAMPLES = 3;
/** How far the camera looks down on the pieces. Lower than on the board itself, so that shapes stay readable. */
const ELEVATION = 37 * Math.PI / 180;

// ---- Shapes. One unit is the width of a square; z points up from the board. ----

/** Points along an outline of M, L, Q and C commands with absolute coordinates. */
function trace(outline: string): Point[] {
  const points: Point[] = [];
  for (const [, command, rest] of outline.matchAll(/([MLQC])([^MLQC]*)/g)) {
    const n = rest.trim().split(/[\s,]+/).map(Number);
    const from = points.at(-1);
    if (!from || command === 'M' || command === 'L') {
      points.push([n[0], n[1]]);
      continue;
    }
    for (let step = 1; step <= 14; step++) {
      const t = step / 14;
      const s = 1 - t;
      points.push(command === 'Q'
        ? [s * s * from[0] + 2 * s * t * n[0] + t * t * n[2], s * s * from[1] + 2 * s * t * n[1] + t * t * n[3]]
        : [
          s ** 3 * from[0] + 3 * s * s * t * n[0] + 3 * s * t * t * n[2] + t ** 3 * n[4],
          s ** 3 * from[1] + 3 * s * s * t * n[1] + 3 * s * t * t * n[3] + t ** 3 * n[5],
        ]);
    }
  }
  return points;
}

/** Signed distance to a closed outline, looked up in a grid because it is needed millions of times. */
function outlineDistance(points: Point[]): (x: number, y: number) => number {
  const [x0, y0, cell, columns, rows] = [-0.7, -0.3, 0.005, 281, 341];
  const grid = new Float32Array(columns * rows);
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      const [x, y] = [x0 + column * cell, y0 + row * cell];
      let nearest = Infinity;
      let inside = false;
      points.forEach(([ax, ay], index) => {
        const [bx, by] = points[(index + 1) % points.length];
        const [ex, ey] = [bx - ax, by - ay];
        const t = Math.min(1, Math.max(0, ((x - ax) * ex + (y - ay) * ey) / (ex * ex + ey * ey || 1)));
        nearest = Math.min(nearest, Math.hypot(x - ax - t * ex, y - ay - t * ey));
        if (ay > y !== by > y && x < ax + (y - ay) * ex / ey) inside = !inside;
      });
      grid[row * columns + column] = inside ? -nearest : nearest;
    }
  }
  return (x, y) => {
    const fx = Math.min(columns - 1.001, Math.max(0, (x - x0) / cell));
    const fy = Math.min(rows - 1.001, Math.max(0, (y - y0) / cell));
    const [column, row] = [Math.floor(fx), Math.floor(fy)];
    const [u, v] = [fx - column, fy - row];
    const at = row * columns + column;
    return (grid[at] * (1 - u) + grid[at + 1] * u) * (1 - v) + (grid[at + columns] * (1 - u) + grid[at + columns + 1] * u) * v;
  };
}

/** Turned on a lathe: the outline gives the radius at each height. */
function turned(outline: string): Solid {
  const right = trace(outline);
  const distance = outlineDistance([...right, ...right.map(([x, y]): Point => [-x, y]).reverse()]);
  return (x, y, z) => distance(Math.hypot(x, y), z);
}
const ball = (height: number, radius: number): Solid => (x, y, z) => Math.hypot(x, y, z - height) - radius;
const box = (width: number, depth: number, from: number, to: number): Solid => (x, y, z) =>
  Math.max(Math.abs(x) - width / 2, Math.abs(y) - depth / 2, from - z, z - to) - 0.006;
const join = (...solids: Solid[]): Solid => (x, y, z) => {
  let nearest = Infinity;
  for (const solid of solids) nearest = Math.min(nearest, solid(x, y, z));
  return nearest;
};
const cut = (solid: Solid, hole: Solid): Solid => (x, y, z) => Math.max(solid(x, y, z), -hole(x, y, z));

/** The same moulded foot under every piece. */
const foot = (r: number) => `M0 0 L${r - 0.02} 0 Q${r} 0 ${r} .02 L${r} .055 Q${r} .085 ${r - 0.03} .09`
  + ` Q${r - 0.045} .095 ${r - 0.04} .11 Q${r - 0.035} .145 ${r - 0.075} .155`;

const pawn = join(
  turned(`${foot(0.28)} C.13 .19 .1 .28 .085 .4 L.085 .425 L.145 .435 Q.165 .45 .145 .465 L.08 .48 L0 .5`),
  ball(0.59, 0.137),
);

const rookNotches: Solid = (x, y, z) => {
  let nearest = Infinity;
  for (const angle of [0.26, 0.26 + Math.PI / 3, 0.26 + 2 * Math.PI / 3]) {
    nearest = Math.min(nearest, Math.abs(x * Math.sin(angle) - y * Math.cos(angle)) - 0.036);
  }
  return Math.max(nearest, 0.7 - z);
};
const rook = cut(
  turned(`${foot(0.31)} C.19 .19 .175 .3 .165 .5 L.165 .52 Q.215 .535 .215 .56 L.225 .58 L.232 .775 Q.232 .785 .22 .785`
    + ' L.165 .785 L.155 .7 L0 .69'),
  rookNotches,
);

const bishop = cut(
  join(
    turned(`${foot(0.29)} C.13 .2 .1 .32 .083 .55 L.083 .57 L.155 .582 Q.175 .597 .155 .612 L.1 .63 L.09 .65`
      + ' C.17 .7 .16 .82 .03 .945 L0 .95'),
    ball(0.965, 0.038),
  ),
  // The slit of the mitre leans to the right.
  (x, _y, z) => Math.max(Math.abs((x - 0.035) * 0.85 - (z - 0.83) * 0.52) - 0.013, 0.8 - z + (0.035 - x) * 0.6),
);

const queenDips: Solid = (x, y, z) => {
  const turn = Math.PI / 5;
  const angle = Math.atan2(y, x);
  const nearest = Math.round(angle / turn) * turn;
  return Math.hypot(x - 0.215 * Math.cos(nearest), y - 0.215 * Math.sin(nearest), z - 1.045) - 0.058;
};
const queen = join(
  cut(
    turned(`${foot(0.325)} C.16 .2 .11 .36 .09 .66 L.09 .68 L.17 .692 Q.19 .708 .17 .724 L.115 .74 L.105 .77`
      + ' C.12 .86 .15 .95 .205 1.02 L.185 1.035 L.15 1 L0 .99'),
    queenDips,
  ),
  turned('M0 .9 L.13 .98 Q.12 1.045 .03 1.075 L0 1.075'),
  ball(1.095, 0.042),
);

const king = join(
  turned(`${foot(0.335)} C.17 .2 .12 .36 .1 .7 L.1 .72 L.18 .732 Q.2 .748 .18 .764 L.125 .78 L.115 .81`
    + ' C.125 .9 .15 .97 .18 1.03 Q.18 1.045 .165 1.05 Q.1 1.1 .035 1.115 L0 1.115'),
  box(0.045, 0.04, 1.1, 1.27),
  box(0.135, 0.04, 1.165, 1.21),
);

// The knight looks left. Its side view is inflated: thick inside, thin at the outline.
const head = outlineDistance(trace('M-.18 .13 C-.2 .27 -.1 .36 -.065 .475 C-.05 .53 -.08 .555 -.13 .55 L-.19 .51'
  + ' C-.23 .475 -.285 .48 -.305 .53 C-.32 .575 -.3 .61 -.27 .655 C-.22 .73 -.2 .8 -.145 .845 L-.125 .95'
  + ' C-.09 .935 -.06 .9 -.04 .87 C.12 .86 .235 .71 .24 .5 C.245 .36 .2 .26 .21 .13'));
const mane = outlineDistance(trace('M-.05 .9 C.02 .74 .12 .66 .1 .3 L.4 .3 L.4 .9'));
const knightBody: Solid = (x, y, z) => {
  const edge = head(x, z);
  if (edge > 0.03) return Math.hypot(edge, Math.max(0, Math.abs(y) - 0.16)) * 0.8;
  const inside = Math.min(1, Math.max(0, -edge / 0.115));
  let thickness = (0.085 + 0.08 * Math.max(0, 0.75 - z)) * Math.sqrt(1 - (1 - inside) ** 2) + 0.045 * inside;
  // Mane, cheek, eye, nostril and mouth.
  const hair = -mane(x, z);
  if (hair > -0.02) {
    const lock = Math.sin((z * 0.9 - x * 0.75) * 58);
    thickness += Math.min(1, Math.max(0, (hair + 0.02) / 0.02)) * (0.012 + 0.009 * lock) * Math.min(1, inside * 3);
  }
  thickness += 0.018 * Math.exp(-(((x + 0.09) / 0.055) ** 2 + ((z - 0.63) / 0.06) ** 2));
  thickness -= 0.028 * Math.exp(-(((x + 0.155) / 0.016) ** 2 + ((z - 0.735) / 0.013) ** 2));
  thickness -= 0.02 * Math.exp(-(((x + 0.272) / 0.012) ** 2 + ((z - 0.585) / 0.014) ** 2));
  if (x < -0.2) thickness -= 0.014 * Math.exp(-(((z - 0.535 - (x + 0.3) * 0.18) / 0.008) ** 2));
  return Math.max(edge, (Math.abs(y) - thickness) * 0.55);
};
const knight = join(turned(`${foot(0.305)} L.2 .165 L0 .17`), knightBody);

const PIECES: Record<string, Solid> = { P: pawn, N: knight, B: bishop, R: rook, Q: queen, K: king };

// ---- Light ----

const unit = (x: number, y: number, z: number): Rgb => {
  const length = Math.hypot(x, y, z) || 1;
  return [x / length, y / length, z / length];
};
const RAY: Rgb = [0, Math.cos(ELEVATION), -Math.sin(ELEVATION)];
const UP: Rgb = [0, Math.sin(ELEVATION), Math.cos(ELEVATION)];
// From the right and the front: shadows then fall to the left and the back, on
// squares that the page draws before the square of the piece.
const SUN = unit(0.4, -0.42, 1.1);
const FILL = unit(-0.8, -0.35, 0.35);

/** Smooth random values from 0 to 1, one lump per unit. */
function noise(x: number, y: number, z: number): number {
  const [ix, iy, iz] = [Math.floor(x), Math.floor(y), Math.floor(z)];
  const ease = (t: number) => t * t * (3 - 2 * t);
  const [u, v, w] = [ease(x - ix), ease(y - iy), ease(z - iz)];
  let sum = 0;
  for (let corner = 0; corner < 8; corner++) {
    const [cx, cy, cz] = [corner & 1, corner >> 1 & 1, corner >> 2];
    let hash = Math.imul(ix + cx, 374761393) ^ Math.imul(iy + cy, 668265263) ^ Math.imul(iz + cz, 1274126177);
    hash = Math.imul(hash ^ hash >>> 13, 1103515245);
    sum += ((hash ^ hash >>> 16) >>> 0) / 2 ** 32 * (cx ? u : 1 - u) * (cy ? v : 1 - v) * (cz ? w : 1 - w);
  }
  return sum;
}
const clouds = (x: number, y: number, z: number) =>
  0.55 * noise(x, y, z) + 0.3 * noise(x * 2.1, y * 2.1, z * 2.1) + 0.15 * noise(x * 4.3, y * 4.3, z * 4.3);

type Pattern = (x: number, y: number, z: number) => number;
/** The rings of a trunk that grew beside the piece, with fibres running up. */
const grain: Pattern = (x, y, z) => {
  const ring = Math.hypot(x - 0.42, y + 0.5) + 0.07 * noise(x * 3, y * 3, z * 1.6) + 0.035 * z;
  const wave = (ring * 15) % 1;
  return 0.75 * wave ** 2.2 * Math.min(1, (1 - wave) * 6) + 0.35 * noise(x * 60, y * 60, z * 5);
};
const mist: Pattern = (x, y, z) => Math.min(1, Math.max(0, (clouds(x * 4 + 7, y * 4, z * 4) - 0.34) * 3.2));
/** Thin lines where the clouds are at half their height. */
const veins = (width: number): Pattern => (x, y, z) => {
  const bend = 0.5 * clouds(x * 3, y * 3 + 5, z * 3);
  const line = Math.abs(clouds(x * 2.2 + bend, y * 2.2 + bend, z * 2.2 - x * 1.6) - 0.5);
  return Math.max(0, 1 - line / width) ** 1.5;
};

interface Material {
  /** Color in full light, in the shade and where the surface turns away. */
  base: Rgb;
  shade: Rgb;
  rim: Rgb;
  /** How strongly it mirrors the room. */
  gloss: number;
  /** A second color for the parts that the pattern picks out. */
  pattern?: Pattern;
  veined?: Rgb;
  /** How far light travels inside, which softens the shading and makes thin parts glow. */
  clear?: number;
  /** Shows nothing but the room, in the base color. */
  metal?: boolean;
}
/** The material of each side, light and dark. The names are those of src/hooks/useBoardAppearance.ts. */
const MATERIALS: Record<string, { w: Material; b: Material }> = {
  ivory: {
    w: { base: [0.96, 0.89, 0.76], shade: [0.52, 0.39, 0.27], gloss: 0.3, rim: [0.36, 0.25, 0.15] },
    b: { base: [0.22, 0.2, 0.2], shade: [0.06, 0.055, 0.06], gloss: 0.6, rim: [0.66, 0.67, 0.72] },
  },
  wood: {
    w: { base: [0.93, 0.72, 0.43], shade: [0.42, 0.25, 0.11], gloss: 0.16, rim: [0.4, 0.23, 0.1], pattern: grain, veined: [0.66, 0.41, 0.18] },
    b: { base: [0.44, 0.2, 0.11], shade: [0.12, 0.05, 0.03], gloss: 0.26, rim: [0.55, 0.33, 0.22], pattern: grain, veined: [0.17, 0.07, 0.045] },
  },
  jade: {
    w: { base: [0.92, 0.94, 0.84], shade: [0.5, 0.6, 0.46], gloss: 0.42, rim: [0.8, 0.88, 0.74], pattern: mist, veined: [0.74, 0.85, 0.69], clear: 0.7 },
    b: { base: [0.08, 0.32, 0.22], shade: [0.01, 0.1, 0.07], gloss: 0.55, rim: [0.24, 0.54, 0.39], pattern: mist, veined: [0.025, 0.15, 0.11], clear: 0.6 },
  },
  brass: {
    w: { base: [1, 0.77, 0.36], shade: [0.2, 0.1, 0.02], gloss: 1.25, rim: [1, 0.88, 0.6], metal: true },
    b: { base: [0.34, 0.31, 0.32], shade: [0.04, 0.035, 0.04], gloss: 1.25, rim: [0.66, 0.63, 0.62], metal: true },
  },
  marble: {
    w: { base: [0.96, 0.96, 0.95], shade: [0.5, 0.52, 0.56], gloss: 0.34, rim: [0.42, 0.44, 0.48], pattern: veins(0.05), veined: [0.52, 0.55, 0.6], clear: 0.25 },
    b: { base: [0.13, 0.14, 0.15], shade: [0.03, 0.035, 0.04], gloss: 0.6, rim: [0.55, 0.58, 0.62], pattern: veins(0.022), veined: [0.86, 0.84, 0.8] },
  },
};

function march(solid: Solid, ox: number, oy: number, oz: number, [dx, dy, dz]: Rgb, limit: number): number {
  let t = 0;
  for (let step = 0; step < 160 && t < limit; step++) {
    const distance = solid(ox + dx * t, oy + dy * t, oz + dz * t);
    if (distance < 0.0012) return t;
    t += Math.max(distance, 0.0015);
  }
  return Infinity;
}

/** 1 in full light, 0 in full shadow, with a soft edge. */
function sunlight(solid: Solid, x: number, y: number, z: number): number {
  let light = 1;
  for (let t = 0.02, step = 0; step < 110 && t < 1.5; step++) {
    const distance = solid(x + SUN[0] * t, y + SUN[1] * t, z + SUN[2] * t);
    light = Math.min(light, 0.5 + 0.5 * distance / (0.11 * t));
    if (light <= 0) return 0;
    t += Math.min(0.03, Math.max(0.006, Math.abs(distance) * 0.5));
  }
  return light * light * (3 - 2 * light);
}

/** How open the surroundings are, from 0 to 1. */
function openness(solid: Solid, x: number, y: number, z: number, [nx, ny, nz]: Rgb, reach: number): number {
  let closed = 0;
  let weight = 1;
  for (let step = 1; step <= 5; step++) {
    const h = reach * step / 5;
    const distance = Math.min(solid(x + nx * h, y + ny * h, z + nz * h), z + nz * h);
    closed += weight * Math.max(0, h - distance) / reach;
    weight *= 0.75;
  }
  return Math.max(0, 1 - 0.75 * closed);
}

/** What a polished surface mirrors: a bright window up on the right, a dim room elsewhere. */
function room(x: number, y: number, z: number): number {
  const window = Math.max(0, x * SUN[0] + y * SUN[1] + z * SUN[2]);
  const strip = Math.max(0, x * -0.72 + y * -0.35 + z * 0.6);
  return 1.5 * window ** 26 + 0.55 * Math.min(1, Math.max(0, (window - 0.82) * 9)) + 0.3 * strip ** 9 + 0.1 * Math.max(0, z);
}

interface Sample { place: Rgb; normal: Rgb; sun: number; open: number; thin: number }

/** The piece as seen at a point of the picture, or null where it leaves the board visible. */
function look(solid: Solid, u: number, v: number): Sample | null {
  const [ox, oy, oz] = [u, v * UP[1] - RAY[1] * 2, v * UP[2] - RAY[2] * 2];
  const t = march(solid, ox, oy, oz, RAY, -oz / RAY[2]);
  if (t === Infinity) return null;
  const [x, y, z] = [ox + RAY[0] * t, oy + RAY[1] * t, oz + RAY[2] * t];
  const e = 0.004;
  const normal = unit(
    solid(x + e, y, z) - solid(x - e, y, z), solid(x, y + e, z) - solid(x, y - e, z), solid(x, y, z + e) - solid(x, y, z - e),
  );
  const lift = 0.008;
  return {
    place: [x, y, z], normal,
    sun: sunlight(solid, x + normal[0] * lift, y + normal[1] * lift, z + normal[2] * lift),
    open: openness(solid, x, y, z, normal, 0.16),
    thin: Math.min(1, Math.max(0, 1 + solid(x - normal[0] * 0.11, y - normal[1] * 0.11, z - normal[2] * 0.11) / 0.1)),
  };
}

/** How dark the piece makes the board, for every pixel and also behind the piece. */
function boardShadow(solid: Solid, width: number, height: number): Float32Array {
  let shadow = new Float32Array(width * height).map((_, at) => {
    const x = SPRITE.left + (at % width + 0.5) / PIXELS_PER_SQUARE;
    const y = (SPRITE.top - (Math.floor(at / width) + 0.5) / PIXELS_PER_SQUARE) / UP[1];
    const near = Math.min(1, Math.max(0, solid(x, y, 0.01) / 0.09));
    return 1 - (1 - 0.6 * (1 - sunlight(solid, x, y, 0.004))) * (0.6 + 0.4 * near ** 0.7);
  });
  // Blurred along the rows and then the columns, three times over.
  for (const [step, count] of [[1, width], [width, height], [1, width], [width, height], [1, width], [width, height]]) {
    shadow = shadow.map((_, at) => {
      const place = Math.floor(at / step) % count;
      let sum = 0;
      for (let offset = -4; offset <= 4; offset++) {
        if (place + offset >= 0 && place + offset < count) sum += shadow[at + offset * step];
      }
      return sum / 9;
    });
  }
  return shadow;
}

/** What metal mirrors: sharper than the shine on other materials, with a dark horizon over the lit board. */
function metalRoom(x: number, y: number, z: number): number {
  const ground = 0.55 * Math.min(1, Math.max(0, -z - 0.06) * 2.2);
  const sky = 0.38 * Math.min(1, Math.max(0, z - 0.04) * 1.6);
  const lamp = 0.7 * Math.min(1, Math.max(0, x * -0.85 - y * 0.35 + z * 0.4 - 0.72) * 7);
  return 0.08 + ground + sky + lamp + room(x, y, z);
}

function shade({ place, normal: [nx, ny, nz], sun, open, thin }: Sample, material: Material): Rgb {
  const { shade: dark, gloss, rim, clear = 0 } = material;
  const picked = material.pattern?.(...place) ?? 0;
  const base = material.base.map((value, channel) => value + ((material.veined?.[channel] ?? value) - value) * picked);
  const facing = -(nx * RAY[0] + ny * RAY[1] + nz * RAY[2]);
  const mirrored: Rgb = [RAY[0] + 2 * facing * nx, RAY[1] + 2 * facing * ny, RAY[2] + 2 * facing * nz];
  const edge = (1 - Math.max(0, facing)) ** 3;
  const sunny = nx * SUN[0] + ny * SUN[1] + nz * SUN[2];
  if (material.metal) {
    const light = gloss * metalRoom(...mirrored) * (0.5 + 0.5 * sun) * (0.3 + 0.7 * open) + 0.16 * Math.max(0, sunny) * sun;
    return base.map((value, channel) => {
      const tint = value + (rim[channel] - value) * edge;
      // Bright reflections lose the color of the metal.
      return dark[channel] * 0.35 + tint * Math.min(1, light) + Math.max(0, light - 0.9) * 0.55;
    }) as Rgb;
  }
  const direct = Math.max(0, (sunny + clear * 0.5) / (1 + clear * 0.5)) * (sun + (1 - sun) * clear * 0.45);
  const fill = Math.max(0, nx * FILL[0] + ny * FILL[1] + nz * FILL[2]);
  const light = Math.min(1.15, 0.92 * direct + open * (0.22 * fill + 0.2 + 0.14 * nz) + clear * thin * 0.3);
  const mirror = room(...mirrored);
  return base.map((value, channel) => {
    const body = dark[channel] + (value - dark[channel]) * light;
    return (body + (rim[channel] - body) * edge * 0.6) * (0.55 + 0.45 * open) + gloss * mirror * (0.35 + 0.65 * sun) * open;
  }) as Rgb;
}

function render(solid: Solid): { name: string; pixels: Uint8ClampedArray }[] {
  const [width, height] = SPRITE_PIXELS;
  const looks = Object.entries(MATERIALS).flatMap(([name, sides]) => Object.entries(sides).map(([side, material]) => ({
    name: `${name}-${side}`, material, pixels: new Uint8ClampedArray(width * height * 4),
  })));
  const shadow = boardShadow(solid, width, height);
  for (let row = 0; row < height; row++) {
    for (let column = 0; column < width; column++) {
      const samples: (Sample | null)[] = [];
      for (let i = 0; i < SAMPLES * SAMPLES; i++) {
        const sx = (column + (i % SAMPLES + 0.5) / SAMPLES) / PIXELS_PER_SQUARE;
        const sy = (row + (Math.floor(i / SAMPLES) + 0.5) / SAMPLES) / PIXELS_PER_SQUARE;
        samples.push(look(solid, SPRITE.left + sx, SPRITE.top - sy));
      }
      for (const { material, pixels } of looks) {
        const sum = [0, 0, 0];
        let alpha = 0;
        for (const sample of samples) {
          if (!sample) {
            alpha += shadow[row * width + column];
            continue;
          }
          alpha += 1;
          shade(sample, material).forEach((value, channel) => { sum[channel] += Math.min(1, value); });
        }
        const at = (row * width + column) * 4;
        for (let channel = 0; channel < 3; channel++) pixels[at + channel] = alpha ? 255 * sum[channel] / alpha : 0;
        pixels[at + 3] = 255 * alpha / samples.length;
      }
    }
  }
  return looks;
}

const SPRITE_PIXELS = [
  Math.round((SPRITE.right - SPRITE.left) * PIXELS_PER_SQUARE), Math.round((SPRITE.top - SPRITE.bottom) * PIXELS_PER_SQUARE),
];

const folder = path.resolve(process.argv[3] ?? path.join(import.meta.dirname, '../src/assets/pieces'));
mkdirSync(folder, { recursive: true });
const browser = await chromium.launch();
const page = await browser.newPage();
for (const type of process.argv[2] ?? 'PNBRQK') {
  for (const { name, pixels } of render(PIECES[type])) {
    // The browser is only here for its WebP encoder.
    const encoded = await page.evaluate(([data, width, height]) => {
      const canvas = document.createElement('canvas');
      [canvas.width, canvas.height] = [width, height];
      const bytes = Uint8ClampedArray.from(atob(data), character => character.charCodeAt(0));
      canvas.getContext('2d')!.putImageData(new ImageData(bytes, width, height), 0, 0);
      return canvas.toDataURL('image/webp', 0.86).split(',')[1];
    }, [Buffer.from(pixels.buffer).toString('base64'), ...SPRITE_PIXELS] as [string, number, number]);
    const file = path.join(folder, `${name}${type}.webp`);
    writeFileSync(file, Buffer.from(encoded, 'base64'));
    console.log(path.relative(process.cwd(), file), `${Math.round(encoded.length * 0.75 / 102.4) / 10} KB`);
  }
}
await browser.close();
