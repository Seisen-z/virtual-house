import { useState } from 'react';

export interface Step { idx: number; who: string; state: 'wait' | 'work' | 'done'; action: string; log: string[] }
export interface Block { id: number; idx: number; who: string; tool: string; detail: string; pattern: string }

/** Progress of the current run in bullet form: who is working, what each agent did, and anything waiting for your approval. */
export function Progress({ steps, blocks, running, onFocus, onAllow, onDismiss }: {
  steps: Step[]; blocks: Block[]; running: boolean;
  onFocus: (idx: number) => void; onAllow: (b: Block) => void; onDismiss: (b: Block) => void;
}) {
  const [open, setOpen] = useState<number | null>(null);
  const [hide, setHide] = useState(false);
  if (!steps.length && !blocks.length) return null;
  const done = steps.filter(s => s.state === 'done').length;
  return (
    <div className="prog" role="status">
      <button type="button" className="prog-h" onClick={() => setHide(h => !h)} aria-expanded={!hide}>
        <b>Progress</b><span className="dim">{done} of {steps.length} done{running ? '' : ' · finished'}</span><i>{hide ? '▸' : '▾'}</i>
      </button>
      {!hide && (
        <ul>
          {steps.map(s => (
            <li key={s.idx} className={s.state}>
              <button type="button" className="prog-row" onClick={() => { setOpen(o => (o === s.idx ? null : s.idx)); onFocus(s.idx); }} title="Show this agent in the office">
                <span className="bul">{s.state === 'done' ? '✓' : s.state === 'work' ? '●' : '○'}</span>
                <span className="pw">{s.who}</span>
                <span className="pa">{s.state === 'wait' ? 'waiting' : s.state === 'work' ? s.action : 'done'}</span>
              </button>
              {open === s.idx && s.log.length > 0 && <ol className="prog-log">{s.log.slice(-5).map((l, i) => <li key={i}>{l}</li>)}</ol>}
            </li>
          ))}
          {blocks.map(b => (
            <li key={b.id} className="block">
              <div className="prog-row"><span className="bul">!</span><span className="pw">{b.who}</span><span className="pa">needs approval: {b.tool} {b.detail}</span></div>
              <div className="prog-b"><button type="button" className="primary" onClick={() => onAllow(b)}>Allow and continue</button><button type="button" onClick={() => onDismiss(b)}>Dismiss</button></div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function DocView({ name, text, err, onClose }: { name: string; text: string | null; err: string; onClose: () => void }) {
  return (
    <div className="rv-back" onClick={onClose}>
      <div className="rv doc" onClick={e => e.stopPropagation()} role="dialog" aria-label={name}>
        <div className="rv-h"><b>{name}</b><span className="grow" /><button type="button" className="icon" onClick={onClose} aria-label="Close">×</button></div>
        <div className="doc-body">{err ? <div className="msg err">{err}</div> : text === null ? <div className="dim">Loading…</div> : <pre>{text}</pre>}</div>
      </div>
    </div>
  );
}
