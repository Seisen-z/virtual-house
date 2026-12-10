import { useEffect, useRef, useState } from 'react';
import { avatarCanvas } from './art';
import { Renderer } from './world/render';
import { ROLES, STAGE_NAMES, applyLive, approve, createAgents, feed, flagNeeds, statusColor, stepAgents, world, say, type Agent } from './world/sim';
import { askRunIds, mapActivity, startLive, type LiveEvent } from './live';
import { UpdateWatcher, UpdateBar } from './Updates';
import { Progress, DocView, type Step, type Block } from './Progress';
import { ShotsDock, ShotLightbox, ReviewModal, UI_FILE, type Review, type Shot } from './UiReview';
import { forgetAsk } from './useAsk';
import SessionPanel, { type LogLine, type Limits } from './SessionPanel';
import { mcpPlan, parseMcpList, type McpServer } from './mcp';
import { loadHistory, saveHistory, newId, fmtTok, type HistoryItem } from './history';
import { agentsJson, allProviders, buildRun, loadDocs, loadSettings, saveSettings } from './session';
import './styles.css';

function Avatar({ seed, look }: { seed: number; look: 'f' | 'm' }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const src = avatarCanvas(seed, { look, scale: 2 }); const c = ref.current!;
    c.width = src.width; c.height = src.height; c.getContext('2d')!.drawImage(src, 0, 0);
  }, [seed, look]);
  return <canvas ref={ref} className="avatar" />;
}

export default function App() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const agentsRef = useRef<Agent[]>(createAgents());
  const rendererRef = useRef<Renderer | null>(null);
  const offsetRef = useRef(0);
  const [, setTick] = useState(0);
  const [selected, setSelected] = useState<number | null>(null);
  const [liveInfo, setLiveInfo] = useState('');
  const inTauri = '__TAURI_INTERNALS__' in window;
  const [showSession, setShowSession] = useState(() => new URLSearchParams(location.search).get('session') === '1');
  const [settings, setSettings] = useState(loadSettings);
  const settingsRef = useRef(settings); settingsRef.current = settings;
  const [runId, setRunId] = useState<number | null>(null);
  const [log, setLog] = useState<LogLine[]>([]);
  const runFolder = useRef('');
  const [history, setHistory] = useState<HistoryItem[]>(loadHistory);
  const [currentId, setCurrentId] = useState<string | null>(null);
  const curRef = useRef<string | null>(null); curRef.current = currentId;
  const runSid = useRef<string | null>(null);
  // lines from the running session go to its own conversation, even while you are looking at another one
  const addRunLog = (kind: LogLine['kind'], text: string, id = 0, who?: string, path?: string) => {
    const r = runSid.current;
    if (!r || r === curRef.current) return addLog(kind, text, id, who, path);
    setHistory(h => saveHistory(h.map(x => x.id === r ? { ...x, log: [...x.log.slice(-199), { id, kind, text, who, path }], updated: Date.now() } : x)));
  };
  const confirmRun = () => { const id = runSid.current ?? curRef.current; if (id) setHistory(h => saveHistory(h.map(x => x.id === id ? { ...x, confirmed: true } : x))); };
  // keep the saved copy of the open session in step with its conversation
  useEffect(() => {
    if (!currentId || log.length === 0) return;
    setHistory(h => saveHistory(h.map(x => x.id === currentId ? { ...x, log: log.slice(-200), updated: Date.now() } : x)));
  }, [log, currentId]);
  const addLog = (kind: LogLine['kind'], text: string, id = 0, who?: string, path?: string) => setLog(l => [...l.slice(-199), { id, kind, text, who, path }]);
  const [limits, setLimits] = useState<Limits | null>(() => { try { return JSON.parse(localStorage.getItem('vo.limits') || 'null'); } catch { return null; } });
  const limitsRef = useRef(limits); limitsRef.current = limits;
  const lastTask = useRef(''); const retried = useRef(false); const retryNext = useRef(false);
  const [mcpServers, setMcpServers] = useState<McpServer[]>(() => { try { return JSON.parse(localStorage.getItem('vo.mcpservers') || '[]'); } catch { return []; } });
  const refreshMcp = async () => {
    if (!inTauri) return; const { invoke } = await import('@tauri-apps/api/core');
    try { const l = parseMcpList(await invoke<string>('list_mcp', { command: (settings.commands.claude || 'claude').trim() })); setMcpServers(l); localStorage.setItem('vo.mcpservers', JSON.stringify(l)); } catch { /* keep the last list */ }
  };
  const [, setReviews] = useState<Review[]>([]);
  const [steps, setSteps] = useState<Step[]>([]);
  // an agent whose task is still in progress stays at its desk until its step is done or the session ends
  useEffect(() => { world.hold = new Set(runId === null ? [] : steps.filter(x => x.state === 'work').map(x => x.idx)); }, [steps, runId]);
  const [blocks, setBlocks] = useState<Block[]>([]);
  const [docOpen, setDocOpen] = useState<{ name: string; text: string | null; err: string } | null>(null);
  const [prefill, setPrefill] = useState('');
  const docSeen = useRef(new Set<string>());
  const handoffRef = useRef(false);
  const start5 = useRef<number | null>(null);
  const openDoc = async (path: string, name: string) => {
    setDocOpen({ name, text: null, err: '' });
    try { const { invoke } = await import('@tauri-apps/api/core'); setDocOpen({ name, text: await invoke<string>('read_text_file', { path, root: settingsRef.current.folder }), err: '' }); }
    catch (e) { setDocOpen({ name, text: null, err: String(e) }); }
  };
  const [reviewing, setReviewing] = useState<Review | null>(null);
  const [shots, setShots] = useState<Shot[]>([]);
  const [shotBusy, setShotBusy] = useState('');
  const [shotOpen, setShotOpen] = useState<Shot | null>(null);
  const shotTimer = useRef(0);
  const pendingUi = useRef<{ who: string; files: string[] }>({ who: '', files: [] });
  const captureRef = useRef<(who: string, files: string[]) => void>(() => {});
  // finds (or starts) the project's running app and takes a screenshot of it
  const captureUi = async (who: string, files: string[]) => {
    if (!inTauri) return;
    const folder = settingsRef.current.folder; if (!folder) return;
    const { invoke } = await import('@tauri-apps/api/core');
    const failed = (m: string) => { setShotBusy(m); setTimeout(() => setShotBusy(b => (b === m ? '' : b)), 7000); };
    try {
      setShotBusy('Looking for the running app…');
      const key = 'vo.preview.' + folder;
      const ports = await invoke<number[]>('preview_probe');
      let page = localStorage.getItem(key) || '';
      const portOf = (u: string) => Number(/:(\d+)/.exec(u)?.[1] ?? 0);
      if (!(page && ports.includes(portOf(page)))) page = ports.length ? 'http://localhost:' + ports[0] : '';
      if (!page) {
        setShotBusy('Starting the project’s dev server…');
        const { listen } = await import('@tauri-apps/api/event');
        page = await new Promise<string>((resolve, reject) => {
          let un = () => {}; const t = setTimeout(() => { un(); reject('the dev server did not report an address in time'); }, 45000);
          void listen<{ url: string }>('preview-url', e => { clearTimeout(t); un(); resolve(e.payload.url); }).then(u => { un = u; invoke('preview_start', { cwd: folder }).catch(err => { clearTimeout(t); u(); reject(String(err)); }); });
        });
      }
      setShotBusy('Taking a screenshot…');
      const img = await invoke<string>('capture_ui', { url: page, width: 1280, height: 800 });
      localStorage.setItem(key, page);
      setShots(l => [...l.slice(-5), { id: Date.now(), img, who, files, at: Date.now(), page }]);
      setShotBusy('');
    } catch (e) { failed('Screenshot failed: ' + String(e).slice(0, 90)); }
  };
  captureRef.current = captureUi;
  const [working, setWorking] = useState('');
  const [queued, setQueued] = useState('');
  const queuedRef = useRef('');
  const startRef = useRef<(t: string, retry?: boolean) => void>(() => {});

  useEffect(() => {
    const cv = canvasRef.current!; const r = new Renderer(cv); rendererRef.current = r;
    r.onSelect = id => { r.selected = id; setSelected(id); if (id !== null) approve(agentsRef.current[id], performance.now() + offsetRef.current); };
    const q = new URLSearchParams(location.search);
    const fit = () => { r.resize(); if (q.get('zoom')) r.zoomTo(+q.get('zoom')!, +(q.get('x') ?? 19), +(q.get('y') ?? 14)); else r.fit(); };
    fit(); window.addEventListener('resize', fit);
    // ?ff=<seconds> fast-forwards the simulation on load (debug aid)
    let offset = 0; const ff = +(q.get('ff') ?? 0);
    for (let i = 0; i < ff * 20; i++) { offset += 50; stepAgents(agentsRef.current, 50, performance.now() + offset); }
    let last = performance.now(), raf = 0;
    const loop = (raw: number) => { const now = raw + offset; offsetRef.current = offset; stepAgents(agentsRef.current, raw - last, now); last = raw; r.frame(agentsRef.current, now); raf = requestAnimationFrame(loop); };
    raf = requestAnimationFrame(loop);
    const ui = setInterval(() => setTick(t => t + 1), 400);
    startLive((ev: LiveEvent) => {
      if (world.mode !== 'live') return;
      // while a session started here is running, its own stream already reports every call: ignore the duplicate from the transcript file
      if (ev.source === 'transcript' && runFolder.current && ev.project === runFolder.current) return;
      const idx = ev.agent;
      if (idx < 0) return;   // unknown agent: show nothing rather than guess a role
      const a = agentsRef.current[idx];
      applyLive(a, ev.detail, performance.now() + offsetRef.current);
      say(idx, -1, `${ev.tool}: ${ev.detail}${ev.mapped ? '  (mapped by file type)' : ''}`, 'live');
      if (ev.source === 'stdout') {
        const r = ROLES[idx]; const who = r ? `${String(idx + 1).padStart(2, '0')} ${r.role}` : 'Agent';
        addRunLog('tool', `${ev.tool} ${String(ev.detail).replace(/\s+/g, ' ').slice(0, 90)}${ev.mapped ? ' (by file type)' : ''}`, 0, who);
        setWorking(`${who} · ${ev.tool}…`);
        const txt = `${ev.tool} ${String(ev.detail).replace(/\s+/g, ' ').slice(0, 70)}`;
        setSteps(l => { let found = false; const nl = l.map(x => x.idx === idx ? (found = true, { ...x, state: 'work' as const, action: txt, log: [...x.log.slice(-4), txt] }) : x.state === 'work' ? { ...x, state: 'done' as const } : x); return found ? nl : [...nl, { idx, who, state: 'work' as const, action: txt, log: [txt] }]; });
        const base = (ev.path ?? '').replace(/\\/g, '/').split('/').pop() ?? '';
        if (/^(Write|Edit|MultiEdit)$/.test(ev.tool) && ev.path && /^(BUGS|SPEC|VISION|DESIGN|ARCHITECTURE|WIREFRAMES|COPY|REVIEW|SECURITY|RELEASE_PLAN|CHANGELOG|GAME_FINDINGS|HANDOFF)\.md$/i.test(base) && !docSeen.current.has(ev.path)) {
          docSeen.current.add(ev.path); addRunLog('doc', base, 0, who, ev.path);
        }
        // UI files of the project were changed: offer them for review at the side of the screen
        if (/^(Write|Edit|MultiEdit)$/.test(ev.tool) && ev.path && UI_FILE.test(ev.path) && !/node_modules|[\\/]dist[\\/]|[\\/]target[\\/]/.test(ev.path)) {
          const file = ev.path.replace(/\\/g, '/').split('/').slice(-2).join('/'), folder = settingsRef.current.folder;
          setReviews(r => { const old = r.find(x => x.key === folder); return [...r.filter(x => x.key !== folder), { key: folder, folder, files: [...new Set([...(old?.files ?? []), file])], who, at: Date.now(), seen: false }]; });
          pendingUi.current = { who, files: [...new Set([...pendingUi.current.files, file])] };
          clearTimeout(shotTimer.current);
          shotTimer.current = window.setTimeout(() => { const p = pendingUi.current; pendingUi.current = { who: '', files: [] }; captureRef.current(p.who, p.files); }, 7000);
        }
      }
    }, setLiveInfo);
    // events from sessions started in this app
    const unlisten: (() => void)[] = []; let dead = false;
    if (inTauri) void (async () => {
      const { listen } = await import('@tauri-apps/api/event');
      const reg = (u: () => void) => { if (dead) u(); else unlisten.push(u); };
      reg(await listen<{ id: number; stream: string; text: string; parent?: string | null }>('session-line', e => {
        if (askRunIds.has(e.payload.id)) return;
        const k = e.payload.stream === 'err' ? 'err' : e.payload.stream === 'agent' ? 'agent' : 'out';
        // the CLI creates the session as soon as it starts (or already has it): later turns must --resume, even if this run was stopped or failed
        if (e.payload.stream === 'agent') confirmRun();
        if (e.payload.stream === 'agent') { const m = /^Agents?:\s*([\w\s,.-]+)/im.exec(e.payload.text); if (m) setSteps(l => { const add: Step[] = []; for (const slug of m[1].split(/[,\s]+/)) { const i = ROLES.findIndex(r => r.slug === slug.trim().toLowerCase()); if (i >= 0 && !l.some(x => x.idx === i) && !add.some(x => x.idx === i)) add.push({ idx: i, who: `${String(i + 1).padStart(2, '0')} ${ROLES[i].role}`, state: 'wait', action: '', log: [] }); } return add.length ? [...l, ...add] : l; }); }
        if (/already in use/i.test(e.payload.text)) { confirmRun(); if (!retried.current && lastTask.current) { retried.current = true; retryNext.current = true; queuedRef.current = lastTask.current; } }
        addRunLog(k, (e.payload.parent ? '↳ ' : '') + e.payload.text, e.payload.id);
      }));
      reg(await listen<{ id: number; w?: { five_hour?: { utilization: number; resetsAt: number }; seven_day?: { utilization: number; resetsAt: number } } }>('session-limits', e => {
        const w = e.payload.w; if (!w) return;
        const n: Limits = { five: w.five_hour ? { util: w.five_hour.utilization, resetsAt: w.five_hour.resetsAt } : undefined, week: w.seven_day ? { util: w.seven_day.utilization, resetsAt: w.seven_day.resetsAt } : undefined };
        limitsRef.current = n; setLimits(n); localStorage.setItem('vo.limits', JSON.stringify(n));
      }));
      reg(await listen<{ id: number; used: number }>('session-ctx', e => {
        if (askRunIds.has(e.payload.id)) return;
        const r = runSid.current; if (!r) return;
        setHistory(h => h.map(x => x.id === r ? { ...x, ctx: { used: e.payload.used, window: x.ctx?.window ?? 200000 } } : x));
      }));
      reg(await listen<{ id: number; isError: boolean; text: string; denials?: { tool_name: string; tool_input?: { file_path?: string; command?: string } }[]; cost?: number; turns?: number; usage?: Record<string, number>; window?: number }>('session-result', e => {
        if (askRunIds.has(e.payload.id)) return;
        const r = e.payload; const now = performance.now() + offsetRef.current; if (!r.isError) confirmRun();
        const rs = runSid.current; if (rs && r.window) setHistory(h => h.map(x => x.id === rs ? { ...x, ctx: { used: x.ctx?.used ?? 0, window: r.window! } } : x));
        const used5 = start5.current !== null && limitsRef.current?.five ? Math.round((limitsRef.current.five.util - start5.current) * 100) : null;
        addRunLog('result', `${r.isError ? 'Finished with an error' : 'Finished'}${r.turns ? ` · ${r.turns} turns` : ''}${r.usage ? ` · ${fmtTok(Object.entries(r.usage).filter(([k]) => /tokens$/.test(k)).reduce((a, [, v]) => a + (+v || 0), 0))} tokens` : ''}${used5 !== null && used5 > 0 ? ` · ~${used5}% of your 5-hour limit` : ''}${r.cost && !limitsRef.current ? ` · $${r.cost.toFixed(2)}` : ''}${r.isError && r.text ? `: ${String(r.text).slice(0, 300)}` : ''}`, r.id);
        for (const d of r.denials ?? []) {
          const detail = d.tool_input?.file_path ?? d.tool_input?.command ?? d.tool_name;
          const m = mapActivity({ session: '', project: '', sidechain: false, tool: d.tool_name, subagent: null, detail: String(detail), path: d.tool_input?.file_path ?? null, ts: 0, source: 'stdout' }); if (m.agent < 0) m.agent = 0;   // blocked-tool notice needs a seat: use the first agent
          flagNeeds(agentsRef.current[m.agent], `Blocked: ${d.tool_name} ${String(detail).slice(0, 40)}`, now);
          { const tn = d.tool_name; const cmd = String(d.tool_input?.command ?? ''); setBlocks(l => [...l, { id: Date.now() + l.length, idx: m.agent, who: `${String(m.agent + 1).padStart(2, '0')} ${ROLES[m.agent].role}`, tool: tn, detail: String(detail).slice(-50), pattern: tn === 'Bash' && cmd ? `Bash(${cmd.trim().split(/\s+/)[0]}:*)` : tn }]); }
          say(m.agent, -1, `Needs your approval: ${d.tool_name} ${String(detail).slice(0, 60)} was blocked by the permission mode. Re-run with a more permissive mode to allow it.`, 'new');
        }
      }));
      reg(await listen<{ id: number; code: number | null }>('session-exit', e => { if (askRunIds.has(e.payload.id)) return; addRunLog('info', `Session ended (exit code ${e.payload.code ?? '?'})`, e.payload.id); runSid.current = null; runFolder.current = ''; setRunId(null); setWorking(''); setSteps(l => l.filter(x => x.state !== 'wait').map(x => x.state === 'work' ? { ...x, state: 'done' as const } : x));
        if (handoffRef.current) { handoffRef.current = false; setLog([]); setCurrentId(null); setPrefill('Continue from HANDOFF.md in this folder. Read it first, then carry on with the next steps listed there.'); } const q = queuedRef.current; if (q) { queuedRef.current = ''; setQueued(''); const rt = retryNext.current; retryNext.current = false; setTimeout(() => startRef.current(q, rt), 150); } }));
    })();
    return () => { dead = true; cancelAnimationFrame(raf); clearInterval(ui); window.removeEventListener('resize', fit); unlisten.forEach(u => u()); };
  }, []);

  const startSession = async (task: string, isRetry = false) => {
    if (!isRetry) { retried.current = false; lastTask.current = task; setSteps([]); setBlocks([]); docSeen.current = new Set(); start5.current = limitsRef.current?.five?.util ?? null; }
    if (runId !== null && currentId !== runSid.current) { addLog('info', 'Another session is still running. Open it, or stop it first.'); return; }
    if (runId !== null) { queuedRef.current = queuedRef.current ? queuedRef.current + '\n' + task : task; setQueued(queuedRef.current); return; }
    const p = allProviders(settings).find(x => x.id === settings.provider)!;
    const { invoke } = await import('@tauri-apps/api/core');
    try {
      let agentsFile: string | null = null;
      const docs = await loadDocs(inTauri);
      const plan = mcpPlan(settings.mcp, mcpServers);
      const mcpFile = p.supportsAgents && plan.configJson ? await invoke<string>('write_mcp_file', { content: plan.configJson }) : null;
      if (p.supportsAgents && settings.pipeline) agentsFile = await invoke<string>('write_agents_file', { content: agentsJson(docs, plan) });
      const cur = history.find(x => x.id === currentId);
      const canResume = p.id === 'claude' && cur && cur.provider === 'claude' && cur.folder === settings.folder;
      const sid = canResume ? cur!.id : newId();
      const run = buildRun(settings, p, task, agentsFile, p.id === 'claude' ? { id: sid, resume: !!(canResume && cur!.confirmed) } : undefined, docs, { ...plan, file: mcpFile });
      if (!canResume) {
        const item: HistoryItem = { id: sid, title: task.slice(0, 70), folder: settings.folder, provider: p.id, model: settings.models[p.id] ?? '', perm: settings.perms[p.id] ?? '', created: Date.now(), updated: Date.now(), confirmed: false, log: [] };
        setHistory(h => saveHistory([item, ...h])); setCurrentId(sid); curRef.current = sid;
      }
      runFolder.current = settings.folder.replace(/[\\/]+$/, '').split(/[\\/]/).pop() ?? '';
      if (!canResume) setLog([]);
      if (!isRetry) addLog('user', task); addLog('info', isRetry ? 'Reconnecting to this session…' : canResume ? 'Continuing this session' : `Starting ${p.name} in ${settings.folder}`);
      const id = await invoke<number>('run_session', { opts: { command: run.command, args: run.args, cwd: run.cwd, stdin: run.stdin, stream: run.stream } });
      setRunId(id); runSid.current = sid;
      say(-1, 0, `Session started: ${task.slice(0, 80)}`, 'new');
    } catch (e) { addLog('err', String(e)); runFolder.current = ''; }
  };
  const openSession = (id: string) => {
    const h = history.find(x => x.id === id); if (!h) return;
    const n = { ...settings, folder: h.folder, provider: h.provider, models: { ...settings.models, [h.provider]: h.model }, perms: h.perm ? { ...settings.perms, [h.provider]: h.perm } : settings.perms };
    setSettings(n); saveSettings(n); setLog(h.log); setCurrentId(h.id);
  };
  const newSession = () => { setLog([]); setCurrentId(null); };
  const deleteSession = (id: string) => { forgetAsk(id); setHistory(h => saveHistory(h.filter(x => x.id !== id))); if (id === currentId) { setLog([]); setCurrentId(null); } };
  startRef.current = startSession;
  const stopSession = async () => {
    if (runId === null) return; const id = runId; queuedRef.current = ''; setQueued('');
    addLog('info', 'Stopping…', id);
    const { invoke } = await import('@tauri-apps/api/core');
    try { await invoke('stop_session', { id }); } catch (e) { addLog('err', String(e)); }
    setTimeout(() => { runFolder.current = ''; setRunId(cur => (cur === id ? null : cur)); setWorking(''); }, 3000);
  };

  const allowBlock = (b: Block) => {
    const n = { ...settings, allow: [...new Set([...(settings.allow ?? []), b.pattern])] };
    setSettings(n); saveSettings(n); setBlocks(l => l.filter(x => x.id !== b.id));
    void startSession(`Permission was granted for ${b.pattern}. Retry the blocked action (${b.tool} ${b.detail}) and continue.`);
  };
  const handoff = () => { handoffRef.current = true; void startSession('Write a handoff summary to HANDOFF.md in this folder: the goal, what is done, files changed, open bugs, and the next steps. Keep it under 40 lines. Do nothing else.'); };
  const agents = agentsRef.current;
  const count = (s: Agent['status']) => agents.filter(a => a.status === s).length;
  useEffect(() => { const w = localStorage.getItem('vo.sw'); if (w) document.documentElement.style.setProperty('--sw', w + 'px'); }, []);
  useEffect(() => { const t = setTimeout(() => window.dispatchEvent(new Event('resize')), 60); return () => clearTimeout(t); }, [showSession]);
  const select = (a: Agent) => { approve(a, performance.now());  rendererRef.current?.focus(a); rendererRef.current && (rendererRef.current.selected = a.id); setSelected(a.id); };

  return (
    <div className="app">
      <aside className="side">
        <header>
          <h1>Virtual House</h1>
          <span className="badge live">Live</span>
        </header>
        <div className="tools">
          <button className="primary" onClick={() => setShowSession(v => !v)}>{runId !== null ? '● Session running' : 'Session…'}</button>
        </div>
        <div className="liveinfo">{liveInfo || 'Waiting for Claude Code activity…'}</div>
        <div className="stats">
          <div><b>{agents.length}</b><span>agents</span></div>
          <div className="g"><b>{count('working')}</b><span>working</span></div>
          <div className="o"><b>{count('needs')}</b><span>need you</span></div>
        </div>
        <div className="list">
          {agents.map((a, i) => (
            <div key={a.id} style={{ display: 'contents' }}>
            {(i === 0 || agents[i - 1].stage !== a.stage) && <div className="stage">Phase {a.stage} · {STAGE_NAMES[a.stage]}</div>}
            <button className={'card' + (selected === a.id ? ' sel' : '')} onClick={() => select(a)}>
              <Avatar seed={a.seed} look={a.look} />
              <div className="meta">
                <div className="row"><b>{a.num} {a.name}</b><i className={'acct ' + a.account}>{a.account}</i><span className="dot" style={{ background: statusColor[a.status] }} /></div>
                <div className="task" title={a.title}>{a.status === 'walking' ? 'Walking…' : a.line || 'Idle'}</div>
              </div>
            </button>
            </div>
          ))}
        </div>
        <UpdateBar />
        <footer>Drag to pan · scroll to zoom · click a person</footer>
      </aside>
      <div className={'stage-wrap' + (inTauri ? ' has-shots' : '')}>
        <canvas ref={canvasRef} className="world" />
        <Progress steps={steps} blocks={blocks} running={runId !== null} onFocus={i => { const a = agentsRef.current[i]; if (a) select(a); }} onAllow={allowBlock} onDismiss={b => setBlocks(l => l.filter(x => x.id !== b.id))} />
        {inTauri && <ShotsDock shots={shots} busy={shotBusy} onOpen={setShotOpen} onCapture={() => captureUi('You', [])} />}
        <div className="feed">
          <div className="feed-h">Activity</div>
          {feed.slice(0, 7).map((e, i) => (
            <div key={e.t + '-' + i} className={'ev ' + e.kind}>
              <span className="t">{new Date(e.t).toLocaleTimeString([], { hour12: false })}</span>
              <span className="who">{e.from >= 0 ? `${String(e.from + 1).padStart(2, '0')} ${ROLES[e.from].role}` : 'You'}{e.to >= 0 ? ` → ${String(e.to + 1).padStart(2, '0')} ${ROLES[e.to].role}` : ''}</span>
              <span className="msg">{e.text}</span>
            </div>
          ))}
          {feed.length === 0 && <div className="ev"><span className="msg">No activity yet</span></div>}
        </div>
      </div>
    <UpdateWatcher />
    {docOpen && <DocView name={docOpen.name} text={docOpen.text} err={docOpen.err} onClose={() => setDocOpen(null)} />}
    {shotOpen && <ShotLightbox shots={shots} shot={shotOpen} onPick={setShotOpen} onClose={() => setShotOpen(null)} onLive={() => { const o = shotOpen; setShotOpen(null); setReviewing({ key: settings.folder, folder: settings.folder, files: o.files, who: o.who, at: Date.now(), seen: true }); }} onApprove={() => { const n = shotOpen.files.slice(-5).join(', ') || 'the project UI'; setShotOpen(null); void startSession(`The UI changes (${n}) are approved. Continue with the next step of the pipeline.`); }} onChange={t => { const n = shotOpen.files.slice(-5).join(', ') || 'the project UI'; setShotOpen(null); void startSession(`Change the UI (${n}): ${t}. Route it: ui-designer decides the change, then frontend-developer applies it, then exploratory-qa checks it, and show me the result again.`); }} />}
    {reviewing && <ReviewModal review={reviewing} onClose={() => setReviewing(null)} onApprove={() => { const n = reviewing.files.slice(-5).join(', '); setReviewing(null); void startSession(`The UI changes (${n}) are approved. Continue with the next step of the pipeline.`); }} onChange={t => { const n = reviewing.files.slice(-5).join(', '); setReviewing(null); void startSession(`Change the UI (${n}): ${t}. Route it: ui-designer decides the change, then frontend-developer applies it, then exploratory-qa checks it, and show me the result again.`); }} />}
    {showSession && <SessionPanel settings={settings} setSettings={setSettings} onDoc={openDoc} onHandoff={handoff} prefill={prefill} onPrefillUsed={() => setPrefill('')} mcpServers={mcpServers} onRefreshMcp={refreshMcp} running={runId !== null} limits={limits} ctx={history.find(x => x.id === currentId)?.ctx ?? null} working={working} queued={queued} log={log} onRun={startSession} onStop={stopSession} history={history} currentId={currentId} onOpen={openSession} onNew={newSession} onDelete={deleteSession} onClose={() => setShowSession(false)} inTauri={inTauri} />}
    </div>
  );
}
