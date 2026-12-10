// "Ask" page of the Session panel: plain questions and conversation, in its own thread.
// Context is shared with Build: every question forks the Build session (--resume <build> --fork-session), so it sees everything the
// agents have done so far, even while Build is still running, and it can never collide with the running session. The fork is read-only
// (Read/Grep/Glob only, no agents, no edits), so it never starts the pipeline or touches files.
import { useEffect, useRef, useState } from 'react';
import { askRunIds, askSessions } from './live';
import { newId } from './history';
import type { SessionSettings } from './session';

export interface AskMsg { role: 'user' | 'ai' | 'err'; text: string }
const RULE = 'You are in a side chat next to a running build session. Answer the question directly in plain text, like a normal conversation with Claude. Do not edit or create files, do not run commands, do not start any work or agents. You share the build session\'s context: use it to say what has been done and what is happening. The build may have moved on since your context was taken, so for "right now" questions check BUGS.md, AUTOPILOT_REPORT.md and recently changed files if they exist. Keep answers short and clear.\n\n';

// Each Build session keeps its own Ask thread, saved on this PC, so it survives closing the panel, switching sessions and restarting.
const KEY = (k: string) => 'vo.ask.' + k;
const load = (k: string): AskMsg[] => { try { return JSON.parse(localStorage.getItem(KEY(k)) || '[]'); } catch { return []; } };
export const forgetAsk = (k: string) => localStorage.removeItem(KEY(k));

export function useAsk(settings: SessionSettings, buildId: string | null, threadKey: string) {
  const [msgs, setMsgs] = useState<AskMsg[]>(() => load(threadKey));
  const keyRef = useRef(threadKey); keyRef.current = threadKey;
  const runKey = useRef(threadKey);   // the thread a running question belongs to, even if you switch session meanwhile
  const add = (k: string, m: AskMsg) => { const n = [...load(k), m].slice(-100); try { localStorage.setItem(KEY(k), JSON.stringify(n)); } catch { /* storage full: keep in memory only */ } if (k === keyRef.current) setMsgs(n); };
  useEffect(() => { setMsgs(load(threadKey)); own.current = newId(); ownStarted.current = false; }, [threadKey]);
  const [busy, setBusy] = useState(false);
  const own = useRef(newId()); const ownStarted = useRef(false);   // the side session used when there is no build session to share
  const usedSid = useRef(''); const runId = useRef<number | null>(null);
  const cfg = useRef(settings); cfg.current = settings;
  const hist = useRef<AskMsg[]>([]); hist.current = msgs;
  const forked = useRef(false);
  const inTauri = '__TAURI_INTERNALS__' in window;

  useEffect(() => {
    const un: (() => void)[] = []; let dead = false;
    if (inTauri) void (async () => {
      const { listen } = await import('@tauri-apps/api/event');
      const reg = (u: () => void) => { if (dead) u(); else un.push(u); };
      reg(await listen<{ id: number; isError: boolean; text: string }>('session-result', e => {
        if (e.payload.id !== runId.current) return;
        if (!forked.current) ownStarted.current = true;
        add(runKey.current, { role: e.payload.isError ? 'err' : 'ai', text: String(e.payload.text || '(no answer)') });
      }));
      reg(await listen<{ id: number; stream: string; text: string }>('session-line', e => {
        if (e.payload.id === runId.current && e.payload.stream === 'err' && e.payload.text.trim()) add(runKey.current, { role: 'err', text: e.payload.text });
      }));
      reg(await listen<{ id: number }>('session-exit', e => {
        if (e.payload.id !== runId.current) return;
        askRunIds.delete(e.payload.id); askSessions.delete(usedSid.current); runId.current = null; setBusy(false);
      }));
    })();
    return () => { dead = true; un.forEach(u => u()); };
  }, []);

  const send = async (q: string) => {
    q = q.trim(); const s = cfg.current; if (!q || busy) return;
    const earlier = hist.current.filter(m => m.role !== 'err').slice(-8).map(m => (m.role === 'user' ? 'User: ' : 'You: ') + m.text.slice(0, 600)).join('\n');
    runKey.current = keyRef.current; add(runKey.current, { role: 'user', text: q }); setBusy(true);
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      const fork = !!buildId; forked.current = fork;
      const sid = fork ? newId() : own.current;
      const session = fork ? ['--resume', buildId!, '--fork-session', '--session-id', sid] : [ownStarted.current ? '--resume' : '--session-id', sid];
      const args = ['-p', '--output-format', 'stream-json', '--verbose', '--permission-mode', 'dontAsk', '--allowedTools', 'Read,Grep,Glob', '--disallowedTools', 'Edit,Write,MultiEdit,NotebookEdit,Bash,Task,Agent', ...session];
      const model = s.models.claude; if (model) args.push('--model', model);
      usedSid.current = sid; askSessions.add(sid);
      // a fork starts from the build session, so earlier side questions are repeated to it
      const stdin = RULE + (fork && earlier ? 'Earlier in this side chat:\n' + earlier + '\n\n' : '') + 'User message:\n' + q;
      const id = await invoke<number>('run_session', { opts: { command: (s.commands.claude || 'claude').trim(), args, cwd: s.folder, stdin, stream: 'claude' } });
      runId.current = id; askRunIds.add(id);
    } catch (e) { add(runKey.current, { role: 'err', text: String(e) }); setBusy(false); }
  };
  const stop = async () => { if (runId.current === null) return; const { invoke } = await import('@tauri-apps/api/core'); try { await invoke('stop_session', { id: runId.current }); } catch { /* ignore */ } };
  const clear = () => { if (busy) return; forgetAsk(keyRef.current); setMsgs([]); own.current = newId(); ownStarted.current = false; };
  return { msgs, busy, send, stop, clear, shared: !!buildId };
}
