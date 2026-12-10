// Provider definitions: how to start each coding-agent CLI, what its models / permission modes / login commands are.
// Claude Code is verified against `claude --help` (v2.1.x). The others are PRESETS (those CLIs are not installed on the dev machine):
// every field is editable in the Session panel and saved, and custom providers can be added.
export interface PermissionMode { id: string; label: string; hint: string; args: string[]; danger?: boolean }
export interface Provider {
  id: string;
  name: string;
  verified: boolean;
  command: string;
  versionArgs: string[];
  authArgs?: string[];
  loginArgs?: string[];
  models: { id: string; label: string }[];      // id '' = CLI default
  modelFlag: string[];                            // e.g. ['--model'] (the model id is appended)
  permissions: PermissionMode[];
  efforts?: string[];                             // Claude only
  effortFlag?: string[];
  baseArgs: string[];                             // always passed (non-interactive / machine-readable output)
  budgetFlag?: string[];                          // optional spend cap
  stream: 'claude' | 'text';                      // how stdout is parsed
  supportsAgents: boolean;                        // can run the 25-agent pipeline
  note?: string;
}

export const PROVIDERS: Provider[] = [
  {
    id: 'claude', name: 'Claude Code', verified: true, command: 'claude',
    versionArgs: ['--version'], authArgs: ['auth', 'status'], loginArgs: ['auth', 'login'],
    models: [{ id: '', label: 'Default (account model)' }, { id: 'claude-fable-5-2', label: 'Fable 5.2' }, { id: 'claude-opus-5-5', label: 'Opus 5.5' }, { id: 'claude-sonnet-5-5', label: 'Sonnet 5.5' }, { id: 'claude-haiku-5-5', label: 'Haiku 5.5' }],
    modelFlag: ['--model'],
    permissions: [
      { id: 'manual', label: 'Manual', hint: 'Asks before edits and most commands. In a headless run, unapproved actions are denied and reported.', args: ['--permission-mode', 'manual'] },
      { id: 'acceptEdits', label: 'Accept edits', hint: 'Edits and deletes project files without asking.', args: ['--permission-mode', 'acceptEdits'] },
      { id: 'plan', label: 'Plan', hint: 'Explores and presents a plan before editing.', args: ['--permission-mode', 'plan'] },
      { id: 'auto', label: 'Auto', hint: 'Runs what it judges lower-risk, blocks the rest, rarely asks.', args: ['--permission-mode', 'auto'] },
      { id: 'dontAsk', label: "Don't ask", hint: 'Never asks; only pre-approved tools run.', args: ['--permission-mode', 'dontAsk'] },
      { id: 'bypassPermissions', label: 'Bypass everything', hint: 'No permission checks at all. Dangerous.', args: ['--permission-mode', 'bypassPermissions'], danger: true },
    ],
    efforts: ['low', 'medium', 'high', 'xhigh', 'max'], effortFlag: ['--effort'],
    baseArgs: ['-p', '--output-format', 'stream-json', '--verbose'],
    budgetFlag: ['--max-budget-usd'],
    stream: 'claude', supportsAgents: true,
  },
  {
    id: 'codex', name: 'Codex CLI', verified: false, command: 'codex',
    versionArgs: ['--version'], authArgs: ['login', 'status'], loginArgs: ['login'],
    models: [{ id: '', label: 'Default' }, { id: 'gpt-5', label: 'gpt-5' }, { id: 'gpt-5-codex', label: 'gpt-5-codex' }],
    modelFlag: ['-m'],
    permissions: [
      { id: 'manual', label: 'Manual', hint: 'Asks before running untrusted commands.', args: ['-a', 'untrusted'] },
      { id: 'plan', label: 'Read-only', hint: 'Read-only sandbox.', args: ['--sandbox', 'read-only'] },
      { id: 'acceptEdits', label: 'Accept edits', hint: 'Workspace-write sandbox, asks when needed.', args: ['--sandbox', 'workspace-write', '-a', 'on-request'] },
      { id: 'auto', label: 'Auto', hint: 'Low-friction automatic mode.', args: ['--full-auto'] },
      { id: 'bypass', label: 'Bypass everything', hint: 'No sandbox, no approvals. Dangerous.', args: ['--dangerously-bypass-approvals-and-sandbox'], danger: true },
    ],
    baseArgs: ['exec', '--json', '-'], stream: 'text', supportsAgents: false,
    note: 'Preset not verified on this machine: check the flags with `codex exec --help` and edit below if they differ.',
  },
  {
    id: 'qwen', name: 'Qwen Code', verified: false, command: 'qwen',
    versionArgs: ['--version'],
    models: [{ id: '', label: 'Default' }, { id: 'qwen3-coder-plus', label: 'qwen3-coder-plus' }],
    modelFlag: ['--model'],
    permissions: [
      { id: 'manual', label: 'Manual', hint: 'Asks for approval.', args: ['--approval-mode', 'default'] },
      { id: 'plan', label: 'Plan', hint: 'Plan only.', args: ['--approval-mode', 'plan'] },
      { id: 'acceptEdits', label: 'Accept edits', hint: 'Auto-approves edits.', args: ['--approval-mode', 'auto-edit'] },
      { id: 'bypass', label: 'YOLO', hint: 'Approves everything. Dangerous.', args: ['--approval-mode', 'yolo'], danger: true },
    ],
    baseArgs: [], stream: 'text', supportsAgents: false,
    note: 'Preset not verified on this machine: edit the command / flags below to match your install.',
  },
  {
    id: 'kimi', name: 'Kimi CLI', verified: false, command: 'kimi',
    versionArgs: ['--version'],
    models: [{ id: '', label: 'Default' }],
    modelFlag: ['--model'],
    permissions: [
      { id: 'manual', label: 'Manual', hint: 'Asks for approval.', args: [] },
      { id: 'bypass', label: 'Auto-approve', hint: 'Approves everything. Dangerous.', args: ['--yolo'], danger: true },
    ],
    baseArgs: ['--print'], stream: 'text', supportsAgents: false,
    note: 'Preset not verified on this machine: edit the command / flags below to match your install.',
  },
];

export const customProvider = (id: string, name: string, command: string, baseArgs: string[]): Provider => ({
  id, name, verified: false, command, versionArgs: ['--version'], models: [{ id: '', label: 'Default' }], modelFlag: ['--model'],
  permissions: [{ id: 'manual', label: 'Default', hint: 'Whatever the CLI does by default.', args: [] }], baseArgs, stream: 'text', supportsAgents: false,
  note: 'Custom provider: set the command, the always-on arguments and the model flag.',
});
