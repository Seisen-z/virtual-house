import mcpMap from './mcpMap.json';

export type McpState = 'off' | 'ask' | 'allow';
export interface McpCustom { name: string; command: string; args: string; url: string }
export interface McpSettings { state: Record<string, McpState>; custom: McpCustom[] }
export interface McpServer { name: string; target: string; ok: boolean; custom?: boolean }

export const defaultMcp = (): McpSettings => ({ state: {}, custom: [] });
export const stateOf = (m: McpSettings, name: string): McpState => m.state[name] ?? 'ask';
/** Tool-name prefix the CLI gives a server: mcp__<name with odd characters turned into _>. */
export const toolPrefix = (name: string) => 'mcp__' + name.replace(/[^A-Za-z0-9_-]/g, '_');

/** Parses the output of `claude mcp list`. */
export function parseMcpList(text: string): McpServer[] {
  const out: McpServer[] = [];
  for (const raw of text.split('\n')) {
    const m = raw.trim().match(/^(.+?): (.+) - (.*)$/);
    if (!m) continue;
    out.push({ name: m[1].trim(), target: m[2].trim(), ok: /✔|connected/i.test(m[3]) && !/✗|fail/i.test(m[3]) });
  }
  return out;
}

export const allServers = (listed: McpServer[], m: McpSettings): McpServer[] => [
  ...listed.filter(s => !m.custom.some(c => c.name === s.name)),
  ...m.custom.map(c => ({ name: c.name, target: c.url || `${c.command} ${c.args}`.trim(), ok: true, custom: true })),
];

export interface McpPlan {
  configJson: string | null;   // servers added in this app, passed with --mcp-config
  allow: string[];             // tools that run without asking
  deny: string[];              // servers switched off
  active: McpServer[];         // servers the agents may use (ask or allow)
}

export function mcpPlan(m: McpSettings, servers: McpServer[]): McpPlan {
  const list = allServers(servers, m);
  const cfg: Record<string, unknown> = {};
  for (const c of m.custom) {
    if (stateOf(m, c.name) === 'off') continue;
    cfg[c.name] = c.url ? { type: 'http', url: c.url } : { command: c.command, args: c.args.split(/\s+/).filter(Boolean) };
  }
  return {
    configJson: Object.keys(cfg).length ? JSON.stringify({ mcpServers: cfg }) : null,
    allow: list.filter(s => stateOf(m, s.name) === 'allow').map(s => toolPrefix(s.name)),
    deny: list.filter(s => stateOf(m, s.name) === 'off' && !s.custom).map(s => toolPrefix(s.name)),
    active: list.filter(s => stateOf(m, s.name) !== 'off'),
  };
}

const ownersOf = (name: string): string[] => (mcpMap as Record<string, string[]>)[name] ?? [];

/** Added to one agent's prompt: the MCP servers that agent is meant to use. */
export function mcpAgentNote(slug: string, plan: McpPlan): string {
  const mine = plan.active.filter(s => ownersOf(s.name).includes(slug));
  if (!mine.length) return '';
  return '# MCP TOOLS FOR YOUR ROLE\n\n' + mine.map(s => `- ${s.name}: call its tools (names start with ${toolPrefix(s.name)}__). Use them for the real work of your role instead of guessing.`).join('\n');
}

/** Added to the orchestrator: which servers exist and which agent owns them. */
export function mcpOrchestratorNote(plan: McpPlan): string {
  if (!plan.active.length) return '';
  const lines = plan.active.map(s => {
    const o = ownersOf(s.name);
    return `- ${s.name} (tools ${toolPrefix(s.name)}__*): ${o.length ? 'delegate work that needs it to ' + o.join(', ') : 'any agent may use it when the task needs it'}`;
  });
  return `MCP servers connected for this session. Route work that needs one to its owner agent, so every agent does its own part:\n${lines.join('\n')}\n`;
}
