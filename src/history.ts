// Past sessions, saved locally. For Claude Code the item id is also the CLI's own session id, so a past session can be continued with `--resume`.
import type { LogLine } from './SessionPanel';

export interface HistoryItem {
  id: string;            // uuid (= Claude session id)
  title: string;
  folder: string;
  provider: string;
  model: string;
  perm: string;
  created: number;
  updated: number;
  confirmed: boolean;
  ctx?: { used: number; window: number };    // the CLI finished at least one turn, so `--resume` will find it
  log: LogLine[];
}

const KEY = 'vo_history';
export function loadHistory(): HistoryItem[] {
  try { const h = JSON.parse(localStorage.getItem(KEY) || '[]'); return Array.isArray(h) ? h : []; } catch { return []; }
}
export function saveHistory(h: HistoryItem[]) {
  const trimmed = [...h].sort((a, b) => b.updated - a.updated).slice(0, 40);
  try { localStorage.setItem(KEY, JSON.stringify(trimmed)); } catch { /* storage full: keep going without saving */ }
  return trimmed;
}
export const newId = () => (crypto as Crypto).randomUUID();

export function ago(t: number) {
  const s = Math.max(1, Math.round((Date.now() - t) / 1000));
  if (s < 60) return 'just now';
  if (s < 3600) return Math.round(s / 60) + ' min ago';
  if (s < 86400) return Math.round(s / 3600) + ' h ago';
  return new Date(t).toLocaleDateString();
}

export const fmtTok = (n: number) => n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e3 ? Math.round(n / 1e3) + 'k' : String(n);
