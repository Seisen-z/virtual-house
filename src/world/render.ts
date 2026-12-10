// Canvas renderer: cached static layer (floors, walls) + per-frame depth-sorted furniture, agents and labels.
import {
  FURNITURE, TILE, characterSprite, drawBoard, drawClock, drawFloor, drawRug, drawScreen, drawSouthWall, drawWallFace, drawWallTop,
  drawWindowView, furnitureSprites, iconSprite, poseFrameCount, poseFrameDuration, roomTheme, type ScreenMode, type Sprite,
} from '../art';
import { BBQ, BUILD, COURT, CORRIDOR, DOORS, OX, OY, PATHS, POND, YOGA, FURNITURE_LIST, H, ROOMS, RUGS, W, anchorOf } from './layout';
import { statusColor, type Agent } from './sim';

const PX_W = W * TILE, PX_H = H * TILE;

// Hand-drawn outdoor pieces that the art engine has no sprite for: pond, basketball court + hoop, BBQ grill, flower speckles.
function drawYard(g: CanvasRenderingContext2D) {
  const T = TILE;
  let sd = 12345; const rnd = () => (sd = (sd * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  // flowers and tufts across all the grounds
  for (let i = 0; i < 900; i++) {
    const x = rnd() * W * T, y = rnd() * 33 * T, tx = x / T, ty = y / T;
    if (tx > 30.5 && tx < 43 && ty < 9.5) continue;      // inside the Scripting Lab
    if (tx > BUILD.x - 0.2 && tx < BUILD.x + BUILD.w + 0.2 && ty > BUILD.y - 3) continue;
    if (ty > 19.6 && ty < 23.4 && (tx < PATHS[0].w || tx > PATHS[1].x)) continue;
    g.fillStyle = ['#f6e05e', '#ffffff', '#f48fb1', '#b39ddb', '#ff8a65'][(rnd() * 5) | 0]; g.fillRect(Math.floor(x), Math.floor(y), 1, 1);
    if (rnd() < 0.3) { g.fillStyle = '#4c8f3a'; g.fillRect(Math.floor(x), Math.floor(y) + 1, 1, 1); }
  }
  // yoga mats on the west lawn
  const yx = YOGA.x * T, yy = YOGA.y * T;
  g.fillStyle = '#6a5fa8'; g.fillRect(yx - 2, yy - 2, YOGA.w * T + 4, YOGA.h * T + 4); g.fillStyle = '#8576c8'; g.fillRect(yx, yy, YOGA.w * T, YOGA.h * T);
  for (const [mx, my, c] of [[5, 28, '#f48fb1'], [7, 28, '#4dd0e1'], [5, 30, '#ffd54f'], [7, 30, '#81c784']] as [number, number, string][]) { g.fillStyle = c; g.fillRect(mx * T + 3, my * T - 2, 10, 20); }
  // big pond in the north garden
  const px = POND.x * T, py = POND.y * T, pw = POND.w * T, ph = POND.h * T;
  g.fillStyle = '#9a9a92'; g.beginPath(); g.ellipse(px + pw / 2, py + ph / 2, pw / 2 + 2, ph / 2 + 2, 0, 0, Math.PI * 2); g.fill();
  g.fillStyle = '#3a7fb8'; g.beginPath(); g.ellipse(px + pw / 2, py + ph / 2, pw / 2 - 1, ph / 2 - 1, 0, 0, Math.PI * 2); g.fill();
  g.fillStyle = '#5aa2d6'; g.beginPath(); g.ellipse(px + pw / 2 - 6, py + ph / 2 - 5, pw / 2 - 16, ph / 2 - 12, 0, 0, Math.PI * 2); g.fill();
  g.fillStyle = '#4caf50'; for (const [dx, dy] of [[16, 20], [44, 30], [70, 18], [92, 44], [30, 52], [60, 56], [100, 26]]) { g.beginPath(); g.ellipse(px + dx, py + dy, 4, 2.5, 0, 0, Math.PI * 2); g.fill(); }
  g.fillStyle = '#f48fb1'; for (const [dx, dy] of [[45, 29], [93, 43], [17, 19]]) g.fillRect(px + dx, py + dy, 2, 2);
  g.fillStyle = '#ffffffcc'; for (const [dx, dy] of [[24, 34], [54, 22], [80, 36], [66, 48]]) g.fillRect(px + dx, py + dy, 4, 1);
  g.fillStyle = '#fff'; g.fillRect(px + 52, py + 40, 5, 3); g.fillStyle = '#ffb300'; g.fillRect(px + 57, py + 41, 2, 1);      // a duck
  // basketball court
  const cx = COURT.x * T, cy = COURT.y * T, cw = COURT.w * T, ch = COURT.h * T;
  g.fillStyle = '#b8643a'; g.fillRect(cx, cy, cw, ch); g.fillStyle = '#c4703f';
  for (let x = cx; x < cx + cw; x += 8) g.fillRect(x, cy, 4, ch);
  g.fillStyle = '#9b4f9b'; g.fillRect(cx + cw / 2 - 16, cy, 32, 44);
  g.strokeStyle = '#ffffffcc'; g.lineWidth = 1; g.strokeRect(cx + 0.5, cy + 0.5, cw - 1, ch - 1);
  g.strokeRect(cx + cw / 2 - 16 + 0.5, cy + 0.5, 31, 43);
  g.beginPath(); g.arc(cx + cw / 2, cy + 44, 12, 0, Math.PI); g.stroke();
  g.beginPath(); g.arc(cx + cw / 2, cy + 8, cw / 2 - 6, 0.15 * Math.PI, 0.85 * Math.PI); g.stroke();
  g.beginPath(); g.arc(cx + cw / 2, cy + ch, 14, Math.PI, 0); g.stroke();
  const hx = cx + cw / 2;
  g.fillStyle = '#555'; g.fillRect(hx - 1, cy - 22, 2, 22); g.fillStyle = '#eaeaea'; g.fillRect(hx - 9, cy - 30, 18, 11);
  g.strokeStyle = '#d33'; g.strokeRect(hx - 3.5, cy - 26.5, 7, 5); g.fillStyle = '#ff7a00'; g.fillRect(hx - 5, cy - 18, 10, 2);
  g.fillStyle = '#ffffffaa'; g.fillRect(hx - 4, cy - 16, 8, 1); g.fillRect(hx - 3, cy - 15, 6, 1);
  g.fillStyle = '#e8741f'; g.beginPath(); g.arc(cx + 12, cy + ch - 10, 3, 0, Math.PI * 2); g.fill(); g.fillStyle = '#6b2f0a'; g.fillRect(cx + 9, cy + ch - 10, 6, 1);
  // BBQ grill
  const bx = BBQ.x * T, by = BBQ.y * T;
  g.fillStyle = '#2b2b2b'; g.fillRect(bx + 2, by + 4, 12, 7); g.fillStyle = '#444'; g.fillRect(bx + 2, by + 4, 12, 2);
  g.fillStyle = '#e25822'; g.fillRect(bx + 4, by + 6, 8, 1); g.fillStyle = '#222'; g.fillRect(bx + 3, by + 11, 1, 4); g.fillRect(bx + 12, by + 11, 1, 4);
  g.fillStyle = '#ffffff55'; g.fillRect(bx + 6, by + 1, 2, 2); g.fillRect(bx + 8, by - 1, 2, 2);
}

function buildStatic(): HTMLCanvasElement {
  const cv = document.createElement('canvas'); cv.width = PX_W; cv.height = PX_H;
  const g = cv.getContext('2d')!; g.imageSmoothingEnabled = false;
  drawFloor(g, 'grass', 0, 0, PX_W, PX_H, { seed: 3 });
  drawFloor(g, 'sidewalk', 0, (26 + OY) * TILE, PX_W, 2 * TILE, { seed: 4 });
  drawFloor(g, 'street', 0, (28 + OY) * TILE, PX_W, 3 * TILE, { seed: 5 });
  g.fillStyle = '#e8d27a'; for (let x = 1; x < PX_W; x += 40) g.fillRect(x, (29 + OY) * TILE + 7, 22, 2);
  PATHS.forEach((p, i) => drawFloor(g, 'sidewalk', p.x * TILE, p.y * TILE, p.w * TILE, p.h * TILE, { seed: 6 + i }));
  drawFloor(g, 'concrete', CORRIDOR.x * TILE, CORRIDOR.y * TILE, CORRIDOR.w * TILE, CORRIDOR.h * TILE, { seed: 9 });
  for (const r of ROOMS) {
    const th = roomTheme(r.seed);
    drawFloor(g, r.floor, r.x * TILE, r.y * TILE, r.w * TILE, r.h * TILE, { seed: r.seed, tint: th.carpet, tint2: th.carpet2 });
    if (r.southGap) drawFloor(g, 'concrete', r.southGap[0] * TILE, (r.y + r.h) * TILE, r.southGap[1] * TILE, TILE, { seed: 2 });
    if (r.northGap) drawFloor(g, 'concrete', r.northGap[0] * TILE, (r.y - 2) * TILE, r.northGap[1] * TILE, 2 * TILE, { seed: 2 });
  }
  drawYard(g);
  RUGS.forEach((r, i) => drawRug(g, r.x * TILE, r.y * TILE, r.w * TILE, r.h * TILE, r.color, 50 + i));
  for (const r of ROOMS) {
    const th = roomTheme(r.seed);
    const gapN = r.northGap ? [{ x: r.northGap[0] * TILE, w: r.northGap[1] * TILE }] : undefined;
    drawWallFace(g, r.x * TILE, (r.y - 2) * TILE, r.w * TILE, th.wall, { doorways: gapN });
    if (r.southGap) drawSouthWall(g, r.x * TILE, (r.y + r.h) * TILE, r.w * TILE, th.wall, { doorways: [{ x: r.southGap[0] * TILE, w: r.southGap[1] * TILE }] });
    else if (r.y > 12) drawSouthWall(g, r.x * TILE, (r.y + r.h) * TILE, r.w * TILE, th.wall);
  }
  const ext = { ...roomTheme(11).wall, exterior: true };
  const cap = (x: number, y0: number, y1: number) => drawWallTop(g, x * TILE, y0 * TILE, TILE, (y1 - y0) * TILE, ext);
  const [dw, de] = DOORS; cap(BUILD.x, BUILD.y, dw.y); cap(BUILD.x, dw.y + dw.h, BUILD.y + BUILD.h + 1); cap(de.x, BUILD.y, de.y); cap(de.x, de.y + de.h, BUILD.y + BUILD.h + 1);
  cap(31, 0, 9); cap(42, 0, 9);   // Scripting Lab side walls
  cap(13 + OX, 3 + OY, 12 + OY); cap(24 + OX, 3 + OY, 12 + OY); cap(13 + OX, 17 + OY, 26 + OY); cap(24 + OX, 17 + OY, 26 + OY);
  return cv;
}

interface Drawable { y: number; draw: () => void }

export class Renderer {
  private ctx: CanvasRenderingContext2D;
  private bg = buildStatic();
  scale = 3; camX = 0; camY = 0; // camera: world px at the top-left of the view
  private dpr = devicePixelRatio || 1;
  private cssW = 0; private cssH = 0;
  private dragging = false; private lastX = 0; private lastY = 0; private moved = 0;
  onSelect: (id: number | null) => void = () => {};
  selected: number | null = null;
  private agents: Agent[] = [];
  private seatOwner = new Map<number, Agent>(); // desk furniture index -> agent

  constructor(private cv: HTMLCanvasElement) {
    this.ctx = cv.getContext('2d')!;
    cv.addEventListener('pointerdown', e => { this.dragging = true; this.moved = 0; this.lastX = e.clientX; this.lastY = e.clientY; cv.setPointerCapture(e.pointerId); });
    cv.addEventListener('pointermove', e => {
      if (!this.dragging) return;
      const dx = e.clientX - this.lastX, dy = e.clientY - this.lastY; this.moved += Math.abs(dx) + Math.abs(dy);
      this.camX -= dx / this.scale; this.camY -= dy / this.scale; this.lastX = e.clientX; this.lastY = e.clientY;
    });
    cv.addEventListener('pointerup', e => {
      this.dragging = false;
      if (this.moved < 5) { const r = cv.getBoundingClientRect(); this.onSelect(this.pick(e.clientX - r.left, e.clientY - r.top)); }
    });
    cv.addEventListener('wheel', e => {
      e.preventDefault();
      const r = cv.getBoundingClientRect(); const mx = e.clientX - r.left, my = e.clientY - r.top;
      const wx = this.camX + mx / this.scale, wy = this.camY + my / this.scale;
      this.scale = Math.max(1, Math.min(8, this.scale + (e.deltaY < 0 ? 1 : -1)));
      this.camX = wx - mx / this.scale; this.camY = wy - my / this.scale;
    }, { passive: false });
    this.resize();
  }

  resize() {
    this.dpr = devicePixelRatio || 1;
    this.cssW = this.cv.clientWidth; this.cssH = this.cv.clientHeight;
    this.cv.width = Math.round(this.cssW * this.dpr); this.cv.height = Math.round(this.cssH * this.dpr);
  }

  fit() {
    const s = Math.min((this.cssW - 16) / PX_W, (this.cssH - 16) / PX_H);
    this.scale = Math.max(1, Math.min(6, s));
    this.camX = (PX_W - this.cssW / this.scale) / 2; this.camY = (PX_H - this.cssH / this.scale) / 2;
  }

  /** Zoom to `scale` centred on a world point (tiles). */
  zoomTo(scale: number, tx: number, ty: number) {
    this.scale = scale; this.camX = tx * TILE - this.cssW / scale / 2; this.camY = ty * TILE - this.cssH / scale / 2;
  }

  focus(a: Agent) { this.camX = a.x - this.cssW / this.scale / 2; this.camY = a.y - this.cssH / this.scale / 2; }

  private pick(sx: number, sy: number): number | null {
    const wx = this.camX + sx / this.scale, wy = this.camY + sy / this.scale;
    let best: Agent | null = null, bd = 12;
    for (const a of this.agents) { const d = Math.hypot(a.x - wx, a.y - 10 - wy); if (d < bd) { bd = d; best = a; } }
    return best ? best.id : null;
  }

  private screenFor(a: Agent | undefined): ScreenMode {
    if (!a) return 'standby';
    if (a.phase === 'work' && a.seated) return /test/i.test(a.task) ? 'terminal' : /read|search|doc/i.test(a.task) ? 'docs' : 'code';
    if (a.phase === 'needs') return 'alert';
    return 'idle';
  }

  frame(agents: Agent[], now: number) {
    this.agents = agents;
    const { ctx, scale, dpr } = this;
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.fillStyle = '#1a1a18'; ctx.fillRect(0, 0, this.cv.width, this.cv.height);
    ctx.setTransform(scale * dpr, 0, 0, scale * dpr, -Math.round(this.camX * scale * dpr), -Math.round(this.camY * scale * dpr));
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(this.bg, 0, 0);

    this.seatOwner.clear();
    agents.forEach(a => { if (a.seat.furnIndex !== undefined) this.seatOwner.set(a.seat.furnIndex - 1, a); }); // desk is pushed right before its chair
    const hour = new Date().getHours() + new Date().getMinutes() / 60;
    const date = new Date();
    const list: Drawable[] = [];

    // wall-mounted pieces first (they sit on the wall faces)
    FURNITURE_LIST.forEach((fu, i) => {
      const def = FURNITURE[fu.kind]; if (def.mount !== 'wall') return;
      const sp = furnitureSprites(fu.kind, fu.variant, fu.state, { seed: fu.seed ?? i }).base; const an = anchorOf(fu);
      const ox = Math.round(an.x - sp.ax), oy = Math.round(an.y - sp.ay);
      ctx.drawImage(sp.canvas, ox, oy);
      const R = (n: 'glass' | 'face' | 'board' | 'tv') => { const r = sp.rects?.[n]; return r ? { x: ox + r.x, y: oy + r.y, w: r.w, h: r.h } : null; };
      if (fu.kind === 'window') { const r = R('glass'); if (r) drawWindowView(ctx, r, hour, now, i); }
      else if (fu.kind === 'clock') { const r = R('face'); if (r) drawClock(ctx, r, date); }
      else if (fu.kind === 'whiteboard') { const r = R('board'); if (r) drawBoard(ctx, r, [{ status: 'completed' }, { status: 'in_progress' }, { status: 'in_progress' }, { status: 'pending' }, { status: 'pending' }], now); }
      else if (fu.kind === 'tv') { const r = R('tv'); if (r) drawScreen(ctx, r, 'show', now, 3); }
    });

    // floor furniture
    FURNITURE_LIST.forEach((fu, i) => {
      const def = FURNITURE[fu.kind]; if (def.mount !== 'floor') return;
      const spr = furnitureSprites(fu.kind, fu.variant, fu.state, { seed: fu.seed ?? i }); const an = anchorOf(fu);
      const ox = Math.round(an.x - spr.base.ax), oy = Math.round(an.y - spr.base.ay);
      list.push({ y: an.y, draw: () => {
        ctx.drawImage(spr.base.canvas, ox, oy);
        const sc = spr.base.rects?.screen;
        if (sc && (fu.kind === 'desk')) drawScreen(ctx, { x: ox + sc.x, y: oy + sc.y, w: sc.w, h: sc.h }, this.screenFor(this.seatOwner.get(i)), now, i);
        if (fu.kind === 'arcade' && sc) drawScreen(ctx, { x: ox + sc.x, y: oy + sc.y, w: sc.w, h: sc.h }, 'game', now, i);
      } });
      if (spr.front) { const fr = spr.front; list.push({ y: an.y + 1, draw: () => ctx.drawImage(fr.canvas, Math.round(an.x - fr.ax), Math.round(an.y - fr.ay)) }); }
    });

    // agents
    for (const a of agents) {
      const frames = poseFrameCount(a.pose), dur = poseFrameDuration(a.pose);
      const frame = Math.floor(now / dur) % frames;
      const spr: Sprite = characterSprite({ appearance: a.appearance, dir: a.dir, pose: a.pose, frame, held: a.held, seated: a.seated });
      const furn = a.seatedAt?.furnIndex !== undefined ? FURNITURE_LIST[a.seatedAt.furnIndex] : null;
      const depth = a.seated && furn ? anchorOf(furn).y + 0.5 : a.y;
      list.push({ y: depth, draw: () => {
        ctx.fillStyle = 'rgba(20,10,40,0.25)'; ctx.fillRect(Math.round(a.x - 5), Math.round(a.y - 1), 10, 2);
        ctx.drawImage(spr.canvas, Math.round(a.x - spr.ax), Math.round(a.y - spr.ay));
        if (a.icon) { const ic = iconSprite(a.icon); const bob = Math.sin(now / 250) * 1; ctx.drawImage(ic.canvas, Math.round(a.x - ic.ax), Math.round(a.y - spr.ay - ic.canvas.height - 1 + bob)); }
      } });
    }
    list.sort((p, q) => p.y - q.y).forEach(d => d.draw());

    // ---- labels in screen space ----
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.textBaseline = 'middle';
    for (const a of agents) {
      const sx = (a.x - this.camX) * scale, sy = (a.y - this.camY) * scale;
      const top = sy - (a.seated ? 30 : 32) * scale;
      const nameFont = `600 ${Math.max(10, scale * 4)}px "Segoe UI", sans-serif`;
      ctx.font = nameFont;
      const label = a.num + ' ' + a.name; const nw = ctx.measureText(label).width + 22, nh = Math.max(15, scale * 5.5);
      this.pill(sx - nw / 2, top - nh, nw, nh, a.id === this.selected ? '#2c3c66' : '#10131ee0', a.id === this.selected ? '#7fa6ff' : '#2a3050');
      ctx.fillStyle = a.account === 'C' ? '#ff8a3d' : '#3d8bff'; ctx.beginPath(); ctx.arc(sx - nw / 2 + 9, top - nh / 2, 4, 0, 7); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.textAlign = 'left'; ctx.fillText(label, sx - nw / 2 + 17, top - nh / 2 + 0.5);
      if (a.speak) {
        ctx.font = `600 ${Math.max(10, scale * 3.8)}px "Segoe UI", sans-serif`;
        const tw = ctx.measureText(a.speak).width + 18, th = nh + 2;
        this.pill(sx - tw / 2, top - nh - th - 4, tw, th, '#ffffff', '#c58bff');
        ctx.fillStyle = '#1b1530'; ctx.textAlign = 'center'; ctx.fillText(a.speak, sx, top - nh - th / 2 - 3);
      } else if (a.line && a.status !== 'walking' && (scale >= 3.2 || a.id === this.selected || a.status === 'needs')) {
        ctx.font = `${Math.max(10, scale * 3.6)}px "Segoe UI", sans-serif`;
        const tw = ctx.measureText(a.line).width + 16, th = nh;
        const col = a.status === 'needs' ? '#ffb020' : '#10131ee0';
        this.pill(sx - tw / 2, top - nh - th - 3, tw, th, col, a.status === 'needs' ? '#ffcf70' : '#2a3050');
        ctx.fillStyle = a.status === 'needs' ? '#2b1a00' : '#cfe3ff'; ctx.textAlign = 'center'; ctx.fillText(a.line, sx, top - nh - th / 2 - 3 + 0.5);
      }
    }
    ctx.textAlign = 'start';
  }

  private pill(x: number, y: number, w: number, h: number, fill: string, stroke: string) {
    const c = this.ctx; c.beginPath(); c.roundRect(x, y, w, h, h / 2); c.fillStyle = fill; c.fill(); c.strokeStyle = stroke; c.lineWidth = 1; c.stroke();
  }
}

export { statusColor };
