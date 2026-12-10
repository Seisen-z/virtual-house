import { useEffect, useState } from 'react';

/** A project whose UI files were just changed by the agents. */
export interface Review { key: string; folder: string; files: string[]; who: string; at: number; seen: boolean }

export const UI_FILE = /\.(tsx|jsx|vue|svelte|css|scss|sass|less|html?)$/i;
const SIZES = [['Desktop', '100%'], ['Tablet', '768px'], ['Phone', '390px']] as const;
const urlKey = (folder: string) => 'vo.preview.' + folder;

export function ReviewToasts({ items, onOpen, onDismiss }: { items: Review[]; onOpen: (r: Review) => void; onDismiss: (r: Review) => void }) {
  if (!items.length) return null;
  return (
    <div className="toasts" aria-live="polite">
      {items.slice(-3).map(r => (
        <div className="toast" key={r.key}>
          <div className="tt"><b>{r.who}</b> changed the UI. Review it?</div>
          <div className="tn" title={r.files.join('\n')}>{r.files.length === 1 ? r.files[0] : `${r.files[r.files.length - 1]} and ${r.files.length - 1} more`}</div>
          <div className="tb"><button type="button" className="primary" onClick={() => onOpen(r)}>Review</button><button type="button" onClick={() => onDismiss(r)}>Later</button></div>
        </div>
      ))}
    </div>
  );
}

export function ReviewModal({ review, onClose, onApprove, onChange }: { review: Review; onClose: () => void; onApprove: () => void; onChange: (text: string) => void }) {
  const [url, setUrl] = useState(() => localStorage.getItem(urlKey(review.folder)) || '');
  const [input, setInput] = useState(url);
  const [found, setFound] = useState<number[]>([]);
  const [status, setStatus] = useState('');
  const [size, setSize] = useState<string>('100%');
  const [note, setNote] = useState('');
  const [tick, setTick] = useState(0);
  const go = (u: string) => { const v = u.trim(); if (!v) return; setUrl(v); setInput(v); localStorage.setItem(urlKey(review.folder), v); setTick(t => t + 1); };

  const probe = async () => { const { invoke } = await import('@tauri-apps/api/core'); try { setFound(await invoke<number[]>('preview_probe')); } catch { setFound([]); } };
  const start = async () => {
    const { invoke } = await import('@tauri-apps/api/core');
    setStatus('Starting the project’s dev server…');
    try { await invoke('preview_start', { cwd: review.folder }); } catch (e) { setStatus(String(e)); }
  };
  useEffect(() => {
    let dead = false; const un: (() => void)[] = [];
    void (async () => {
      const { listen } = await import('@tauri-apps/api/event');
      const a = await listen<{ url: string }>('preview-url', e => { setStatus(''); go(e.payload.url); });
      const b = await listen<{ text: string }>('preview-line', e => setStatus(s => (s ? e.payload.text : s)));
      if (dead) { a(); b(); } else un.push(a, b);
      if (!url) void probe();
    })();
    return () => { dead = true; un.forEach(u => u()); };
    // eslint-disable-next-line
  }, []);

  return (
    <div className="rv-back" onClick={onClose}>
      <div className="rv" onClick={e => e.stopPropagation()} role="dialog" aria-label="UI review">
        <div className="rv-h"><b>{review.who}</b><span className="dim">changed {review.files.length} UI file{review.files.length === 1 ? '' : 's'}</span><span className="grow" />
          <span className="seg">{SIZES.map(([n, w]) => <button key={n} type="button" className={size === w ? 'on' : ''} onClick={() => setSize(w)}>{n}</button>)}</span>
          <button type="button" className="hbtn" onClick={() => setTick(t => t + 1)}>Reload</button>
          <button type="button" className="icon" onClick={onClose} aria-label="Close">×</button></div>
        <div className="rv-u">
          <input value={input} onChange={e => setInput(e.target.value)} onKeyDown={e => e.key === 'Enter' && go(input)} placeholder="http://localhost:5173 (your project's running app)" />
          <button type="button" onClick={() => go(input)}>Open</button>
          <button type="button" onClick={start}>Start dev server</button>
          <button type="button" onClick={probe}>Find running</button>
          {found.map(p => <button key={p} type="button" className="chip-port" onClick={() => go('http://localhost:' + p)}>:{p}</button>)}
        </div>
        <div className="rv-files">{review.files.slice(-6).map(f => <span key={f}>{f}</span>)}</div>
        <div className="rv-stage">
          {url ? <iframe key={tick} title="UI preview" src={url} style={{ width: size }} />
            : <div className="dim rv-empty">{status || 'Start the project’s dev server, or pick a running one, to see the UI here.'}</div>}
        </div>
        {status && url && <div className="dim rv-st">{status}</div>}
        <div className="rv-f">
          <input value={note} onChange={e => setNote(e.target.value)} placeholder="What should change? e.g. make the header smaller, use a darker button" onKeyDown={e => { if (e.key === 'Enter' && note.trim()) { onChange(note.trim()); setNote(''); } }} />
          <button type="button" disabled={!note.trim()} onClick={() => { onChange(note.trim()); setNote(''); }}>Request changes</button>
          <button type="button" className="primary" onClick={onApprove}>Looks good</button>
        </div>
      </div>
    </div>
  );
}

/** A screenshot of the project's running UI, taken after the agents changed it. */
export interface Shot { id: number; img: string; who: string; files: string[]; at: number; page: string }

export function ShotsDock({ shots, busy, onOpen, onCapture }: { shots: Shot[]; busy: string; onOpen: (s: Shot) => void; onCapture: () => void }) {
  const last = shots[shots.length - 1];
  return (
    <div className={'shots' + (last ? '' : ' empty')}>
      <div className="shots-h"><span>Project UI</span><span className="grow" />{shots.length > 1 && <span className="dim">{shots.length} shots</span>}<button type="button" onClick={onCapture} disabled={!!busy} title="Take a screenshot of the running project now">{busy ? '…' : 'Capture'}</button></div>
      {busy && <div className="shots-b">{busy}</div>}
      {last ? (
        <button type="button" className="shot" onClick={() => onOpen(last)} title="Click to review">
          <img src={last.img} alt="Screenshot of the project UI" />
          <span>{last.who} · {new Date(last.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}{last.files.length ? ` · ${last.files.length} file${last.files.length === 1 ? '' : 's'}` : ''}</span>
        </button>
      ) : !busy && <div className="shots-b">The agents’ UI work shows up here as a screenshot.</div>}
    </div>
  );
}

export function ShotLightbox({ shots, shot, onPick, onClose, onLive, onApprove, onChange }: { shots: Shot[]; shot: Shot; onPick: (s: Shot) => void; onClose: () => void; onLive: () => void; onApprove: () => void; onChange: (t: string) => void }) {
  const [note, setNote] = useState('');
  return (
    <div className="rv-back" onClick={onClose}>
      <div className="rv" onClick={e => e.stopPropagation()} role="dialog" aria-label="UI screenshot">
        <div className="rv-h"><b>{shot.who}</b><span className="dim">{shot.page}</span><span className="grow" />
          {shots.length > 1 && <span className="seg">{shots.map((s, i) => <button key={s.id} type="button" className={s.id === shot.id ? 'on' : ''} onClick={() => onPick(s)}>{i + 1}</button>)}</span>}
          <button type="button" className="hbtn" onClick={onLive}>Open live</button>
          <button type="button" className="icon" onClick={onClose} aria-label="Close">×</button></div>
        {shot.files.length > 0 && <div className="rv-files">{shot.files.slice(-6).map(f => <span key={f}>{f}</span>)}</div>}
        <div className="rv-stage"><img className="rv-img" src={shot.img} alt="Screenshot of the project UI" /></div>
        <div className="rv-f">
          <input value={note} onChange={e => setNote(e.target.value)} placeholder="What should change? e.g. make the header smaller, use a darker button" onKeyDown={e => { if (e.key === 'Enter' && note.trim()) { onChange(note.trim()); setNote(''); } }} />
          <button type="button" disabled={!note.trim()} onClick={() => { onChange(note.trim()); setNote(''); }}>Request changes</button>
          <button type="button" className="primary" onClick={onApprove}>Looks good</button>
        </div>
      </div>
    </div>
  );
}
