import { useEffect, useRef, useState, type ReactNode } from 'react';
import { allServers, stateOf, type McpServer, type McpState } from './mcp';
import { ago, fmtTok, type HistoryItem } from './history';
import { useAsk } from './useAsk';
import { autopilotTask, allProviders, saveSettings, type SessionSettings } from './session';

export interface Limit { util: number; resetsAt: number }
export interface Limits { five?: Limit; week?: Limit }
export interface LogLine { id: number; kind: 'user' | 'agent' | 'out' | 'err' | 'info' | 'result' | 'tool' | 'doc'; text: string; who?: string; path?: string }
interface Status { installed: boolean; version: string; auth: string }

interface Props {
  settings: SessionSettings;
  setSettings: (s: SessionSettings) => void;
  running: boolean;
  onDoc: (path: string, name: string) => void;
  onHandoff: () => void;
  prefill?: string;
  onPrefillUsed?: () => void;
  mcpServers: McpServer[];
  onRefreshMcp: () => void;
  limits?: Limits | null;
  ctx?: { used: number; window: number } | null;
  working?: string;
  queued?: string;
  log: LogLine[];
  onRun: (task: string) => void;
  onStop: () => void;
  onClose: () => void;
  inTauri: boolean;
  history: HistoryItem[];
  currentId: string | null;
  onOpen: (id: string) => void;
  onNew: () => void;
  onDelete: (id: string) => void;
}

type Menu = null | 'mcp' | 'folder' | 'provider' | 'model' | 'perm' | 'effort' | 'more';

const I = {
  plug: <svg viewBox="0 0 24 24"><path d="M9 3v5M15 3v5M6 8h12v4a6 6 0 0 1-12 0zM12 18v3" /></svg>,
  folder: <svg viewBox="0 0 24 24"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /></svg>,
  shield: <svg viewBox="0 0 24 24"><path d="M12 3l8 3v6c0 4.5-3.4 8-8 9-4.6-1-8-4.5-8-9V6z" /></svg>,
  bolt: <svg viewBox="0 0 24 24"><path d="M13 2L4 14h7l-1 8 9-12h-7z" /></svg>,
  chev: <svg viewBox="0 0 24 24" className="chev"><path d="m6 9 6 6 6-6" /></svg>,
  up: <svg viewBox="0 0 24 24"><path d="M12 19V5M5 12l7-7 7 7" /></svg>,
  stop: <svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="2" /></svg>,
  plus: <svg viewBox="0 0 24 24"><path d="M5 12h14M12 5v14" /></svg>,
  check: <svg viewBox="0 0 24 24" className="tick"><path d="m5 12 5 5 9-10" /></svg>,
  dots: <svg viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="1.6" /><circle cx="12" cy="12" r="1.6" /><circle cx="19" cy="12" r="1.6" /></svg>,
};

const baseName = (p: string) => p.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || p;

type Billing = 'subscription' | 'api' | 'unknown';
function billingOf(a: string): Billing {
  const get = (k: string) => new RegExp('"' + k + '"\\s*:\\s*"([^"]*)"').exec(a)?.[1] ?? '';
  const method = get('authMethod').toLowerCase(), prov = get('apiProvider').toLowerCase();
  if (/chatgpt|subscription|\bplan\b|claude\.ai|oauth/i.test(a) && !/api key/i.test(a)) return 'subscription';
  if (get('subscriptionType') || method === 'claude.ai') return 'subscription';
  if (/api[ _-]?key|console|bedrock|vertex|azure|token/i.test(method + ' ' + prov) || /api key/i.test(a) || (prov && prov !== 'firstparty')) return 'api';
  return 'unknown';
}
function accountText(s: Status | null, msg: string, inTauri: boolean): { dot: 'ok' | 'bad' | 'dim'; text: string; billing: Billing } {
  const B = 'unknown' as Billing;
  if (!inTauri) return { dot: 'dim', text: 'Desktop app only', billing: B };
  if (!s) return { dot: 'dim', text: msg || 'Checking…', billing: B };
  if (!s.installed) return { dot: 'bad', text: 'CLI not installed', billing: B };
  const a = s.auth || '';
  const get = (k: string) => new RegExp('"' + k + '"\\s*:\\s*"([^"]*)"').exec(a)?.[1];
  if (/"loggedIn"\s*:\s*false/.test(a) || /not logged in|not signed in|logged out/i.test(a)) return { dot: 'bad', text: 'Not signed in', billing: B };
  const billing = billingOf(a);
  const tag = billing === 'subscription' ? 'Subscription' + (get('subscriptionType') ? ' ' + get('subscriptionType') : '') : billing === 'api' ? 'API · pay per token' : '';
  if (/"loggedIn"\s*:\s*true/.test(a)) {
    const who = get('email');
    return { dot: 'ok', text: [who ?? 'Signed in', tag].filter(Boolean).join(' · '), billing };
  }
  const line = a && !a.trim().startsWith('{') ? a.split('\n')[0].slice(0, 60) : 'Installed ' + s.version;
  return { dot: a ? 'ok' : 'dim', text: [line, tag].filter(Boolean).join(' · '), billing };
}

function Msg({ l, onDoc }: { l: LogLine; onDoc: (path: string, name: string) => void }) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  if (l.kind === 'doc') return <div className="msg doc"><span className="di">▤</span><span><b>{l.text}</b><small>{l.who}</small></span><button type="button" onClick={() => l.path && onDoc(l.path, l.text)}>Preview</button></div>;
  if (l.kind === 'tool') return <div className="msg tool"><b>{l.who}</b><span>{l.text}</span></div>;
  const long = l.kind === 'agent' && (l.text.length > 160 || l.text.split('\n').length > 3);
  return <div className={'msg ' + l.kind + (long && !open ? ' clamp' : '')}>{l.text}{l.kind === 'agent' && <button type="button" className="copy" title="Copy" onClick={() => { void navigator.clipboard?.writeText(l.text); setCopied(true); setTimeout(() => setCopied(false), 1200); }}>{copied ? 'Copied' : 'Copy'}</button>}{long && <button type="button" className="more" onClick={() => setOpen(v => !v)}>{open ? 'Show less' : 'Show more'}</button>}</div>;
}

const resetIn = (t: number) => { const m = Math.max(0, Math.round((t * 1000 - Date.now()) / 60000)); return m >= 1440 ? Math.round(m / 1440) + 'd' : m >= 60 ? Math.floor(m / 60) + 'h ' + (m % 60) + 'm' : m + 'm'; };
function Meter({ label, pct, tip }: { label: string; pct: number; tip: string }) {
  const p = Math.min(100, Math.max(0, pct));
  return <div className={'meter' + (p >= 90 ? ' hot' : p >= 70 ? ' warm' : '')} title={tip}><span>{label}</span><i><b style={{ width: p + '%' }} /></i><em>{Math.round(p)}%</em></div>;
}

function McpAdd({ onAdd }: { onAdd: (c: { name: string; command: string; args: string; url: string }) => void }) {
  const [name, setName] = useState(''); const [target, setTarget] = useState('');
  const isUrl = /^https?:\/\//i.test(target.trim());
  const ok = /^[A-Za-z0-9_-]+$/.test(name) && target.trim();
  const add = () => { if (!ok) return; const [command, ...rest] = target.trim().split(/\s+/); onAdd({ name, command: isUrl ? '' : command, args: isUrl ? '' : rest.join(' '), url: isUrl ? target.trim() : '' }); setName(''); setTarget(''); };
  return <div className="madd"><input placeholder="name" value={name} onChange={e => setName(e.target.value)} /><input placeholder="https://… or command args" value={target} onChange={e => setTarget(e.target.value)} onKeyDown={e => e.key === 'Enter' && add()} /><button type="button" disabled={!ok} onClick={add}>Add</button></div>;
}

export default function SessionPanel({ settings, setSettings, running, onDoc, onHandoff, prefill, onPrefillUsed, mcpServers, onRefreshMcp, limits, ctx, working, queued, log, onRun, onStop, onClose, inTauri, history, currentId, onOpen, onNew, onDelete }: Props) {
  const providers = allProviders(settings);
  const p = providers.find(x => x.id === settings.provider) ?? providers[0];
  const [status, setStatus] = useState<Status | null>(null);
  const [task, setTask] = useState('');
  const [bypassOk, setBypassOk] = useState(false);
  const [msg, setMsg] = useState('');
  const [menu, setMenu] = useState<Menu>(null);
  const [showHist, setShowHist] = useState(false);
  const [mode, setMode] = useState<'build' | 'ask' | 'auto'>('build');
  const cur = history.find(h => h.id === currentId);
  const ask = useAsk(settings, cur?.provider === 'claude' && cur.confirmed && cur.folder === settings.folder ? cur.id : null, currentId ?? 'new:' + settings.folder);
  const asking = mode === 'ask';
  
  const logRef = useRef<HTMLDivElement>(null);
  const taRef = useRef<HTMLTextAreaElement>(null);
  const set = (patch: Partial<SessionSettings>) => { const n = { ...settings, ...patch }; setSettings(n); saveSettings(n); };
  const permId = settings.perms[p.id] ?? p.permissions[0].id;
  const perm = p.permissions.find(m => m.id === permId) ?? p.permissions[0];
  const model = settings.models[p.id] ?? '';
  const command = settings.commands[p.id] || p.command;
  const modelLabel = p.models.find(m => m.id === model)?.label ?? (model || 'Default');

  const check = async () => {
    if (!inTauri) { setStatus(null); return; }
    setMsg('Checking…');
    const { invoke } = await import('@tauri-apps/api/core');
    try { const st = await invoke<Status>('provider_status', { command, versionArgs: p.versionArgs, authArgs: p.authArgs ?? null }); setStatus(st); setMsg(''); localStorage.setItem('vo.status.' + p.id, JSON.stringify(st)); } catch (e) { setMsg('Could not check: ' + String(e).slice(0, 80)); }
  };
  useEffect(() => { try { setStatus(JSON.parse(localStorage.getItem('vo.status.' + p.id) || 'null')); } catch { setStatus(null); } setBypassOk(false); if (inTauri) void check(); /* eslint-disable-next-line */ }, [p.id, command]);
  useEffect(() => { logRef.current?.scrollTo({ top: logRef.current.scrollHeight }); }, [log.length]);
  useEffect(() => { const t = taRef.current; if (t) { t.style.height = 'auto'; t.style.height = Math.min(t.scrollHeight, 180) + 'px'; } }, [task]);

  const browse = async () => {
    setMenu(null);
    if (!inTauri) return;
    const { open } = await import('@tauri-apps/plugin-dialog');
    const f = await open({ directory: true, multiple: false, defaultPath: settings.folder || undefined, title: 'Choose the project folder' });
    if (typeof f === 'string') set({ folder: f, recent: [f, ...(settings.recent ?? []).filter(x => x !== f)].slice(0, 6) });
  };
  const addCustom = () => {
    const name = prompt('Name of the provider (for example "My CLI"):')?.trim(); if (!name) return;
    const cmd = prompt('Command to run (for example "mycli"):')?.trim(); if (!cmd) return;
    const id = 'custom-' + name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    set({ custom: [...settings.custom.filter(c => c.id !== id), { id, name, command: cmd, args: '' }], provider: id }); setMenu(null);
  };

  const needsFolder = !settings.folder;
  const auto = mode === 'auto';
  const blocked = needsFolder || (!auto && !task.trim()) || (perm.danger && !bypassOk) || (status !== null && !status.installed);
  const why = needsFolder ? 'Choose a folder first' : perm.danger && !bypassOk ? 'Confirm bypass first' : status && !status.installed ? 'CLI not installed' : '';
  const [hideHand, setHideHand] = useState('');
  useEffect(() => { if (prefill) { setTask(prefill); onPrefillUsed?.(); taRef.current?.focus(); } /* eslint-disable-next-line */ }, [prefill]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && running) onStop();
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setShowHist(v => !v); }
    };
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k);
  });
  const startResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const move = (ev: MouseEvent) => { const w = Math.min(760, Math.max(340, window.innerWidth - ev.clientX)); document.documentElement.style.setProperty('--sw', w + 'px'); localStorage.setItem('vo.sw', String(w)); window.dispatchEvent(new Event('resize')); };
    const up = () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); };
    window.addEventListener('mousemove', move); window.addEventListener('mouseup', up);
  };
  const send = () => {
    if (asking) { if (!needsFolder && task.trim() && !ask.busy) { void ask.send(task); setTask(''); } return; }
    if (!blocked) { if (auto && settings.prodUrl?.trim()) { const need = ['WebFetch', 'Bash(curl:*)'].filter(x => !(settings.allow ?? []).includes(x)); if (need.length) set({ allow: [...(settings.allow ?? []), ...need] }); }
      onRun(auto ? autopilotTask(task, settings.prodUrl ?? '') : task); setTask(''); }
  };
  const acct = accountText(status, msg, inTauri);
  const toggle = (m: Menu) => setMenu(menu === m ? null : m);

  const Chip = ({ id, icon, label, danger, title }: { id: Menu; icon?: ReactNode; label: string; danger?: boolean; title?: string }) => (
    <button type="button" className={'chip' + (menu === id ? ' open' : '') + (danger ? ' danger' : '')} onClick={() => toggle(id)} title={title}>{icon}<span>{label}</span>{I.chev}</button>
  );
  const Item = ({ on, onClick, title, hint, danger }: { on: boolean; onClick: () => void; title: string; hint?: string; danger?: boolean }) => (
    <button type="button" className={'mi' + (on ? ' on' : '') + (danger ? ' danger' : '')} onClick={onClick}>
      <span className="mt"><b>{title}</b>{hint && <small>{hint}</small>}</span>{on && I.check}
    </button>
  );

  return (
    <div className="session">
      <div className="sresize" onMouseDown={startResize} title="Drag to resize" />
      {menu && <div className="scrim" onClick={() => setMenu(null)} />}

      <div className="sh"><span className="orb" aria-hidden /><b>Session</b><span className={'acct-pill ' + acct.dot} title={acct.text}>{acct.text.replace(/^Signed in · /, '')}</span><span className="grow" /><button type="button" className={"hbtn" + (showHist ? " on" : "")} onClick={() => setShowHist(v => !v)} title="Past sessions">History{history.length ? " · " + history.length : ""}</button><button type="button" className="hbtn" onClick={() => { onNew(); setShowHist(false); }} title="Start a fresh conversation">+ New</button><button type="button" className="icon" onClick={onClose} aria-label="Close">×</button></div>
      {showHist ? (
        <div className="convo hist">
          {history.length === 0 && <div className="empty"><h2>No past sessions yet</h2><p>Sessions you run here are saved and can be opened and continued later.</p></div>}
          {[...history].sort((a, b) => b.updated - a.updated).map(h => (
            <div key={h.id} className={"hitem" + (h.id === currentId ? " on" : "")}>
              <button type="button" className="hmain" onClick={() => { onOpen(h.id); setShowHist(false); }}>
                <b>{h.title || "(untitled)"}</b>
                <small>{baseName(h.folder)} · {providers.find(x => x.id === h.provider)?.name ?? h.provider} · {ago(h.updated)}{h.provider === "claude" && h.confirmed ? " · can continue" : ""}</small>
              </button>
              <button type="button" className="icon" onClick={() => onDelete(h.id)} aria-label="Delete" title="Delete">×</button>
            </div>
          ))}
        </div>
      ) : (
      <>
      <div className="usage">
        {ctx ? <Meter label="Context" pct={ctx.used / ctx.window * 100} tip={`${fmtTok(ctx.used)} of ${fmtTok(ctx.window)} tokens used in this session`} /> : <div className="meter dim"><span>Context</span><em>empty</em></div>}
        {limits?.five && <Meter label="5 h" pct={limits.five.util * 100} tip={`5-hour limit, resets in ${resetIn(limits.five.resetsAt)}`} />}
        {limits?.week && <Meter label="Week" pct={limits.week.util * 100} tip={`Weekly limit, resets in ${resetIn(limits.week.resetsAt)}`} />}
      </div>
      {asking ? (
      <div className="convo">
        {!ask.msgs.length && <div className="empty"><span className="orb big" aria-hidden /><h2>Ask anything</h2><p>{ask.shared ? 'Same context as the Build session: ask what is happening, what went wrong or what if. Build keeps running while you ask.' : 'Questions and normal conversation. Start a Build session and this page will share its context.'} Nothing here starts agents or changes files.</p></div>}
        {ask.msgs.map((m, i) => <div key={i} className={'msg ' + (m.role === 'user' ? 'user' : m.role === 'err' ? 'err' : 'agent')} style={{ whiteSpace: 'pre-wrap' }}>{m.text}</div>)}
        {ask.busy && <div className="msg working"><i className="pulse" />Thinking…</div>}
      </div>
      ) : (
      <div className="convo" ref={logRef}>
        {log.length === 0 && !running && (
          <div className="empty"><span className="orb big" aria-hidden /><h2>What should the agents build?</h2><p>Pick a folder, a model and a permission mode below, then describe the task. You’ll watch the 25 agents work in the office while their messages appear here.</p></div>
        )}
        {log.slice(-120).map((l, i) => <Msg key={i} l={l} onDoc={onDoc} />)}
        {queued && <div className="msg user queued">{queued}<small>queued — sends when the agents finish</small></div>}
        {running && <div className="msg working"><i className="pulse" />{working || 'Agents working…'}</div>}
      </div>
      )}
      </>
      )}

      {ctx && ctx.used / ctx.window >= 0.6 && hideHand !== (currentId ?? '') && (
        <div className="hand-banner"><span>Context is {Math.round(ctx.used / ctx.window * 100)}% full. A fresh session keeps the agents sharp.</span><button type="button" className="primary" disabled={running} onClick={onHandoff}>Hand off</button><button type="button" className="icon" aria-label="Dismiss" onClick={() => setHideHand(currentId ?? '')}>×</button></div>
      )}
      <div className={'composer' + ((asking ? ask.busy : running) ? ' busy' : '')}>
        <div className="modes"><button type="button" className={mode === 'build' ? 'on' : ''} onClick={() => setMode('build')}>Build{running && asking ? ' ●' : ''}</button><button type="button" className={auto ? 'on' : ''} onClick={() => setMode('auto')} title="The agents check the site, fix errors and improve it on their own while you are away">Auto</button><button type="button" className={asking ? 'on' : ''} onClick={() => setMode('ask')}>Ask</button>{asking && ask.msgs.length > 0 && <button type="button" className="newchat" onClick={ask.clear}>New chat</button>}</div>
        <textarea ref={taRef} rows={2} value={task} placeholder={auto ? 'Optional: what should they focus on? Leave empty and they decide, then press send and go AFK.' : asking ? (needsFolder ? 'Choose a folder below, then ask a question…' : 'Ask a question or just chat…') : running ? 'Type a follow-up — it is sent when the agents finish…' : needsFolder ? 'Choose a folder below, then describe what the agents should build…' : cur?.confirmed ? 'Reply to continue this session…' : 'Describe a task for the agents…'}
          onChange={e => setTask(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } else if (e.key === 'ArrowUp' && !task) { const last = [...log].reverse().find(l => l.kind === 'user'); if (last) { e.preventDefault(); setTask(last.text); } } }} />

        {auto && <input className="pin" value={settings.prodUrl ?? ''} onChange={e => set({ prodUrl: e.target.value })} placeholder="Production URL to audit too (optional), e.g. https://mysite.com" />}
        {auto && perm.id === 'manual' && <div className="note">Auto edits files while you are away, so Manual mode would block every edit. <button type="button" className="primary" onClick={() => set({ perms: { ...settings.perms, [p.id]: 'acceptEdits' } })}>Use Accept edits</button></div>}
        {perm.danger && (
          <label className="warn"><input type="checkbox" checked={bypassOk} onChange={e => setBypassOk(e.target.checked)} /> Bypass is on: agents can change or delete files in this folder without asking. I understand.</label>
        )}
        {p.note && !p.verified && <div className="note">{p.note}</div>}

        <div className="c-bar">
          <div className="chips">
            <div className="anchor">
              <Chip id="folder" icon={I.folder} label={settings.folder ? baseName(settings.folder) : 'Choose folder'} title={settings.folder} />
              {menu === 'folder' && (
                <div className="pop w300">
                  <div className="ph">Project folder</div>
                  <button type="button" className="mi" onClick={browse} disabled={!inTauri}><span className="mt"><b>Browse…</b><small>{inTauri ? 'Pick any folder on this computer' : 'Desktop app only'}</small></span></button>
                  {(settings.recent ?? []).map(f => <Item key={f} on={f === settings.folder} onClick={() => { set({ folder: f }); setMenu(null); }} title={baseName(f)} hint={f} />)}
                  <input className="pin" value={settings.folder} onChange={e => set({ folder: e.target.value })} placeholder="…or paste a path" />
                </div>
              )}
            </div>

            <div className="anchor">
              <Chip id="provider" label={p.name} />
              {menu === 'provider' && (
                <div className="pop w260">
                  <div className="ph">Agent CLI</div>
                  {providers.map(x => <Item key={x.id} on={x.id === p.id} onClick={() => { set({ provider: x.id }); setMenu(null); }} title={x.name} hint={x.verified ? 'Verified' : 'Unverified preset: check flags'} />)}
                  <button type="button" className="mi" onClick={addCustom}><span className="mt"><b>+ Add custom CLI</b></span></button>
                </div>
              )}
            </div>

            <div className="anchor">
              <Chip id="model" label={modelLabel} />
              {menu === 'model' && (
                <div className="pop w260">
                  <div className="ph">Model</div>
                  {p.models.map(m => <Item key={m.id} on={m.id === model} onClick={() => { set({ models: { ...settings.models, [p.id]: m.id } }); setMenu(null); }} title={m.label} />)}
                  <input className="pin" value={p.models.some(m => m.id === model) ? '' : model} onChange={e => set({ models: { ...settings.models, [p.id]: e.target.value.trim() } })} placeholder="…or type any model id" />
                </div>
              )}
            </div>

            {p.efforts && (
              <div className="anchor">
                <Chip id="effort" icon={I.bolt} label={settings.effort} />
                {menu === 'effort' && (
                  <div className="pop w260">
                    <div className="ph">Effort</div>
                    {p.efforts.map(e => <Item key={e} on={e === settings.effort} onClick={() => { set({ effort: e }); setMenu(null); }} title={e} />)}
                  </div>
                )}
              </div>
            )}

            {p.supportsAgents && (() => {
              const list = allServers(mcpServers, settings.mcp);
              const on = list.filter(sv => stateOf(settings.mcp, sv.name) !== 'off').length;
              const setState = (name: string, st: McpState) => set({ mcp: { ...settings.mcp, state: { ...settings.mcp.state, [name]: st } } });
              return (
                <div className="anchor wide">
                  <button type="button" className={'chip' + (menu === 'mcp' ? ' open' : '')} onClick={() => { if (menu !== 'mcp') onRefreshMcp(); toggle('mcp'); }} title="MCP connectors"><span className="ci">{I.plug}</span>{on}</button>
                  {menu === 'mcp' && (
                    <div className="pop w340 mcp">
                      <div className="ph">MCP connectors</div>
                      {list.length === 0 && <div className="dim">No servers found yet. Add one below, or run <code>claude mcp add</code>.</div>}
                      {list.map(sv => (
                        <div key={sv.name} className="mrow">
                          <span className={'dot ' + (sv.ok ? 'ok' : 'bad')} />
                          <span className="mname" title={sv.target}>{sv.name}</span>
                          <span className="seg">{(['off', 'ask', 'allow'] as McpState[]).map(st => <button key={st} type="button" className={stateOf(settings.mcp, sv.name) === st ? 'on' : ''} onClick={() => setState(sv.name, st)} title={st === 'off' ? 'Hidden from the agents' : st === 'ask' ? 'Visible, but each call is blocked in headless mode until you allow it' : 'Agents can call its tools freely'}>{st}</button>)}</span>
                          {sv.custom && <button type="button" className="icon" aria-label="Remove" onClick={() => set({ mcp: { ...settings.mcp, custom: settings.mcp.custom.filter(c => c.name !== sv.name) } })}>×</button>}
                        </div>
                      ))}
                      <div className="dim">Allow lets agents use a server without asking. Each server goes to the agents that own it, so the work is split across the team.</div>
                      <McpAdd onAdd={c => set({ mcp: { ...settings.mcp, custom: [...settings.mcp.custom.filter(x => x.name !== c.name), c], state: { ...settings.mcp.state, [c.name]: 'ask' } } })} />
                    </div>
                  )}
                </div>
              );
            })()}

            <div className="anchor">
              <Chip id="perm" icon={I.shield} label={perm.label} danger={perm.danger} />
              {menu === 'perm' && (
                <div className="pop w320">
                  <div className="ph">Permissions</div>
                  {p.permissions.map(m => <Item key={m.id} on={m.id === perm.id} danger={m.danger} onClick={() => { set({ perms: { ...settings.perms, [p.id]: m.id } }); setBypassOk(false); setMenu(null); }} title={m.label} hint={m.hint} />)}
                </div>
              )}
            </div>

          </div>

          {running && <button type="button" className="send stop" onClick={onStop} aria-label="Stop" title="Stop the agents">{I.stop}</button>}
          <button type="button" className="send" disabled={blocked || (!auto && !task.trim())} onClick={send} aria-label="Send" title={why || (running ? 'Queue (Enter)' : 'Run (Enter)')}>{I.up}</button>
        </div>
      </div>
    </div>
  );
}
