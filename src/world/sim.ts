// Agent simulation: the 25 playbook agents sit at desks, pass work along the pipeline (walking documents to each other),
// bounce bugs back through the Debugger, take breaks and ask for approval.
// Two modes: 'sim' (built-in pipeline script) and 'live' (driven by real Claude Code activity, see live.ts).
import { TILE, type Appearance, type Dir, type HeldItem, type IconName, type Pose } from '../art/api';
import { appearanceFromSeed } from '../art';
import { BREAK_SPOTS, DESKS, H, W, seatTiles, walk, type Spot } from './layout';

export type Phase = 'idle' | 'work' | 'needs' | 'deliver' | 'handoff' | 'toBreak' | 'break' | 'toDesk';
export type Status = 'working' | 'needs' | 'break' | 'walking' | 'idle' | 'talking';

export interface Ticket {
  id: number;
  title: string;
  kind: 'project' | 'ui' | 'script';
  route?: number[];                 // explicit agent route (UI change requests)
  mode: 'normal' | 'bug' | 'retest' | 'escalate';
  bug?: { finder: number; attempts: number; resume: number };
  signed?: boolean;
}

export interface Agent {
  id: number;
  num: string;                      // '01'..'25'
  name: string;                     // short role label
  title: string;                    // full role title
  stage: number;                    // playbook phase 1-6
  tasks: string[];
  account: 'C' | 'D';
  look: 'f' | 'm';
  appearance: Appearance;
  seed: number;
  seat: Spot;
  x: number; y: number;             // feet position, world px
  path: { x: number; y: number }[];
  phase: Phase;
  until: number;                    // ms timestamp when the current phase ends
  spot: Spot | null;
  task: string;
  taskUntil: number;
  dir: Dir;
  pose: Pose;
  held: HeldItem;
  seated: boolean;
  icon: IconName | null;
  status: Status;
  line: string;                     // status text for the sidebar / bubble
  seatedAt: Spot | null;
  // pipeline state
  queue: Ticket[];
  current: Ticket | null;
  nextHop: number | null;
  outLabel: string;
  approvedOnce: boolean;
  replyAt: number;
  speak: string | null;             // speech bubble shown during conversations
  speakUntil: number;
  // live mode
  liveUntil: number;
  liveLine: string;
  afterDesk: Phase;
  chatWith: number | null;           // id of the colleague this agent is chatting with (idle small talk)
  nextTalk: number;                 // when the next line of small talk is due
}

// ------------------------------------------------------------------ roles (AGENT_PLAYBOOK.md, pipeline order 01..25)
interface RoleDef { role: string; title: string; stage: number; output: string; slug: string; tasks: string[] }
export const ROLES: RoleDef[] = [
  { role: 'CEO', title: 'CEO / Product Visionary', stage: 1, output: 'VISION.md', slug: 'ceo', tasks: ['Cutting scope', 'Writing VISION.md', 'Defining non-goals'] },
  { role: 'PM', title: 'Product Manager', stage: 1, output: 'SPEC.md', slug: 'product-manager', tasks: ['Writing user stories', 'Drafting SPEC.md', 'Writing Given/When/Then'] },
  { role: 'Analyst', title: 'Business / Data Analyst', stage: 1, output: 'SPEC.md + KPIs', slug: 'business-analyst', tasks: ['Mapping edge cases', 'Defining KPIs', 'Adding analytics events'] },
  { role: 'UX', title: 'Senior UX Researcher', stage: 2, output: 'WIREFRAMES.md', slug: 'ux-researcher', tasks: ['Sketching wireframes', 'Mapping navigation', 'Writing WIREFRAMES.md'] },
  { role: 'UI', title: 'Senior UI Designer', stage: 2, output: 'DESIGN.md', slug: 'ui-designer', tasks: ['Choosing the palette', 'Writing DESIGN.md', 'Defining spacing scale'] },
  { role: 'Prototyper', title: 'UI Prototyper', stage: 2, output: 'ui-sample/index.html', slug: 'ui-prototyper', tasks: ['Building ui-sample', 'Adding hover states', 'Using sample data'] },
  { role: 'A11y', title: 'Design System & A11y', stage: 2, output: 'DESIGN.md tokens', slug: 'design-system-a11y', tasks: ['Checking WCAG AA contrast', 'Defining UI states', 'Auditing tokens'] },
  { role: 'Writer', title: 'UX Writer', stage: 2, output: 'COPY.md', slug: 'ux-writer', tasks: ['Writing COPY.md', 'Polishing error messages', 'Writing empty states'] },
  { role: 'Architect', title: 'Chief Software Architect', stage: 3, output: 'ARCHITECTURE.md', slug: 'chief-architect', tasks: ['Writing ARCHITECTURE.md', 'Defining API contracts', 'Drawing the data flow'] },
  { role: 'DB', title: 'Database Engineer', stage: 3, output: 'DB schema', slug: 'database-engineer', tasks: ['Designing the schema', 'Writing migrations', 'Adding indexes'] },
  { role: 'Backend', title: 'Senior Backend Developer', stage: 4, output: 'API routes', slug: 'backend-developer', tasks: ['Implementing API routes', 'Adding validation', 'Wiring up auth'] },
  { role: 'AI/Int', title: 'AI / Integration Specialist', stage: 4, output: 'integrations', slug: 'integration-specialist', tasks: ['Building a webhook', 'Tuning an LLM prompt', 'Adding retry logic'] },
  { role: 'Frontend', title: 'Senior Frontend Developer', stage: 4, output: 'frontend code', slug: 'frontend-developer', tasks: ['Building components', 'Connecting the API', 'Handling loading states'] },
  { role: 'Perf', title: 'Performance Engineer', stage: 4, output: 'optimized build', slug: 'performance-engineer', tasks: ['Profiling the bundle', 'Optimizing queries', 'Fixing re-renders'] },
  { role: 'Mobile', title: 'Mobile Specialist', stage: 4, output: 'mobile-ready build', slug: 'mobile-specialist', tasks: ['Checking touch targets', 'Testing safe areas', 'Adding offline cache'] },
  { role: 'QA Auto', title: 'QA Automation Engineer', stage: 5, output: 'tests/ suite', slug: 'qa-automation', tasks: ['Writing e2e tests', 'Running the test suite', 'Covering acceptance criteria'] },
  { role: 'OQ', title: 'Exploratory QA ("OQ")', stage: 5, output: 'QA report', slug: 'exploratory-qa', tasks: ['Double-click stress test', 'Trying malformed input', 'Logging BUGS.md'] },
  { role: 'Debugger', title: 'Root-Cause Debugger', stage: 5, output: 'fix + regression test', slug: 'root-cause-debugger', tasks: ['Reproducing a bug', 'Tracing the root cause', 'Writing a Root-Cause Brief'] },
  { role: 'Reviewer', title: 'Adversarial Code Reviewer', stage: 5, output: 'REVIEW.md', slug: 'code-reviewer', tasks: ['Reviewing the diff', 'Writing REVIEW.md', 'Checking ARCHITECTURE.md'] },
  { role: 'Security', title: 'Security & Privacy Auditor', stage: 5, output: 'SECURITY.md', slug: 'security-auditor', tasks: ['Auditing OWASP Top 10', 'Checking for IDOR', 'Patching an XSS hole'] },
  { role: 'Simplifier', title: 'Code Simplifier', stage: 6, output: 'cleaned code', slug: 'code-simplifier', tasks: ['Deleting dead code', 'Removing unused imports', 'Merging duplicate logic'] },
  { role: 'Docs', title: 'Technical Writer', stage: 6, output: 'README.md + API.md', slug: 'technical-writer', tasks: ['Writing README.md', 'Documenting API.md', 'Writing the setup guide'] },
  { role: 'Release', title: 'Release & Migration Manager', stage: 6, output: 'RELEASE_PLAN.md', slug: 'release-manager', tasks: ['Planning migrations', 'Writing RELEASE_PLAN.md', 'Updating CHANGELOG.md'] },
  { role: 'DevOps', title: 'DevOps / Cloud Engineer', stage: 6, output: 'Dockerfile + CI/CD', slug: 'devops-engineer', tasks: ['Writing the Dockerfile', 'Configuring CI/CD', 'Writing .env.example'] },
  { role: 'SRE', title: 'Site Reliability Engineer', stage: 6, output: 'ship it', slug: 'sre', tasks: ['Adding health checks', 'Setting up logging', 'Configuring alerts'] },
  { role: 'Inspector', title: 'Game Inspector (Executor)', stage: 7, output: 'GAME_FINDINGS.md', slug: 'game-inspector', tasks: ['Listing connected clients', 'Spying on remotes', 'Reading game modules', 'Verifying remote arguments', 'Writing GAME_FINDINGS.md'] },
  { role: 'Scripter', title: 'Script Engineer (Luau)', stage: 7, output: '00_Script.lua', slug: 'script-engineer', tasks: ['Creating the dated backup', 'Editing the 00_ script', 'Reusing the existing loop', 'Adding a generation guard', 'Updating the changelog'] },
  { role: 'Tester', title: 'Script Tester & Publisher', stage: 7, output: 'test report', slug: 'script-tester-publisher', tasks: ['Running execute-file', 'Reading console output', 'Testing re-execution', 'Testing respawn', 'Checking the toggle'] },
];
export const STAGE_NAMES = ['', 'Discovery', 'Design', 'Architecture & Data', 'Engineering', 'Quality & Security', 'Release & Docs', 'Scripting Lab (Executor)'];
const I = { CEO: 0, UX: 3, UI: 4, PROTO: 5, ARCH: 8, BACKEND: 10, FRONT: 12, MOBILE: 14, QA: 15, OQ: 16, DEBUG: 17, REVIEW: 18, SEC: 19, SRE: 24, INSPECT: 25, SCRIPTER: 26, TESTER: 27 };

// ------------------------------------------------------------------ feed (the visible conversation log)
export interface FeedEvent { t: number; from: number; to: number; text: string; kind: 'new' | 'handoff' | 'bug' | 'fix' | 'ship' | 'escalate' | 'live' | 'ok' }
export const feed: FeedEvent[] = [];
export const say = (from: number, to: number, text: string, kind: FeedEvent['kind']) => { feed.unshift({ t: Date.now(), from, to, text, kind }); if (feed.length > 80) feed.pop(); };

export const world = { mode: 'live' as 'sim' | 'live', hold: new Set<number>() };   // hold: agents whose delegated task is still in progress; they stay at their desk

// ------------------------------------------------------------------ helpers
const rnd = (a: number, b: number) => a + Math.random() * (b - a);
const pick = <T,>(xs: T[]): T => xs[Math.floor(Math.random() * xs.length)];
const key = (x: number, y: number) => y * W + x;
const center = (tx: number, ty: number) => ({ x: tx * TILE + TILE / 2, y: ty * TILE + TILE - 2 });

// BFS over the tile grid. Seat tiles are walkable only when they are the goal or the start.
function findPath(sx: number, sy: number, gx: number, gy: number): { x: number; y: number }[] | null {
  if (sx === gx && sy === gy) return [];
  const prev = new Int32Array(W * H).fill(-2); const q: number[] = [key(sx, sy)]; prev[key(sx, sy)] = -1;
  for (let qi = 0; qi < q.length; qi++) {
    const c = q[qi], cx = c % W, cy = (c / W) | 0;
    if (cx === gx && cy === gy) {
      const out: { x: number; y: number }[] = []; let k = c;
      while (prev[k] !== -1) { out.push(center(k % W, (k / W) | 0)); k = prev[k]; }
      return out.reverse();
    }
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = cx + dx, ny = cy + dy;
      if (nx < 0 || ny < 0 || nx >= W || ny >= H || prev[key(nx, ny)] !== -2) continue;
      if (!(nx === gx && ny === gy) && (!walk[ny][nx] || seatTiles.has(nx + ',' + ny))) continue;
      prev[key(nx, ny)] = c; q.push(key(nx, ny));
    }
  }
  return null;
}

/** The tile next to a desk where a visitor stands to talk to the person sitting there. */
export const STAND: ({ tx: number; ty: number } | null)[] = DESKS.map(seat => {
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const x = seat.tx + dx, y = seat.ty + dy;
    if (walk[y]?.[x] && !seatTiles.has(x + ',' + y)) return { tx: x, ty: y };
  }
  return null;
});

let ticketSeq = 1, inflight = 0, nextSpawn = 0;
const IDEAS = ['Profile screen', 'Checkout flow', 'Dark mode', 'Search page', 'Onboarding', 'Billing portal', 'Notifications', 'Team dashboard', 'Settings page', 'Invite flow'];
const UI_CHANGES = ['Bigger buttons', 'New color theme', 'Move the navbar', 'Rounded cards', 'Compact table'];
function newTicket(title: string, kind: Ticket['kind']): Ticket {
  inflight++;
  return { id: ticketSeq++, title, kind, mode: 'normal', route: kind === 'ui' ? [I.UX, I.UI, I.PROTO, I.FRONT, I.MOBILE, I.QA, I.OQ] : kind === 'script' ? [I.INSPECT, I.SCRIPTER, I.TESTER] : undefined };
}

export function createAgents(): Agent[] {
  const now = performance.now();
  const agents = ROLES.map((r, i) => {
    const seat = DESKS[i]; const seed = 1000 + i * 97; const look: 'f' | 'm' = i % 2 ? 'f' : 'm';
    return {
      id: i, num: String(i + 1).padStart(2, '0'), name: r.role, title: r.title, stage: r.stage, tasks: r.tasks,
      account: r.stage <= 3 || r.stage === 7 ? 'C' : 'D', look, appearance: appearanceFromSeed(seed, { look }), seed,
      seat, x: seat.px, y: seat.py, path: [], phase: 'idle', until: now + rnd(2000, 9000), spot: null,
      task: r.tasks[0], taskUntil: 0, dir: 'up', pose: 'sit', held: 'none', seated: true, icon: null,
      status: 'idle', line: 'Waiting for input', seatedAt: seat,
      queue: [], current: null, nextHop: null, outLabel: '', approvedOnce: false, replyAt: 0, speak: null, speakUntil: 0,
      liveUntil: 0, liveLine: '', afterDesk: 'idle', chatWith: null, nextTalk: 0,
    } as Agent;
  });
  // start with projects already in flight at different stages so the office is busy from the first second
  [0, 2, 4, 8, 10, 12, 15, 18, 21].forEach((idx, n) => { agents[idx].queue.push(newTicket(IDEAS[n], 'project')); });
  return agents;
}

/** Called by the UI buttons. */
export function requestIdea(agents: Agent[]) { const t = newTicket(pick(IDEAS), 'project'); agents[I.CEO].queue.push(t); say(-1, I.CEO, `New idea: "${t.title}"`, 'new'); }
const SCRIPT_JOBS = ['Auto Farm', 'Auto Sell', 'Auto Hatch', 'Auto Quest', 'Auto Collect', 'Auto Claim Rewards', 'Walk Speed Toggle'];
export function requestScript(agents: Agent[]) { const t = newTicket(pick(SCRIPT_JOBS), 'script'); agents[I.INSPECT].queue.push(t); say(-1, I.INSPECT, `New script task: ${t.title}`, 'new'); }
export function requestUiChange(agents: Agent[]) { const t = newTicket(pick(UI_CHANGES), 'ui'); agents[I.UX].queue.push(t); say(-1, I.UX, `CHANGE_REQUEST.md: ${t.title}`, 'new'); }
export function approve(a: Agent, now: number) { if (a.phase === 'needs') a.until = now; }

// ------------------------------------------------------------------ trips
let roster: Agent[] = [];
const CHAT = ['Did you see the latest spec?', 'How is your task going?', 'Coffee later?', 'That last bug was nasty', 'Nice weather today', 'Ping-pong after this?', 'The pipeline looks healthy', 'I needed a break from the screen', 'Any news from QA?', 'Lunch at the picnic table?', 'Great work on that handoff', 'Did you try the new arcade game?'];
function restorePose(a: Agent) { if (a.spot && a.phase === 'break') { a.pose = a.spot.pose; a.dir = a.spot.dir; a.held = a.spot.held ?? 'none'; } }
function endChat(a: Agent) {
  if (a.chatWith === null) return;
  const b = roster[a.chatWith]; a.chatWith = null;
  if (b && b.chatWith === a.id) { b.chatWith = null; restorePose(b); }
}
function tripTo(a: Agent, tx: number, ty: number, phase: Phase, spot: Spot | null): boolean {
  endChat(a);
  const p = findPath(Math.floor(a.x / TILE), Math.floor(a.y / TILE), tx, ty);
  if (!p) return false;
  a.path = p; a.phase = phase; a.spot = spot; a.seatedAt = null; a.seated = false; a.pose = 'walk'; a.icon = null; a.held = phase === 'deliver' ? 'papers' : 'none';
  return true;
}
function settle(a: Agent, s: Spot) {
  a.x = s.px; a.y = s.py; a.dir = s.dir; a.pose = s.pose; a.held = s.held ?? 'none'; a.seated = !!s.seated; a.icon = s.icon ?? null;
  a.seatedAt = s.seated ? s : null; a.path = [];
}
const occupied = new Set<string>();
const goDesk = (a: Agent, after: Phase) => {
  if (a.spot && a.spot !== a.seat) occupied.delete(a.spot.id);
  a.afterDesk = after;
  if (!tripTo(a, a.seat.tx, a.seat.ty, 'toDesk', a.seat)) { settle(a, a.seat); a.phase = after; }
};

function startChat(a: Agent): boolean {
  const cands = roster.filter(b => b !== a && b.phase === 'break' && b.chatWith === null && b.path.length === 0 && b.spot && !b.spot.id.startsWith('chat'));
  if (!cands.length) return false;
  const b = pick(cands);
  const bx = Math.floor(b.x / TILE), by = Math.floor(b.y / TILE);
  const taken = new Set(roster.filter(o => o !== a).map(o => Math.floor(o.x / TILE) + ',' + Math.floor(o.y / TILE)));
  const sides = [[-1, 0], [1, 0], [0, 1], [0, -1]].map(([dx, dy]) => ({ tx: bx + dx, ty: by + dy, dx, dy })).filter(c => walk[c.ty]?.[c.tx] && !seatTiles.has(c.tx + ',' + c.ty) && !taken.has(c.tx + ',' + c.ty));
  if (!sides.length) return false;
  const c = pick(sides);
  const spot: Spot = { id: 'chat' + a.id, kind: 'stand', tx: c.tx, ty: c.ty, px: c.tx * TILE + TILE / 2, py: c.ty * TILE + TILE - 2, dir: c.dx > 0 ? 'left' : c.dx < 0 ? 'right' : c.dy > 0 ? 'up' : 'down', pose: 'talk', label: 'Chatting with ' + b.name, outdoor: b.spot!.outdoor };
  const old = a.spot && a.spot !== a.seat ? a.spot : null;
  if (!tripTo(a, c.tx, c.ty, 'toBreak', spot)) return false;
  if (old) occupied.delete(old.id);
  occupied.add(spot.id); a.chatWith = b.id; a.line = 'Waiting for input · ' + spot.label;
  return true;
}

function startBreak(a: Agent, now: number): boolean {
  if (Math.random() < 0.3 && startChat(a)) return true;
  const old = a.spot && a.spot !== a.seat ? a.spot : null;
  let free = BREAK_SPOTS.filter(s => !occupied.has(s.id) && s !== old);
  const wantOut = Math.random() < 0.55;
  const pref = free.filter(s => !!s.outdoor === wantOut);
  if (pref.length) free = pref;
  const spot = free.length ? pick(free) : null;
  if (!spot || !tripTo(a, spot.tx, spot.ty, 'toBreak', spot)) { a.until = now + rnd(4000, 9000); return false; }
  if (old) occupied.delete(old.id);
  occupied.add(spot.id); a.line = 'Waiting for input · ' + spot.label; return true;
}

// ------------------------------------------------------------------ pipeline
function routeNext(a: Agent, t: Ticket): number | null {
  const i = a.id;
  if (t.route) { const k = t.route.indexOf(i); return k >= 0 && k + 1 < t.route.length ? t.route[k + 1] : null; }
  if (t.mode === 'bug') { a.outLabel = 'fix + regression test'; t.mode = 'retest'; say(i, I.QA, `Fix ready for "${t.title}", please re-test`, 'fix'); return I.QA; }
  if (t.mode === 'retest') {
    if (Math.random() < 0.72) { t.mode = 'normal'; const to = t.bug!.resume; say(i, to, `Re-test passed, ticket RESOLVED ("${t.title}")`, 'ok'); a.outLabel = 'tests green'; t.bug = undefined; return to; }
    t.bug!.attempts++;
    if (t.bug!.attempts >= 3) { t.mode = 'escalate'; say(i, I.ARCH, `3 strikes on "${t.title}": restored last passing state, escalating`, 'escalate'); a.outLabel = 'Root-Cause Brief'; return I.ARCH; }
    t.mode = 'bug'; say(i, I.DEBUG, `Re-test failed (attempt ${t.bug!.attempts}/3) on "${t.title}"`, 'bug'); a.outLabel = 'failing test log'; return I.DEBUG;
  }
  if (t.mode === 'escalate') { t.mode = 'normal'; t.bug = undefined; a.outLabel = 'revised ARCHITECTURE.md'; return I.BACKEND; }
  if ([I.QA, I.OQ, I.REVIEW, I.SEC].includes(i) && Math.random() < 0.22) {
    const resume = i === I.QA ? I.OQ : i === I.OQ ? I.REVIEW : i === I.REVIEW ? I.SEC : 20;
    t.bug = { finder: i, attempts: 0, resume }; t.mode = 'bug'; a.outLabel = 'BUGS.md';
    say(i, I.DEBUG, `Found a bug in "${t.title}", logged in BUGS.md`, 'bug'); return I.DEBUG;
  }
  if (i === I.OQ) return I.REVIEW;           // the Debugger is only visited when a bug is logged
  if (i === I.SRE) return null;
  a.outLabel = ROLES[i].output; return i + 1;
}

function deliverNow(a: Agent, agents: Agent[], now: number) {
  const to = a.nextHop!, t = a.current!;
  agents[to].queue.push(t); a.current = null; a.nextHop = null; a.speak = null;
  say(a.id, to, `${a.outLabel}  ·  ${t.title}`, 'handoff');
  goDesk(a, 'idle'); a.until = now + rnd(3000, 9000);
}

function finishWork(a: Agent, agents: Agent[], now: number) {
  const t = a.current!;
  const signoff = t.kind === 'ui' && a.id === I.PROTO && !t.signed;
  if (signoff || (!a.approvedOnce && Math.random() < 0.1)) {
    a.approvedOnce = true; if (signoff) t.signed = true;
    a.phase = 'needs'; a.until = now + (signoff ? 20000 : rnd(6000, 10000)); a.line = signoff ? 'Needs your sign-off' : 'Needs your approval';
    say(a.id, -1, signoff ? `UI sample for "${t.title}" is ready: needs your sign-off (click me)` : `Needs your approval on "${t.title}"`, 'new');
    return;
  }
  a.outLabel = ROLES[a.id].output;
  const next = routeNext(a, t);
  if (next === null) { say(a.id, -1, `Shipped "${t.title}"`, 'ship'); inflight--; a.current = null; a.phase = 'idle'; a.until = now + rnd(3000, 8000); return; }
  a.nextHop = next;
  const st = STAND[next];
  if (st && tripTo(a, st.tx, st.ty, 'deliver', null)) return;
  deliverNow(a, agents, now);                // no path: hand over remotely
}

function arrive(a: Agent, agents: Agent[], now: number) {
  if (a.phase === 'toBreak' && a.spot) { const chatId = a.spot.id.startsWith('chat') ? a.chatWith : null; settle(a, a.spot); a.phase = 'break'; if (chatId !== null) { const b = agents[chatId]; if (b.phase === 'break' && b.chatWith === null) { b.chatWith = a.id; a.nextTalk = now + 600; b.nextTalk = now + 2400; } else a.chatWith = null; } a.until = now + (a.spot.outdoor ? rnd(12000, 26000) : rnd(8000, 16000)); }
  else if (a.phase === 'toDesk') { settle(a, a.seat); a.spot = null; a.phase = a.afterDesk; if (a.phase === 'idle') a.until = now + rnd(3000, 9000); }
  else if (a.phase === 'deliver') {
    const to = agents[a.nextHop!], s = STAND[a.nextHop!]!;
    const c = center(s.tx, s.ty); a.x = c.x; a.y = c.y; a.path = [];
    const dx = to.seat.tx - s.tx, dy = to.seat.ty - s.ty;
    a.dir = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'down' : 'up'); a.pose = 'talk'; a.held = 'papers';
    a.phase = 'handoff'; a.until = now + 3000; a.replyAt = now + 1500;
    a.speak = `${a.outLabel} is ready`; a.speakUntil = now + 1500;
  }
}

// ------------------------------------------------------------------ live mode
export function setMode(agents: Agent[], mode: 'sim' | 'live') {
  world.mode = mode; inflight = 0;
  for (const a of agents) { a.queue = []; a.current = null; a.nextHop = null; a.speak = null; a.liveUntil = 0; if (a.phase !== 'toDesk') goDesk(a, 'idle'); }
}
/** Live mode: an agent needs the user (e.g. a denied action). Stays with a raised hand until clicked or 60 s pass. */
export function flagNeeds(a: Agent, text: string, now: number) {
  if (a.phase !== 'idle' && a.phase !== 'work') return;
  a.phase = 'needs'; a.until = now + 60000; a.line = text; a.current = null;
}
export function applyLive(a: Agent, line: string, now: number) { a.liveUntil = now + 25000; a.liveLine = line; }

// ------------------------------------------------------------------ main step
export function stepAgents(agents: Agent[], dtMs: number, now: number) {
  const dt = Math.min(dtMs, 100) / 1000;
  roster = agents;
  if (world.mode === 'sim' && now >= nextSpawn) {
    nextSpawn = now + rnd(14000, 22000);
    if (inflight < 9) { if (Math.random() < 0.25) requestScript(agents); else requestIdea(agents); }
  }
  for (const a of agents) {
    if (a.speak && now > a.speakUntil) a.speak = null;
    // ---- movement ----
    if (a.path.length) {
      const t = a.path[0]; const dx = t.x - a.x, dy = t.y - a.y; const d = Math.hypot(dx, dy); const sp = 42 * dt;
      a.pose = 'walk';
      if (Math.abs(dx) > Math.abs(dy)) a.dir = dx > 0 ? 'right' : 'left'; else if (d > 0.01) a.dir = dy > 0 ? 'down' : 'up';
      if (d <= sp) { a.x = t.x; a.y = t.y; a.path.shift(); } else { a.x += (dx / d) * sp; a.y += (dy / d) * sp; }
      a.status = 'walking';
      if (!a.path.length) arrive(a, agents, now);
      continue;
    }
    // ---- live-mode wake-up ----
    if (world.mode === 'live' && (now < a.liveUntil || world.hold.has(a.id)) && (a.phase === 'idle' || a.phase === 'break')) {
      if (a.phase === 'idle' && a.seatedAt === a.seat) a.phase = 'work'; else if (a.phase === 'break') goDesk(a, 'work');
    }
    switch (a.phase) {
      case 'idle':
        a.status = 'idle'; a.line = 'Waiting for input';
        if (world.mode === 'sim' && a.queue.length) {
          a.pose = 'sit'; a.dir = 'up'; a.held = 'none'; a.icon = null;
          a.current = a.queue.shift()!; a.approvedOnce = false; a.phase = 'work'; a.until = now + rnd(8000, 15000); a.taskUntil = 0;
        } else if (a.seatedAt === a.seat && now >= a.until) {
          // not working: get up from the desk. (If every spot is busy or unreachable, just stand next to it.)
          if (!startBreak(a, now)) { a.pose = 'stand'; a.held = 'none'; a.icon = null; }
        } else if (a.seatedAt === a.seat) { a.pose = 'stand'; a.held = 'none'; a.icon = null; }
        break;
      case 'work':
        a.pose = 'type'; a.dir = 'up'; a.held = 'none'; a.icon = null; a.status = 'working';
        if (world.mode === 'live') {
          a.line = a.liveLine || 'Working on the task'; if (now >= a.liveUntil && !world.hold.has(a.id)) { a.phase = 'idle'; a.until = now + rnd(4000, 9000); }
          break;
        }
        if (now >= a.taskUntil) { a.task = pick(a.tasks); a.taskUntil = now + rnd(3500, 6500); }
        a.line = a.current ? `${a.task} · ${a.current.title}` : a.task;
        if (now >= a.until && a.current) finishWork(a, agents, now);
        break;
      case 'needs':
        a.pose = 'raise_hand'; a.icon = 'alert'; a.status = 'needs';
        if (now >= a.until) { a.icon = null; a.phase = a.current ? 'work' : 'idle'; a.until = now; }
        break;
      case 'handoff': {
        a.status = 'talking'; a.line = `Handing over ${a.outLabel}`;
        if (a.replyAt && now >= a.replyAt) {
          const r = agents[a.nextHop!]; r.speak = pick(['Got it ✓', 'Thanks, on it!', 'Received', 'Looks good, starting now']); r.speakUntil = now + 1400; a.replyAt = 0;
        }
        if (now >= a.until) deliverNow(a, agents, now);
        break;
      }
      case 'break':
        a.status = 'break'; a.line = 'Waiting for input · ' + (a.spot?.label ?? 'Break');
        if (a.chatWith !== null) {                                   // small talk: face each other and trade lines
          const o = agents[a.chatWith];
          if (o.phase !== 'break' || o.chatWith !== a.id) { endChat(a); }
          else {
            const dx = o.x - a.x, dy = o.y - a.y; a.pose = 'talk'; a.dir = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'down' : 'up');
            if (now >= a.nextTalk && !a.speak) { a.speak = pick(CHAT); a.speakUntil = now + 2300; a.nextTalk = now + rnd(4200, 6000); }
          }
        } else if (a.spot?.id.startsWith('chat')) a.until = Math.min(a.until, now);   // the other person left: move on
        if (world.mode === 'sim' && a.queue.length) { goDesk(a, 'idle'); break; }       // work arrived: back to the desk
        if (now >= a.until && !startBreak(a, now)) a.until = now + rnd(4000, 8000);        // otherwise move on to another activity
        break;
      default: break;
    }
  }
}

export const statusColor: Record<Status, string> = { working: '#3ddc84', needs: '#ffb020', break: '#8b93a7', walking: '#7fa6ff', idle: '#5d6680', talking: '#c58bff' };
