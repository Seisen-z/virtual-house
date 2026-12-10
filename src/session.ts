// Session settings (saved locally) and the logic that turns them into a command line for the chosen provider.
import { type McpSettings, type McpPlan, defaultMcp, mcpAgentNote, mcpOrchestratorNote } from './mcp';
import { PROVIDERS, customProvider, type Provider } from './providers';
import agentDefs from './agentDefs.json';
import seisenMap from './seisenMap.json';
import projectMd from './PROJECT.md?raw';   // bundled at build time: dev and production builds both carry the exact file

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
  prodUrl?: string;                    // live production site the Auto mode also audits (read-only)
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

const ROLE_RULE = `You are the orchestrator. You never edit project files yourself: you only delegate, one agent at a time. Every delegation is a scoped task brief: the goal, the input files, the ONE artifact to produce, and "do not touch anything else". Subagents cannot call other agents; you run the next one after each reports back. After each agent, check it only changed files in its area (git diff --stat) and re-delegate if not.`;

const CHAT_RULE = `This message is a normal conversation (a question, an explanation request or small talk). Answer it directly in plain text, like a chat with Claude. Do NOT call any agent, do NOT edit or create files, do NOT run commands, and do NOT start any work. Read a file only if the answer truly needs it. Keep it short. If the user wants work done, they will ask for it.`;

const ACTION = /\b(fix|build|create|add|implement|make|change|update|write|remove|delete|run|install|refactor|rename|move|deploy|generate|design|test|debug|edit|set ?up|connect|integrate|optimi[sz]e|redesign|migrate|publish|commit|push|continue|proceed|go ahead|do it|start|finish|apply)\b/i;
const ONLY_ASK = /\b(only asking|asking only|just asking|im asking only|i'?m asking only|just (tell|explain|answer)|no need to (do|change|edit|fix)|don'?t (do|change|edit|fix) anything|without (changing|editing|doing))\b/i;
const QUESTION = /^\s*(what|why|how|when|where|who|which|is|are|do|does|did|can|could|would|should|will|explain|tell me|show me|give me|describe|hi|hello|hey|thanks|thank you|ok|okay|no\b|yes\b)\b/i;
/** True when the message is plain conversation, so it must be answered directly and never start the agent pipeline. */
export function isChat(task: string): boolean {
  const t = task.trim(); if (!t) return false;
  if (ONLY_ASK.test(t)) return true;
  if (ACTION.test(t) && !/^\s*(what|why|how|can you (tell|explain|give|show)|give me|tell me|explain)\b/i.test(t)) return false;
  return t.endsWith('?') || QUESTION.test(t) || t.length < 40;
}

/** Auto mode: the user is away. The agents find the problems of the site themselves, fix them, improve it and report. */
export const autopilotTask = (focus: string, prodUrl = '') => `AUTOPILOT. The user is away and will not answer questions: make sensible decisions yourself. Goal: check this website/app in the current folder end to end, fix what is wrong, then improve it.
1. exploratory-qa: start the app (npm run dev or the project's own start/preview script), and check build, type and lint errors, console errors, broken pages and links, and visible UI problems. Write every finding to BUGS.md with its category and severity.
2. Fix the findings one at a time, most severe first, routing each to the right specialist. After each fix qa-automation re-tests it. After 3 failed attempts on one bug, log it and move on.
3. Then improve the top few things only: UX and design, accessibility, performance, mobile. Each through the matching specialist.
${prodUrl.trim() ? `PRODUCTION: also audit the live site ${prodUrl.trim()} read-only (WebFetch, or curl for status and headers). Check that its pages load, status codes, redirects, HTTPS and security headers, broken links and images, SEO basics, load weight, and whether it differs from the local version. Put production findings in BUGS.md under a 'Production' heading and fix their causes in the local code. NEVER deploy, publish or change anything on the live site, never send forms or log in there: only read it.\n` : ''}4. Finish by writing AUTOPILOT_REPORT.md: what was wrong, what was fixed, what was improved, what is still open. Do not commit or push, do not delete user data, only change files inside this folder.${focus.trim() ? '\nFocus on: ' + focus.trim() : ''}`;

const orchestrator = (project: string, mcp = '') => `You are the orchestrator of a 25-agent software company. The custom subagents available to you are: ${Object.keys(agentDefs).join(', ')}.
The full pipeline order below applies only to a brand-new project. Delegate one agent at a time with the Agent/Task tool, in this order, skipping every agent that is not needed: ceo, product-manager, business-analyst, ux-researcher, ui-designer, ui-prototyper, design-system-a11y, ux-writer, chief-architect, database-engineer, backend-developer, integration-specialist, frontend-developer, performance-engineer, mobile-specialist, qa-automation, exploratory-qa, root-cause-debugger, code-reviewer, security-auditor, code-simplifier, technical-writer, release-manager, devops-engineer, sre.
Roblox script tasks (writing, fixing or testing a script in the Seisen Hub Scripts folder, using the executor) are NOT handled by the 25-agent pipeline: use only the Scripting Lab, in this order: game-inspector, script-engineer, script-tester-publisher. Obfuscating and pushing happens only when the user explicitly asks for it.
${ROLE_RULE}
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
  const chat = p.supportsAgents && isChat(task);
  if (p.supportsAgents && s.pipeline && agentsFile && !chat) args.push('--agents', agentsFile);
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
  const pipeline = p.supportsAgents && s.pipeline && !session?.resume && !chat;
  return { command: (s.commands[p.id] || p.command).trim(), args, cwd: s.folder, stdin: chat ? CHAT_RULE + '\n\nUser message:\n' + task : pipeline ? orchestrator(docs.project, mcp ? mcpOrchestratorNote(mcp) : '') + task : (session?.resume && p.supportsAgents && s.pipeline ? ROLE_RULE + '\n' + ONLY_NEEDED + '\n' + BUG_RULES + '\nKeep every message to the user to one or two sentences.\n\nUser request:\n' : '') + task, stream: p.stream };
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
