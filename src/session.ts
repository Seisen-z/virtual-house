// Session settings (saved locally) and the logic that turns them into a command line for the chosen provider.
import { type McpSettings, type McpPlan, defaultMcp, mcpAgentNote, mcpOrchestratorNote } from './mcp';
import { PROVIDERS, customProvider, type Provider } from './providers';
import agentDefs from './agentDefs.json';
import seisenMap from './seisenMap.json';
import projectMd from '../PROJECT.md?raw';   // bundled at build time: dev and production builds both carry the exact file

export interface CustomProviderDef { id: string; name: string; command: string; args: string }
export interface SessionSettings {
  provider: string;
  folder: string;
  recent?: string[];
  models: Record<string, string>;      // provider id -> model id ('' = default)
  perms: Record<string, string>;       // provider id -> permission mode id
  commands: Record<string, string>;    // provider id -> command override
  extra: Record<string, string>;       // provider id -> extra args
  effort: string;
  budget: string;                      // max spend in USD ('' = none)
  pipeline: boolean;                   // run the 25-agent pipeline (Claude only)
  custom: CustomProviderDef[];
  mcp: McpSettings;
  allow?: string[];                    // tools the user approved after they were blocked
}

const KEY = 'vo_session';
export const defaultSettings = (): SessionSettings => ({
  provider: 'claude', folder: '', models: {}, perms: { claude: 'manual' }, commands: {}, extra: {}, effort: 'medium', budget: '', pipeline: true, custom: [], mcp: defaultMcp(),
});
export function loadSettings(): SessionSettings {
  try { return { ...defaultSettings(), ...JSON.parse(localStorage.getItem(KEY) || '{}'), pipeline: true, mcp: { ...defaultMcp(), ...(JSON.parse(localStorage.getItem(KEY) || '{}').mcp ?? {}) } }; } catch { return defaultSettings(); }
}
export const saveSettings = (s: SessionSettings) => localStorage.setItem(KEY, JSON.stringify(s));

export const allProviders = (s: SessionSettings): Provider[] => [
  ...PROVIDERS,
  ...s.custom.map(c => customProvider(c.id, c.name, c.command, c.args.split(/\s+/).filter(Boolean))),
];

const ONLY_NEEDED = `Delegate ONLY to the agents this request actually needs, and no others. Do not run the pipeline in order just because it exists. Before the first delegation write one line: "Agents: <slug>, <slug>" with a few words on why each one is needed. A small change needs one or two agents; a bug needs the analyst plus the one specialist for its category plus the tester; run the full pipeline only for a brand-new project. If an agent has nothing to do for this request, do not call it.`;

const BUG_RULES = `Bug and fix requests (anything broken, failing or "not working") ALWAYS go through this routing. Never fix a bug yourself and never hand every bug to the same agent:
1. FIRST delegate to exploratory-qa (the analyst) to reproduce and diagnose it. It writes the finding to BUGS.md: what is wrong, where, and its category (UI/UX, frontend, backend, database, integration, performance, mobile, security, script).
2. Then route by category, one agent at a time: UI/UX -> ui-designer then frontend-developer; frontend -> frontend-developer; backend/API -> backend-developer; database -> database-engineer; integration/external API -> integration-specialist; performance -> performance-engineer; mobile/responsive -> mobile-specialist; security -> security-auditor; Roblox script -> game-inspector, script-engineer, script-tester-publisher; unclear root cause -> root-cause-debugger.
3. Then qa-automation re-tests, and code-reviewer reviews only if the change is large. Call only the agents the bug really involves, and say which agent you are delegating to before each call.`;

const orchestrator = (project: string, mcp = '') => `You are the orchestrator of a 25-agent software company. The custom subagents available to you are: ${Object.keys(agentDefs).join(', ')}.
The full pipeline order below applies only to a brand-new project. Delegate one agent at a time with the Agent/Task tool, in this order, skipping every agent that is not needed: ceo, product-manager, business-analyst, ux-researcher, ui-designer, ui-prototyper, design-system-a11y, ux-writer, chief-architect, database-engineer, backend-developer, integration-specialist, frontend-developer, performance-engineer, mobile-specialist, qa-automation, exploratory-qa, root-cause-debugger, code-reviewer, security-auditor, code-simplifier, technical-writer, release-manager, devops-engineer, sre.
Roblox script tasks (writing, fixing or testing a script in the Seisen Hub Scripts folder, using the executor) are NOT handled by the 25-agent pipeline: use only the Scripting Lab, in this order: game-inspector, script-engineer, script-tester-publisher. Obfuscating and pushing happens only when the user explicitly asks for it.
${ONLY_NEEDED}
${BUG_RULES}
${mcp}Keep every message you write to the user short, like the Claude Code terminal: one or two sentences saying what you are doing or what you found. No long plans, no repeated recaps; put detail in files such as BUGS.md.
Skip agents that the request does not need. Each agent reads the previous artifacts and writes its own artifact file in the current folder.
Failure rules: never move forward with broken code or failing tests. If something fails, log it in BUGS.md, send it to root-cause-debugger, and have qa-automation re-run the tests before marking it resolved. After 3 failed fix attempts on one bug, stop and ask chief-architect to revise the plan.
Only change files inside the current folder.
The company operating rules below are binding for every agent. They are PROJECT.md, bundled into this app.

${project}

---

User request:
`;

export interface BuiltRun { command: string; args: string[]; cwd: string; stdin: string; stream: 'claude' | 'text' }

/** Builds the process to start. `agentsFile` is the temp JSON file with the 25 agent definitions (Claude pipeline only). */
export interface ResumeInfo { id: string; resume: boolean }
export function buildRun(s: SessionSettings, p: Provider, task: string, agentsFile: string | null, session?: ResumeInfo, docs: Docs = bundledDocs(), mcp?: McpPlan & { file?: string | null }): BuiltRun {
  const model = s.models[p.id] ?? '';
  const perm = p.permissions.find(m => m.id === (s.perms[p.id] ?? p.permissions[0].id)) ?? p.permissions[0];
  const args = [...p.baseArgs];
  if (model) args.push(...p.modelFlag, model);
  args.push(...perm.args);
  if (p.efforts && p.effortFlag && s.effort) args.push(...p.effortFlag, s.effort);
  if (p.budgetFlag && s.budget.trim()) args.push(...p.budgetFlag, s.budget.trim());
  if (p.supportsAgents && s.pipeline && agentsFile) args.push('--agents', agentsFile);
  if (session && p.id === 'claude') args.push(session.resume ? '--resume' : '--session-id', session.id);
  if (p.supportsAgents) {
    const allow = [...(mcp?.allow ?? []), ...(s.allow ?? [])];
    if (allow.length) args.push('--allowedTools', allow.join(','));
  }
  if (mcp && p.supportsAgents) {
    if (mcp.file) args.push('--mcp-config', mcp.file);
    if (mcp.deny.length) args.push('--disallowedTools', mcp.deny.join(','));
  }
  args.push(...(s.extra[p.id] ?? '').split(/\s+/).filter(Boolean));
  const pipeline = p.supportsAgents && s.pipeline && !session?.resume;
  return { command: (s.commands[p.id] || p.command).trim(), args, cwd: s.folder, stdin: pipeline ? orchestrator(docs.project, mcp ? mcpOrchestratorNote(mcp) : '') + task : (session?.resume && p.supportsAgents && s.pipeline ? ONLY_NEEDED + '\n' + BUG_RULES + '\nKeep every message to the user to one or two sentences.\n\nUser request:\n' : '') + task, stream: p.stream };
}

// ---- the documents the agents work under -------------------------------------------------------------
// They ship inside the app (Tauri resources: PROJECT.md and src/seisenRules/, copied by `npm run sync:rules`) and the Rust backend
// reads them (command read_rules). A copy is also bundled into the JS as a fallback for running in a plain browser.
export interface Docs { project: string; rules: [string, string][] }
const seisenFiles = import.meta.glob('./seisenRules/*.md', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
export const bundledDocs = (): Docs => ({ project: projectMd, rules: Object.entries(seisenFiles).map(([p, t]) => [p.split('/').pop()!, t] as [string, string]) });
export async function loadDocs(inTauri: boolean): Promise<Docs> {
  if (inTauri) {
    try { const { invoke } = await import('@tauri-apps/api/core'); const d = await invoke<Docs>('read_rules'); if (d.project && d.rules.length) return d; } catch { /* fall back to the bundled copy */ }
  }
  return bundledDocs();
}
const seisenRulesFor = (slug: string, docs: Docs): string => {
  const wanted = (seisenMap as Record<string, string[]>)[slug]; if (!wanted) return '';
  const all = docs.rules.filter(([n]) => n !== 'AGENTS.md').sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true }));
  return all.filter(([n]) => wanted.includes('*') || wanted.includes(n.split('_')[0])).map(([, t]) => t.trim()).join('\n\n');
};
export const agentsJson = (docs: Docs = bundledDocs(), mcp?: McpPlan) => {
  const out: Record<string, { description: string; prompt: string }> = {};
  for (const [slug, d] of Object.entries(agentDefs as Record<string, { description: string; prompt: string }>)) {
    const rules = seisenRulesFor(slug, docs);
    const note = mcp ? mcpAgentNote(slug, mcp) : '';
    out[slug] = rules || note ? { ...d, prompt: d.prompt + (rules ? '\n\n# SEISEN HUB RULES (binding, verbatim from the project)\n\n' + rules : '') + (note ? '\n\n' + note : '') } : d;
  }
  return JSON.stringify(out);
};
