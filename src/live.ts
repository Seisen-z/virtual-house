// Live source: real Claude Code activity, read by the Rust side from ~/.claude/projects/**/*.jsonl and emitted as events.
// Each event is mapped to one of the 25 agents:
//   1. If it is a Task/Agent call with a `subagent_type` that matches an agent slug (see .claude/agents/*.md), that agent is used.
//   2. Otherwise the agent is chosen from the file being touched / command being run (clearly labelled "mapped by file type").
import { ROLES } from './world/sim';

export interface RawActivity {
  session: string; project: string; sidechain: boolean; tool: string; subagent: string | null; detail: string; path: string | null; ts: number; source: 'transcript' | 'stdout';
}
export interface LiveEvent { agent: number; tool: string; detail: string; mapped: boolean; project: string; path?: string | null; source: 'transcript' | 'stdout' }

/** Side-chat (Ask) sessions and run ids: kept out of the office animation and the main session log. */
export const askSessions = new Set<string>();
export const askRunIds = new Set<number>();

const IDX = Object.fromEntries(ROLES.map((r, i) => [r.slug, i])) as Record<string, number>;
const idx = (role: string) => ROLES.findIndex(r => r.role === role);

export function mapActivity(ev: RawActivity): LiveEvent {
  const base = { tool: ev.tool, detail: ev.detail, project: ev.project, path: ev.path, source: ev.source };
  if (ev.subagent) {
    const slug = ev.subagent.toLowerCase().replace(/^\d+[-_.\s]*/, '').replace(/[_\s]+/g, '-');
    if (slug in IDX) return { ...base, agent: IDX[slug], mapped: false };
  }
  const p = (ev.path ?? '').toLowerCase().replace(/\\/g, '/');
  const file = p.split('/').pop() ?? '';
  const cmd = ev.detail.toLowerCase();
  if (ev.sidechain && !ev.subagent) return { ...base, agent: -1, mapped: true };   // unknown subagent: do not guess an area
  let role = '';
  if (/vision/.test(file)) role = 'CEO';
  else if (/^spec/.test(file)) role = 'PM';
  else if (/wireframe/.test(file)) role = 'UX';
  else if (/^design/.test(file)) role = 'UI';
  else if (/^copy/.test(file)) role = 'Writer';
  else if (/architecture/.test(file)) role = 'Architect';
  else if (/^bugs/.test(file)) role = 'OQ';
  else if (/^review/.test(file)) role = 'Reviewer';
  else if (/^security/.test(file)) role = 'Security';
  else if (/release_plan|changelog/.test(file)) role = 'Release';
  else if (/readme|api\.md|\.md$/.test(file)) role = 'Docs';
  else if (/dockerfile|\.ya?ml$|\.github\//.test(p) || /docker|deploy/.test(cmd)) role = 'DevOps';
  else if (/\.(test|spec)\.|\/tests?\//.test(p) || /\b(npm|pnpm|yarn)\s+(run\s+)?test|vitest|jest|pytest|cargo test/.test(cmd)) role = 'QA Auto';
  else if (/\.(sql|prisma)$|migration/.test(p)) role = 'DB';
  else if (/\.(tsx|jsx|css|scss|html|vue|svelte)$/.test(p)) role = 'Frontend';
  else if (/mobile|android|ios/.test(p)) role = 'Mobile';
  else if (/\bgit\b/.test(cmd)) role = 'Release';
  else if (ev.tool === 'Read' || ev.tool === 'Grep' || ev.tool === 'Glob') role = 'Reviewer';
  return { ...base, agent: role ? idx(role) : -1, mapped: true };   // -1 = unknown, never defaulted to Backend
}

/** Starts the Rust watcher when running inside Tauri. In a plain browser it only reports that Live needs the desktop app. */
export async function startLive(onEvent: (e: LiveEvent) => void, setInfo: (s: string) => void) {
  if (!('__TAURI_INTERNALS__' in window)) { setInfo('Live mode needs the desktop app (npm run tauri dev). The browser has no access to your Claude Code files.'); return; }
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    const { listen } = await import('@tauri-apps/api/event');
    let n = 0;
    const seen = new Set<string>();   // the same tool call arrives from stdout and from the transcript watcher
    await listen<RawActivity>('claude-activity', e => { if (askSessions.has(e.payload.session)) return; const k = `${e.payload.session}|${e.payload.tool}|${e.payload.detail}|${e.payload.ts}`; if (seen.has(k)) return; seen.add(k); if (seen.size > 5000) seen.clear(); n++; setInfo(`Watching ~/.claude/projects · ${n} event${n === 1 ? '' : 's'} · last: ${e.payload.tool} in ${e.payload.project}`); onEvent(mapActivity(e.payload)); });
    const dir = await invoke<string>('start_watch');
    setInfo(`Watching ${dir} for Claude Code activity…`);
  } catch (err) { setInfo('Could not start the watcher: ' + String(err)); }
}
