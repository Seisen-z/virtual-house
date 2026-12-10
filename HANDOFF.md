# Handoff: Virtual Office (agent office)

## What this is
A desktop app that shows an animated pixel-art office where **AI agents** (not the user) are the characters:
they sit at desks and work on tasks, walk to the pantry / lounge / arcade for breaks, and raise a hand when they need approval.
Inspired by https://github.com/marmottajr/habblaud (MIT). The user wants their own version, not a fork.

## Stack
Tauri 2 + React 19 + TypeScript + Vite. Canvas rendering. Dev port is **1430** (1420 is used by another project, Kitsu).
`npm run dev` = browser only. `npm run tauri dev` = desktop window (needs Rust + MSVC, both installed).

## Layout
- `src/art/` : procedural pixel-art engine **copied from Habblaud (MIT)**: characters (14 poses), 50 furniture kinds, floors, walls,
  animated screens, icons. Contract in `src/art/api.ts`. Licence: `third_party/LICENSE-habblaud.txt` (keep it).
- `src/shared/` : tiny helpers the art needs (appearance generator, hash, i18n stub).
- `src/world/layout.ts` : OUR building: 6 phase rooms (Discovery, Design, Architecture & Data, Engineering, Quality & Security, Release & Docs) + a shared hall (kitchenette, sofas, arcade, ping-pong). 25 desks, one per playbook agent, in pipeline order (desk i = agent i+1). Edit this to redesign the office.
- `src/world/sim.ts` : OUR agent simulation. 25 agents = roles in `AGENT_PLAYBOOK.md` (`ROLES`: role, title, stage, output artifact, subagent slug, task lines). Work items (`Ticket`) flow through the pipeline: an agent works, then WALKS the output document to the next agent's desk (speech bubbles both ways, `feed` log). QA/OQ/Reviewer/Security sometimes find bugs -> Debugger -> QA re-test -> RESOLVED, with the 3-strike circuit breaker escalating to the Architect (Bounce-Back Rules). UI change requests follow the UI/UX Change Request Protocol route with a user sign-off (click the agent). Two modes: `sim` and `live`.
- `src/world/render.ts` : OUR renderer (cached static layer + depth-sorted furniture/agents + screen-space labels, pan/zoom/click).
- `src/live.ts` : receives Rust `claude-activity` events and maps each to an agent (by `subagent_type` slug, else by file type, labelled "mapped by file type").
- `src-tauri/src/lib.rs` : Rust watcher. `start_watch` tails new lines of `~/.claude/projects/**/*.jsonl` (history is not replayed) and emits one event per tool call. Local only.
- `.claude/agents/*.md` : the 25 real subagents generated from the playbook (names = `slug` in sim.ts). Calling them via the Task/Agent tool makes the matching office agent work.
- `src/App.tsx`, `src/styles.css` : sidebar (mode switch, New idea, UI change), canvas, Activity feed.
- `legacy/` : the first vanilla-JS prototype (tile editor). Superseded; safe to delete.

## Debug URL params (browser dev)
`?zoom=4&x=29&y=9` zoom on a tile. `?ff=60` fast-forward the simulation 60 s.

## Not done yet (suggested order)
1. Live mode is built but needs real-world tuning: transcript format of future Claude Code versions, sub-agent (sidechain) attribution, Codex/other sources.
2. Own art: change palettes/furniture in `src/art/*`, per-agent appearance editor.
3. Day/night lighting, sounds, click-to-inspect panel, per-project rooms.
4. Window icons/branding in `src-tauri/icons` are still Tauri defaults. git is not initialised (Bounce-Back rule 5 needs it).

## Status
- Browser (`npm run dev`) verified by screenshots: all 25 agents render in their rooms, walk to break spots, return, and raise a hand.
- Desktop (`npm run tauri dev`): crate renamed to `virtual-office`; Rust watcher added.
- Sim test: 15 simulated minutes, all 25 agents reach break spots and return, no NaN positions.

## Gotchas
- Doorway aisles: each room keeps its two east columns (x0+8, x0+9) and row y0+1 free; hall columns 11-12, 22-23, 33-34 at rows 12 and 16 are the doorways. Do not put furniture there or agents get trapped.
- Wall-mounted furniture `y` = first FLOOR row of the room; floor furniture `y` = top tile of footprint.
- Desks are 2 tiles wide; chairs get `dx: 8` so the person sits under the monitor. A desk must be pushed immediately before its chair (render.ts relies on `chair index - 1`).
- Pathfinding treats seat tiles as non-walkable unless they are the destination.

## Agent playbook rules
- **`PROJECT.md` is the master operating document** (evidence-first rules, task lifecycle and statuses, handoff format, quality gates, UI contract, orchestrator requirements). It is imported into the bundle (`import projectMd from '../PROJECT.md?raw'` in `src/session.ts`), so production builds carry it, and every 25-agent pipeline run sends the full text as part of the orchestrator prompt (not repeated on `--resume`). Edit the file and rebuild; there is no second copy to keep in step.
- The 25-agent roster, pipeline and the Bounce-Back (failure recovery) rules, plus the UI/UX Change Request Protocol, live in `AGENT_PLAYBOOK.md`.
- Fixes made while writing it: the pipeline step 4 now points to #18 (it said #19), and the garbled #19-#25 formatting from the paste was restored.

## 🚨 Mistake & Failure Recovery Protocol (Bounce-Back Rules)

When any agent detects a broken build, failing test, spec mismatch, or security flaw:

1. **Never Push Forward Broken Code:** Do not advance to the next phase if tests or builds fail.
2. **Log the Failure (`BUGS.md`):** The agent that caught the mistake (`#16 QA`, `#17 OQ`, `#19 Reviewer`, or `#20 Security`) must append an entry to `BUGS.md` containing:
   - **Found By:** Agent ID & Name
   - **Assigned To:** `#18 Root-Cause Debugger` (or original Developer)
   - **Symptom & Logs:** Exact error message, terminal output, or UI mismatch
   - **Reproduction Steps:** How to trigger the failure
3. **Triage & Patch (`#18 Root-Cause Debugger`):**
   - `#18 Debugger` investigates the root cause first before editing files.
   - For isolated bugs, `#18 Debugger` applies the minimal fix directly.
   - For missing features or architectural mismatches, `#18 Debugger` writes a **Root-Cause Brief** and bounces the ticket back to `#11 Backend Dev` or `#13 Frontend Dev`.
4. **Mandatory Re-Test:** After any fix, `#16 QA Automation` must re-run the test suite before marking the ticket `RESOLVED` in `BUGS.md`.
5. **The 3-Strike Circuit Breaker:** If a single bug fails **3 fix attempts**, stop immediately. Run `git checkout` to restore the last passing state and escalate to `#09 Chief Architect` (or the human user) to revise `ARCHITECTURE.md` or `SPEC.md`.

## 🎨 UI / UX Change Request Protocol (Mid-Project Edits)

When the user requests a visual, layout, or user-flow change after Phase 2:

1. **Log the Change (`CHANGE_REQUEST.md`):** Record the exact UI/UX change requested by the user.
2. **Fast-Track Design Update (Phase 2 Mini-Loop):**
   - If the **user flow or layout structure** changes: Run `#04 UX Researcher` (`WIREFRAMES.md`) ──► `#05 UI Designer` (`DESIGN.md`).
   - If **only colors, fonts, or styling** change: Start directly at `#05 UI Designer` (`DESIGN.md`).
   - Run `#06 UI Prototyper` to update `ui-sample/index.html` and pause for quick user visual sign-off.
   - Run `#07 Design System & A11y` and `#08 UX Writer` (`COPY.md`) if new components or text are added.
3. **Check Backend Impact:**
   - If the UI change only affects visuals/layout, **skip Phase 3 and `#11 Backend Dev`**.
   - If the UI needs new data fields or endpoints, route through `#09 Chief Architect` ──► `#11 Backend Dev` first.
4. **Implement & Re-Verify:**
   - `#13 Frontend Dev` applies the updated `DESIGN.md` to the production components.
   - `#15 Mobile Specialist` verifies responsive breakpoints and touch targets.
   - `#16 QA Automation` & `#17 Exploratory QA ("OQ")` verify all interactive states and existing tests still pass.

## Session panel (real agent runs)

Toolbar → **Session…** runs a real CLI in a folder you pick, and the office shows it live.

- Files: `src/providers.ts` (presets), `src/session.ts` (settings in localStorage `vo_session`, `buildRun()`), `src/SessionPanel.tsx` (UI), `src-tauri/src/lib.rs` (`run_session`, `stop_session`, `provider_status`, `provider_login`, `write_agents_file`).
- **Login is delegated** to the CLI (`claude auth login/status`). The app never sees passwords or tokens.
- Folder via Browse (Tauri dialog plugin). Model, permission mode, effort, max budget, extra args are all editable; "+ Custom" adds any other CLI.
- **Claude Code preset is verified** (CLI 2.1.332): `-p --output-format stream-json --verbose`, `--permission-mode manual|acceptEdits|plan|auto|dontAsk|bypassPermissions`, `--effort low..max`, `--model`, `--max-budget-usd`, `--agents <file>`.
- **Codex / Qwen / Kimi presets are UNVERIFIED** (CLIs not installed here). Check flags with `<cli> --help` and edit in the panel.
- "Run the 25-agent pipeline" passes `src/agentDefs.json` via `--agents` and prepends an orchestrator prompt.
- Headless `-p` cannot prompt: in Manual mode unapproved actions are denied and reported; the app raises a hand on the mapped agent ("Needs your approval"). Re-run with a looser mode.
- Each trivial headless Claude call costs about $0.08.
- Debug: `?session=1` opens the panel in the browser build (run/login need the desktop app).

## Scripting Lab (agents 26-28, phase 7)
- Three extra agents for the user's Roblox project at `D:\Seisen Hub` (rules in its `AGENTS.md` + `Rules/`, executor bridge `roblox-mcp` in its `.mcp.json`): `game-inspector` → `script-engineer` → `script-tester-publisher`. Definitions: `.claude/agents/*.md`, `src/agentDefs.json`, `AGENT_PLAYBOOK.md` (Scripting Lab section), note in `PROJECT.md` section 32.
- In the office: a detached lab cabin in the north garden (`ROOMS[6]` in `src/world/layout.ts`, walled off in the walk grid), ticket kind `script` (route Inspector → Scripter → Tester), toolbar button "+ Script".
- To use them for real: choose `D:\Seisen Hub` as the session folder and ask for a script task; the orchestrator prompt routes Roblox script work to the lab only. The executor MCP server must be running and a Roblox client connected, or the agents report that and stop.
- Obfuscate/publish and the Discord-monitor step only run when the user explicitly asks (Rule 39B/39C). The agents never print `.env` values.
- Not run end to end yet: no live session was started against Seisen Hub, and the MCP bridge was not started.

## Session panel update
- Rust `read_rules` reads `PROJECT.md` and `seisenRules/*.md` from the bundled resources (`tauri.conf.json` `bundle.resources`); the frontend falls back to the copy bundled in the JS.
- Stop now runs `taskkill /T /F` on Windows (kills the CLI's whole process tree) and the UI force-clears after 3 s.
- You can type and send while a run is active: the message is queued and sent as a resumed turn when the run exits.
- Live per-agent lines (`NN Role  Tool detail`) appear in the conversation. Long agent replies are clamped with "Show more".
- Bug routing (`BUG_RULES` in `src/session.ts`): every bug goes to exploratory-qa first, then to the specialist for its category, then qa-automation and code-reviewer. It is also added on resumed turns.
