import { useEffect, useMemo, useState } from 'react';
import { check, type Update } from '@tauri-apps/plugin-updater';

/** Same flow as the Noir app: look for a newer GitHub release, tell the user, and download it in a full-screen block-grid window. */
type State =
  | { phase: 'idle' | 'checking' | 'current' | 'failed'; message?: string }
  | { phase: 'available'; version: string }
  | { phase: 'working'; version: string; percent: number; got: number; total: number; handoff: boolean };

const desktop = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
let pending: Update | null = null;
let state: State = { phase: 'idle' };
const listeners = new Set<(s: State) => void>();
const set = (next: State) => { state = next; listeners.forEach(l => l(next)); };
const useUpdateState = () => {
  const [s, setS] = useState(state);
  useEffect(() => { listeners.add(setS); setS(state); return () => void listeners.delete(setS); }, []);
  return s;
};

/** Looks for a newer release. It never downloads anything. */
export async function checkForUpdate(): Promise<void> {
  if (!desktop || state.phase === 'checking' || state.phase === 'working') return;
  set({ phase: 'checking' });
  try {
    const update = await check();
    if (!update) return set({ phase: 'current' });
    pending = update;
    set({ phase: 'available', version: update.version });
  } catch (e) { set({ phase: 'failed', message: e instanceof Error ? e.message : String(e) }); }
}

/** Downloads the new setup (the plugin checks its signature), then installs it and reopens the app. */
export async function startUpdate(): Promise<void> {
  const update = pending;
  if (!update || state.phase === 'working') return;
  let total = 0, got = 0;
  const show = (handoff = false) => set({ phase: 'working', version: update.version, percent: total ? Math.min(100, Math.round(got / total * 100)) : 0, got, total, handoff });
  show();
  try {
    await update.download(ev => {
      if (ev.event === 'Started') total = ev.data.contentLength ?? 0;
      if (ev.event === 'Progress') { got += ev.data.chunkLength; show(); }
    });
    show(true);
    await new Promise(r => setTimeout(r, 600));
    await update.install();
    const { relaunch } = await import('@tauri-apps/plugin-process');
    await relaunch();
  } catch (e) { set({ phase: 'failed', message: e instanceof Error ? e.message : String(e) }); }
}

const COLS = 24, ROWS = 8;
function UpdateWindow({ s }: { s: Extract<State, { phase: 'working' }> }) {
  const order = useMemo(() => {
    const list = Array.from({ length: COLS * ROWS }, (_, i) => i);
    let seed = 7;
    for (let i = list.length - 1; i > 0; i--) { seed = (seed * 1103515245 + 12345) & 0x7fffffff; const j = seed % (i + 1); [list[i], list[j]] = [list[j], list[i]]; }
    return list;
  }, []);
  const on = new Set(order.slice(0, Math.round(s.percent / 100 * order.length)));
  const mib = (n: number) => (n / 1048576).toFixed(1);
  return (
    <div className="update-window" role="dialog" aria-label="Updating Virtual House">
      <div className="update-card">
        <strong>Updating Virtual House to {s.version}</strong>
        <p>{s.handoff ? 'Download complete. Starting the installer…' : 'Downloading the update. The app restarts when it is done.'}</p>
        <div className="update-grid">{Array.from({ length: COLS * ROWS }, (_, i) => <i key={i} className={on.has(i) ? 'on' : ''} />)}</div>
        <div className="update-meta"><b>{s.percent}%</b><span>{s.total ? `${mib(s.got)} of ${mib(s.total)} MiB` : `${mib(s.got)} MiB`}</span></div>
      </div>
    </div>
  );
}

/** Mount once: checks shortly after launch and then every few hours. */
export function UpdateWatcher() {
  const s = useUpdateState();
  useEffect(() => {
    if (!desktop || import.meta.env.DEV) return;
    const run = () => void checkForUpdate();
    const first = window.setTimeout(run, 8000);
    const again = window.setInterval(run, 4 * 3600 * 1000);
    return () => { window.clearTimeout(first); window.clearInterval(again); };
  }, []);
  const [later, setLater] = useState('');
  if (s.phase === 'working') return <UpdateWindow s={s} />;
  if (s.phase === 'available' && later !== s.version) return (
    <div className="toasts"><div className="toast"><div className="tt"><b>Virtual House {s.version}</b> is available</div><div className="tn">Update now, or later from the sidebar.</div><div className="tb"><button type="button" className="primary" onClick={() => void startUpdate()}>Update now</button><button type="button" onClick={() => setLater(s.version)}>Later</button></div></div></div>
  );
  return null;
}

/** The sidebar footer: version, a button to check, and the Update now button when a release exists. */
export function UpdateBar() {
  const s = useUpdateState();
  const [version, setVersion] = useState('');
  useEffect(() => { if (desktop) void import('@tauri-apps/api/app').then(m => m.getVersion()).then(setVersion).catch(() => {}); }, []);
  if (!desktop) return null;
  const busy = s.phase === 'checking' || s.phase === 'working';
  const label = s.phase === 'checking' ? 'Checking for updates…' : s.phase === 'current' ? 'You are on the latest version.'
    : s.phase === 'available' ? `Version ${s.version} is available.` : s.phase === 'failed' ? `Could not check${s.message ? ': ' + s.message.slice(0, 80) : '.'}` : 'Updates come from GitHub releases.';
  return (
    <div className={'upd' + (s.phase === 'available' ? ' new' : '')}>
      <div><b>{version ? `v${version}` : 'Virtual House'}</b><span>{label}</span></div>
      {s.phase === 'available'
        ? <button type="button" className="primary" onClick={() => void startUpdate()}>Update now</button>
        : <button type="button" disabled={busy} onClick={() => void checkForUpdate()}>Check</button>}
    </div>
  );
}
