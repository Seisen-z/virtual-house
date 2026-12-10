// The office layout: six phase rooms (one per playbook phase), a shared hall, walkable grid and activity spots.
// Coordinates are in tiles (1 tile = 16 world px). Edit this file to redesign the building.
import { FURNITURE, TILE, type Dir, type FloorKind, type FurnitureKind, type HeldItem, type IconName, type Pose } from '../art/api';

export interface Furn {
  kind: FurnitureKind;
  x: number; // floor: top-left tile of footprint. wall: left tile of the span
  y: number; // floor: top-left tile. wall: first FLOOR row of the room (wall base line)
  variant?: string;
  state?: number;
  dx?: number; // pixel nudge (centres chairs under 2-wide desks)
  seed?: number;
}

export interface Room {
  id: string;
  name: string;
  x: number; y: number; w: number; h: number; // floor rect, in tiles
  floor: FloorKind;
  seed: number;
  northGap?: [number, number]; // doorway in the 2-tile north wall face: [first tile x, width]
  southGap?: [number, number]; // doorway in the 1-tile south wall
}

export interface Spot {
  id: string;
  kind: 'stand' | 'seat';
  tx: number; ty: number;       // tile the agent walks to
  px: number; py: number;       // exact feet position when settled (world px)
  dir: Dir;
  pose: Pose;
  held?: HeldItem;
  seated?: boolean;
  icon?: IconName;
  label: string;
  furnIndex?: number;           // furniture drawn together with the agent (chair / sofa)
  outdoor?: boolean;            // in the yard (not inside the building)
}

// The building is authored in its own coordinates and then shifted by (OX, OY) so there is garden on every side.
export const OX = 8, OY = 7;
export const W = 54, H = 38;

// ---- six rooms: top row y=5..10, hall y=12..16, bottom row y=19..24 ----
const X0 = [3, 14, 25];
const TOP_Y = 5, BOT_Y = 19;
export const ROOMS: Room[] = [
  { id: 'discovery', name: 'Discovery', x: X0[0], y: TOP_Y, w: 10, h: 6, floor: 'marble', seed: 11, southGap: [X0[0] + 8, 2] },
  { id: 'design', name: 'Design', x: X0[1], y: TOP_Y, w: 10, h: 6, floor: 'carpet', seed: 23, southGap: [X0[1] + 8, 2] },
  { id: 'architecture', name: 'Architecture & Data', x: X0[2], y: TOP_Y, w: 10, h: 6, floor: 'carpet', seed: 5, southGap: [X0[2] + 8, 2] },
  { id: 'engineering', name: 'Engineering', x: X0[0], y: BOT_Y, w: 10, h: 6, floor: 'carpet', seed: 17, northGap: [X0[0] + 8, 2] },
  { id: 'quality', name: 'Quality & Security', x: X0[1], y: BOT_Y, w: 10, h: 6, floor: 'carpet', seed: 31, northGap: [X0[1] + 8, 2] },
  { id: 'release', name: 'Release & Docs', x: X0[2], y: BOT_Y, w: 10, h: 6, floor: 'wood', seed: 41, northGap: [X0[2] + 8, 2] },
  // detached Scripting Lab in the north garden (final position x 32..41, y 2..7; this file is authored before the shift)
  { id: 'scripting', name: 'Scripting Lab', x: 32 - OX, y: 2 - OY, w: 10, h: 6, floor: 'carpet', seed: 53, southGap: [32 - OX + 8, 2] },
];
export const CORRIDOR = { x: 3, y: 12, w: 32, h: 5 };
export const RUGS = [
  { x: 3, y: 14, w: 7, h: 3, color: '#4f6aa8' },
  { x: 28, y: 14, w: 7, h: 2, color: '#a85a4a' },
];

export const FURNITURE_LIST: Furn[] = [];
const f = (kind: FurnitureKind, x: number, y: number, extra: Partial<Furn> = {}): number => { FURNITURE_LIST.push({ kind, x, y, ...extra }); return FURNITURE_LIST.length - 1; };

// ---- desks: how many agents sit in each room, in playbook order (01..25) ----
const SEATS_PER_ROOM = [3, 5, 2, 5, 5, 5, 3];   // 01-03 | 04-08 | 09-10 | 11-15 | 16-20 | 21-25 | 26-28 (Scripting Lab)
const DESK_COLS = [0, 3, 6];                 // x offsets of 2-wide desks inside a room
const deskSeats: { desk: number; chair: number }[] = [];
ROOMS.forEach((r, ri) => {
  const variants = ['wood', 'white', 'dark'];
  for (let s = 0; s < SEATS_PER_ROOM[ri]; s++) {
    const col = DESK_COLS[s % 3], row = s < 3 ? 2 : 4;
    const x = r.x + col, y = r.y + row;
    const desk = f('desk', x, y, { variant: variants[(ri + s) % 3], seed: x * 7 + y });
    const chair = f('office_chair', x, y + 1, { variant: ['blue', 'gray', 'black'][(ri + s) % 3], dx: 8 });
    deskSeats.push({ desk, chair });
  }
});

// ---- room decoration (keeps row y0+1 and the two east columns free for walking) ----
ROOMS.forEach((r, ri) => {
  f('window', r.x + 1, r.y); f('clock', r.x + 8, r.y);
  if (ri % 3 === 1) f('whiteboard', r.x + 4, r.y); else f('poster', r.x + 4, r.y, { variant: ['code', 'rocket', 'ship_it', 'bug', 'coffee', 'cat', 'code'][ri] });
  f('plant_tall', r.x, r.y, { variant: ['ficus', 'palm', 'monstera', 'bonsai', 'ficus', 'palm', 'bonsai'][ri] });
  f('bookshelf', r.x + 6, r.y);
  f('filing_cabinet', r.x + 9, r.y);
});
f('plant_small', 12, 24, { variant: 'fern' }); f('floor_lamp', 23, 24); f('plant_small', 34, 24, { variant: 'succulent' });

// ---- the hall: kitchenette, lounge, arcade ----
// (columns 11-12, 22-23, 33-34 stay clear at rows 12 and 16: they are the doorways)
f('fridge', 3, 12); f('counter', 4, 12, { variant: 'drawers' }); f('counter_sink', 5, 12); f('coffee_machine', 6, 12);
f('counter', 14, 12, { variant: 'plain' }); f('microwave', 15, 12); f('vending_machine', 17, 12); f('water_cooler', 18, 12); f('vending_machine', 19, 12);
f('counter', 25, 12, { variant: 'plain' }); f('coffee_machine', 26, 12); f('counter', 27, 12, { variant: 'drawers' }); f('water_cooler', 29, 12); f('vending_machine', 30, 12);
f('cafe_table', 8, 14); f('cafe_table', 15, 14); f('cafe_table', 26, 14);
const hallChairs = [
  f('cafe_chair', 7, 14, { variant: 'right' }), f('cafe_chair', 9, 14, { variant: 'left' }),
  f('cafe_chair', 14, 14, { variant: 'right' }), f('cafe_chair', 16, 14, { variant: 'left' }),
  f('cafe_chair', 25, 14, { variant: 'right' }), f('cafe_chair', 27, 14, { variant: 'left' }),
];
const sofaA = f('sofa', 3, 14, { variant: 'down' }); f('coffee_table', 3, 15);
const sofaB = f('sofa', 28, 14, { variant: 'down' }); f('coffee_table', 28, 15);
const bean = [f('beanbag', 6, 16, { variant: 'red' }), f('beanbag', 7, 16, { variant: 'blue' }), f('beanbag', 8, 16, { variant: 'yellow' }), f('beanbag', 32, 14, { variant: 'green' })];
f('pingpong_table', 18, 14); f('arcade', 25, 15); f('arcade', 26, 15);
f('plant_tall', 10, 13, { variant: 'palm' }); f('plant_tall', 21, 13, { variant: 'ficus' }); f('plant_tall', 34, 14, { variant: 'monstera' });
f('bench', 12, 14); f('trash_bin', 31, 16); f('floor_lamp', 3, 16);
[[1, 28], [5, 28], [9, 28], [28, 28], [33, 28], [36, 28]].forEach(([x, y]) => f('plant_tall', x, y - 2, { variant: 'palm' }));

// ---- shift the finished building so there is room for grounds on every side ----
ROOMS.forEach(r => { r.x += OX; r.y += OY; if (r.southGap) r.southGap = [r.southGap[0] + OX, r.southGap[1]]; if (r.northGap) r.northGap = [r.northGap[0] + OX, r.northGap[1]]; });
CORRIDOR.x += OX; CORRIDOR.y += OY; RUGS.forEach(r => { r.x += OX; r.y += OY; });
FURNITURE_LIST.forEach(fu => { fu.x += OX; fu.y += OY; });

// ---- the grounds (absolute tile coordinates from here on) ----
export const BUILD = { x: 10, y: 10, w: 34, h: 23 };               // outer box of the building incl. walls: x 10..43, y 10..32
export const DOORS = [{ x: 10, y: 20, h: 3 }, { x: 43, y: 20, h: 3 }];   // west and east doors out of the hall
export const PATHS = [{ x: 0, y: 20, w: 11, h: 3 }, { x: 43, y: 20, w: 11, h: 3 }];
export const POND = { x: 21, y: 2, w: 8, h: 5 };                 // north garden
export const COURT = { x: 46, y: 25, w: 6, h: 6 };               // east park, half court with the hoop on the north edge
export const BBQ = { x: 52, y: 17 };
export const YOGA = { x: 5, y: 27, w: 4, h: 4 };                 // west lawn

f('pingpong_table', 47, 12);
const picnicE = [f('cafe_chair', 48, 17, { variant: 'right' }), f('cafe_chair', 50, 17, { variant: 'left' })]; f('cafe_table', 49, 17);
const picnicW = [f('cafe_chair', 3, 13, { variant: 'right' }), f('cafe_chair', 5, 13, { variant: 'left' })]; f('cafe_table', 4, 13);
const picnicN = [f('cafe_chair', 12, 4, { variant: 'right' }), f('cafe_chair', 14, 4, { variant: 'left' })]; f('cafe_table', 13, 4);
const benches = [f('bench', 23, 7, { variant: 'down' }), f('bench', 27, 7, { variant: 'down' }), f('bench', 2, 24, { variant: 'down' }), f('bench', 47, 31, { variant: 'down' })];
const sofaN = f('sofa', 5, 3, { variant: 'down' }); f('coffee_table', 5, 4);
const beans = [f('beanbag', 1, 28, { variant: 'blue' }), f('beanbag', 2, 28, { variant: 'yellow' }), f('beanbag', 44, 31, { variant: 'green' }), f('beanbag', 45, 31, { variant: 'red' }), f('beanbag', 44, 4, { variant: 'red' }), f('beanbag', 45, 4, { variant: 'blue' })];
const TREE_V = ['palm', 'ficus', 'monstera', 'bonsai'];
let treeN = 0; const tree = (x: number, y: number) => f('plant_tall', x, y, { variant: TREE_V[treeN++ % 4] });
for (let y = 0; y <= 31; y += 3) { if (y >= 18 && y <= 24) continue; tree(0, y); tree(W - 1, y + 1); }       // west and east edge rows
for (let x = 2; x < W - 2; x += 3) if (x < 29 || x > 43) tree(x, 0);        // (the Scripting Lab stands at x 31..42)                                                              // north edge row
for (let x = 3; x < W - 3; x += 4) if ((x < 20 || x > 29) && (x < 30 || x > 43)) tree(x, 8);                                         // row along the north wall
([[2, 11], [8, 11], [8, 15], [1, 17], [8, 26], [8, 31], [1, 31], [5, 32], [45, 11], [52, 11], [52, 14], [45, 15], [45, 24], [52, 24], [49, 32], [52, 32], [14, 6], [18, 3]] as [number, number][]).forEach(([x, y]) => tree(x, y));
([[1, 16], [3, 16], [5, 16], [7, 16], [46, 15], [48, 15], [50, 15], [11, 6], [16, 7], [30, 5]] as [number, number][]).forEach(([x, y], i) => f('plant_small', x, y, { variant: ['flower', 'fern', 'succulent'][i % 3] }));
f('floor_lamp', 9, 19); f('floor_lamp', 9, 23); f('floor_lamp', 44, 19); f('floor_lamp', 44, 23);
f('trash_bin', 7, 24); f('trash_bin', 52, 28); f('trash_bin', 30, 8);

// ---------------- geometry helpers ----------------
export const anchorOf = (fu: Furn): { x: number; y: number } => {
  const d = FURNITURE[fu.kind];
  if (d.mount === 'wall') return { x: (fu.x + d.footprint.w / 2) * TILE + (fu.dx ?? 0), y: fu.y * TILE };
  return { x: (fu.x + d.footprint.w / 2) * TILE + (fu.dx ?? 0), y: (fu.y + d.footprint.h) * TILE };
};

// ---------------- walkable grid ----------------
export const walk: boolean[][] = Array.from({ length: H }, () => Array(W).fill(false));
const open = (x0: number, y0: number, w: number, h: number) => { for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) walk[y][x] = true; };
ROOMS.forEach(r => open(r.x, r.y, r.w, r.h));
open(CORRIDOR.x, CORRIDOR.y, CORRIDOR.w, CORRIDOR.h);
// everything outside the building is open ground (the street is not)
open(0, 0, W, BUILD.y); open(0, BUILD.y, BUILD.x, BUILD.h); open(BUILD.x + BUILD.w, BUILD.y, W - (BUILD.x + BUILD.w), BUILD.h); open(0, BUILD.y + BUILD.h, W, 2);
DOORS.forEach(d => open(d.x, d.y, 1, d.h));
ROOMS.forEach(r => {
  if (r.southGap) open(r.southGap[0], r.y + r.h, r.southGap[1], 1);
  if (r.northGap) open(r.northGap[0], r.y - 2, r.northGap[1], 2);
});
{ const lab = ROOMS[6];   // the lab sits inside the open garden strip: wall it off, then reopen its floor and doorway
  for (let y = lab.y - 2; y <= lab.y + lab.h; y++) for (let x = lab.x - 1; x <= lab.x + lab.w; x++) walk[y][x] = false;
  open(lab.x, lab.y, lab.w, lab.h); open(lab.southGap![0], lab.y + lab.h, lab.southGap![1], 1); }
FURNITURE_LIST.forEach(fu => {
  const d = FURNITURE[fu.kind];
  if (d.mount !== 'floor' || !d.blocks) return;
  for (let j = 0; j < d.footprint.h; j++) for (let i = 0; i < d.footprint.w; i++) if (walk[fu.y + j]?.[fu.x + i] !== undefined) walk[fu.y + j][fu.x + i] = false;
});
for (let y = POND.y; y < POND.y + POND.h; y++) for (let x = POND.x; x < POND.x + POND.w; x++) walk[y][x] = false;
walk[BBQ.y][BBQ.x] = false;
export const seatTiles = new Set<string>();

// ---------------- spots ----------------
const center = (tx: number, ty: number) => ({ px: tx * TILE + TILE / 2, py: ty * TILE + TILE - 2 });
export const DESKS: Spot[] = deskSeats.map((d, i) => {
  const chair = FURNITURE_LIST[d.chair];
  return { id: 'desk' + i, kind: 'seat', tx: chair.x, ty: chair.y, px: (chair.x + 1) * TILE, py: (chair.y + 1) * TILE - 5, dir: 'up', pose: 'type', seated: true, label: 'desk', furnIndex: d.chair } as Spot;
});
DESKS.forEach(d => seatTiles.add(d.tx + ',' + d.ty));

export const BREAK_SPOTS: Spot[] = [];
const standSouth = (fi: number, pose: Pose, held: HeldItem | undefined, label: string, icon?: IconName) => {
  const fu = FURNITURE_LIST[fi]; const tx = fu.x, ty = fu.y + 1;
  if (!walk[ty]?.[tx]) return;
  BREAK_SPOTS.push({ id: label + fi, kind: 'stand', tx, ty, ...center(tx, ty), dir: 'up', pose, held, label, icon });
};
FURNITURE_LIST.forEach((fu, i) => {
  if (fu.kind === 'coffee_machine') standSouth(i, 'drink', 'coffee', 'Coffee break', 'coffee');
  if (fu.kind === 'water_cooler') standSouth(i, 'drink', 'water', 'Water cooler');
  if (fu.kind === 'vending_machine') standSouth(i, 'use', undefined, 'Snack time');
  if (fu.kind === 'arcade') standSouth(i, 'game', 'controller', 'Arcade', 'music');
});
const seatAt = (fi: number, tx: number, ty: number, dir: Dir, label: string, icon?: IconName, pose: Pose = 'sit', held?: HeldItem) => {
  BREAK_SPOTS.push({ id: label + fi + tx, kind: 'seat', tx, ty, px: tx * TILE + TILE / 2, py: ty * TILE + TILE - 3, dir, pose, held, seated: true, label, icon, furnIndex: fi });
  seatTiles.add(tx + ',' + ty);
};
[sofaA, sofaB].forEach(fi => { const fu = FURNITURE_LIST[fi]; for (let i = 0; i < 3; i++) seatAt(fi, fu.x + i, fu.y, 'down', 'On the sofa', 'chat'); });
bean.forEach(fi => { const fu = FURNITURE_LIST[fi]; seatAt(fi, fu.x, fu.y, 'down', 'Beanbag break', 'zzz'); });
hallChairs.forEach(fi => { const fu = FURNITURE_LIST[fi]; seatAt(fi, fu.x, fu.y, fu.variant as Dir, 'Lunch', 'coffee', 'sit', 'coffee'); });

// ---- extra activities: indoors (ping-pong, stretching, chatting) and outdoors ----
const standAt = (tx: number, ty: number, dir: Dir, pose: Pose, held: HeldItem | undefined, label: string, icon?: IconName, outdoor = false) => {
  if (!walk[ty]?.[tx]) return;
  BREAK_SPOTS.push({ id: label + tx + ',' + ty, kind: 'stand', tx, ty, ...center(tx, ty), dir, pose, held, label, icon, outdoor });
};
const stIn = (tx: number, ty: number, dir: Dir, pose: Pose, held: HeldItem | undefined, label: string, icon?: IconName) => standAt(tx + OX, ty + OY, dir, pose, held, label, icon);
stIn(17, 14, 'right', 'play', 'paddle', 'Ping-pong'); stIn(21, 14, 'left', 'play', 'paddle', 'Ping-pong');
stIn(20, 16, 'down', 'stretch', undefined, 'Stretching'); stIn(31, 15, 'down', 'talk', undefined, 'Chatting', 'chat');
// outdoors: east park
standAt(46, 12, 'right', 'play', 'paddle', 'Ping-pong outside', undefined, true); standAt(50, 12, 'left', 'play', 'paddle', 'Ping-pong outside', undefined, true);
standAt(52, 18, 'up', 'use', undefined, 'Grilling burgers', 'star', true);
standAt(46, 21, 'down', 'stretch', undefined, 'Stretching in the sun', 'sparkle', true);
standAt(48, 21, 'down', 'talk', undefined, 'Chatting outside', 'chat', true); standAt(49, 21, 'left', 'laugh', undefined, 'Chatting outside', undefined, true);
[[2, 1, 'up', 'run'], [4, 2, 'up', 'run'], [1, 3, 'up', 'cheer'], [3, 4, 'up', 'run'], [5, 4, 'left', 'laugh'], [0, 2, 'right', 'run']].forEach(([dx, dy, d, p]) =>
  standAt(COURT.x + (dx as number), COURT.y + (dy as number), d as Dir, p as Pose, undefined, 'Basketball', p === 'cheer' ? 'trophy' : undefined, true));
standAt(COURT.x - 1, COURT.y + 3, 'right', 'stretch', undefined, 'Warming up', undefined, true);
// west lawn: yoga, reading
[[5, 28], [7, 28], [5, 30], [7, 30]].forEach(([x, y], i) => standAt(x, y, 'down', i % 2 ? 'stretch' : 'stand', undefined, 'Yoga on the lawn', 'sparkle', true));
standAt(3, 18, 'down', 'read', 'book', 'Reading on the grass', undefined, true);
// north garden: pond
standAt(20, 4, 'right', 'stand', undefined, 'Watching the pond', 'heart', true); standAt(29, 4, 'left', 'stand', undefined, 'Feeding the ducks', 'heart', true);
standAt(25, 8, 'up', 'drink', 'coffee', 'Coffee by the pond', 'coffee', true);
const seatOut = (fi: number, tx: number, ty: number, dir: Dir, label: string, icon?: IconName, pose: Pose = 'sit', held?: HeldItem) => {
  seatAt(fi, tx, ty, dir, label, icon, pose, held); BREAK_SPOTS[BREAK_SPOTS.length - 1].outdoor = true;
};
[picnicE, picnicW, picnicN].forEach(set => set.forEach(fi => { const fu = FURNITURE_LIST[fi]; seatOut(fi, fu.x, fu.y, fu.variant as Dir, 'Picnic lunch', 'coffee', 'sit', 'coffee'); }));
const benchLabel = ['By the pond', 'By the pond', 'Reading in the park', 'Watching the game'];
benches.forEach((fi, k) => { const fu = FURNITURE_LIST[fi]; for (let i = 0; i < 2; i++) seatOut(fi, fu.x + i, fu.y, 'down', benchLabel[k], k === 2 ? undefined : 'chat', k === 2 ? 'read' : 'sit', k === 2 ? 'book' : undefined); });
{ const fu = FURNITURE_LIST[sofaN]; for (let i = 0; i < 3; i++) seatOut(sofaN, fu.x + i, fu.y, 'down', 'Lounging outside', 'chat'); }
beans.forEach(fi => { const fu = FURNITURE_LIST[fi]; seatOut(fi, fu.x, fu.y, 'down', 'Napping in the sun', 'zzz'); });
