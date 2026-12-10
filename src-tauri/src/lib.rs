// Backend for Virtual Office.
//  1. Watches Claude Code transcripts (~/.claude/projects/**/*.jsonl) and emits one `claude-activity` event per tool call.
//  2. Runs coding-agent CLI sessions (Claude Code, Codex, Qwen, Kimi, custom) in a folder the user picked, streaming their output.
// Everything stays on this machine: events go only to the app's own window. No credentials are read or stored here;
// logging in is delegated to each CLI's own login command.
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    fs::File,
    io::{BufRead, BufReader, Read, Seek, SeekFrom, Write},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        mpsc, Mutex, OnceLock,
    },
    thread,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri::{AppHandle, Emitter, Manager};

static STARTED: AtomicBool = AtomicBool::new(false);
static NEXT_ID: AtomicU64 = AtomicU64::new(1);
static SESSIONS: OnceLock<Mutex<HashMap<u64, Child>>> = OnceLock::new();
fn sessions() -> &'static Mutex<HashMap<u64, Child>> { SESSIONS.get_or_init(|| Mutex::new(HashMap::new())) }

#[derive(Serialize, Clone)]
struct Activity {
    session: String,
    project: String,
    sidechain: bool,
    tool: String,
    subagent: Option<String>,
    detail: String,
    path: Option<String>,
    ts: u64,
    source: &'static str, // "transcript" (file watcher) or "stdout" (a session started from this app)
}

fn base_name(p: &str) -> String { p.rsplit(['/', '\\']).next().unwrap_or(p).to_string() }

fn short(s: &str, n: usize) -> String {
    let one_line: String = s.split_whitespace().collect::<Vec<_>>().join(" ");
    if one_line.chars().count() > n { format!("{}…", one_line.chars().take(n).collect::<String>()) } else { one_line }
}

/// Turns one Claude Code JSON line (transcript or stream-json) into tool-call events.
/// `task_map` remembers which subagent type each Task/Agent call started, so calls made inside that subagent can be attributed.
fn parse_line(line: &[u8], out: &mut Vec<Activity>, mut task_map: Option<&mut HashMap<String, String>>, source: &'static str, fallback_project: &str) {
    let Ok(v) = serde_json::from_slice::<Value>(line) else { return };
    if v["type"] != "assistant" { return; }
    let Some(items) = v["message"]["content"].as_array() else { return };
    let project = v["cwd"].as_str().map(base_name).unwrap_or_else(|| fallback_project.to_string());
    let session = v["sessionId"].as_str().or_else(|| v["session_id"].as_str()).unwrap_or("").to_string();
    let parent = v["parent_tool_use_id"].as_str().map(String::from);
    let sidechain = v["isSidechain"].as_bool().unwrap_or(false) || parent.is_some();
    let inherited = parent.as_ref().and_then(|p| task_map.as_ref().and_then(|m| m.get(p).cloned()));
    let ts = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0);
    for it in items {
        if it["type"] != "tool_use" { continue; }
        let tool = it["name"].as_str().unwrap_or("?").to_string();
        let input = &it["input"];
        let path = input["file_path"].as_str().or_else(|| input["notebook_path"].as_str()).map(String::from);
        let detail = match tool.as_str() {
            "Edit" | "Write" | "MultiEdit" | "Read" | "NotebookEdit" => path.as_deref().map(base_name).unwrap_or_default(),
            "Bash" => short(input["command"].as_str().unwrap_or(""), 70),
            "Grep" | "Glob" => short(input["pattern"].as_str().unwrap_or(""), 50),
            "Task" | "Agent" => short(input["description"].as_str().or_else(|| input["prompt"].as_str()).unwrap_or(""), 70),
            other => other.to_string(),
        };
        let own_sub = input["subagent_type"].as_str().map(String::from);
        if let (Some(m), Some(id), Some(sub)) = (task_map.as_deref_mut(), it["id"].as_str(), own_sub.as_ref()) { m.insert(id.to_string(), sub.clone()); }
        out.push(Activity { session: session.clone(), project: project.clone(), sidechain, tool, subagent: own_sub.or_else(|| inherited.clone()), detail, path, ts, source });
    }
}

// ------------------------------------------------------------------ 1. transcript watcher
fn collect(dir: &Path, depth: u8, out: &mut Vec<(PathBuf, u64)>) {
    let Ok(rd) = std::fs::read_dir(dir) else { return };
    for e in rd.flatten() {
        let p = e.path();
        let Ok(md) = e.metadata() else { continue };
        if md.is_dir() { if depth < 5 { collect(&p, depth + 1, out); } }
        else if p.extension().and_then(|x| x.to_str()) == Some("jsonl") { out.push((p, md.len())); }
    }
}

fn watch(app: AppHandle, root: PathBuf) {
    let mut offsets: HashMap<PathBuf, u64> = HashMap::new();
    let mut task_maps: HashMap<PathBuf, HashMap<String, String>> = HashMap::new();
    let mut first = true; // first pass only records current sizes, so old history is not replayed
    loop {
        let mut files = Vec::new();
        collect(&root, 0, &mut files);
        for (p, len) in files {
            if first { offsets.insert(p, len); continue; }
            let off = offsets.get(&p).copied().unwrap_or(0);
            let off = if len < off { 0 } else { off };
            if len == off { offsets.insert(p, off); continue; }
            let Ok(mut f) = File::open(&p) else { continue };
            if f.seek(SeekFrom::Start(off)).is_err() { continue; }
            let mut buf = Vec::new();
            if f.take(len - off).read_to_end(&mut buf).is_err() { continue; }
            let Some(last_nl) = buf.iter().rposition(|b| *b == b'\n') else { continue }; // wait for a complete line
            let mut events = Vec::new();
            let tm = task_maps.entry(p.clone()).or_default();
            for line in buf[..last_nl].split(|b| *b == b'\n') { if !line.is_empty() { parse_line(line, &mut events, Some(tm), "transcript", "?"); } }
            offsets.insert(p, off + last_nl as u64 + 1);
            for ev in events { let _ = app.emit("claude-activity", ev); }
        }
        first = false;
        thread::sleep(Duration::from_millis(700));
    }
}

#[tauri::command]
fn start_watch(app: AppHandle) -> Result<String, String> {
    let home = std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME")).ok_or("no home directory")?;
    let root = PathBuf::from(home).join(".claude").join("projects");
    if !root.exists() { return Err(format!("{} does not exist (is Claude Code installed?)", root.display())); }
    let shown = root.display().to_string();
    if !STARTED.swap(true, Ordering::SeqCst) { thread::spawn(move || watch(app, root)); }
    Ok(shown)
}

// ------------------------------------------------------------------ 2. sessions
fn make_cmd(command: &str, args: &[String], cwd: &Path, stdin: bool, piped_out: bool) -> Command {
    let mut c = Command::new(command);
    c.args(args).current_dir(cwd)
        .stdin(if stdin { Stdio::piped() } else { Stdio::null() })
        .stdout(if piped_out { Stdio::piped() } else { Stdio::null() })
        .stderr(if piped_out { Stdio::piped() } else { Stdio::null() });
    #[cfg(windows)]
    { use std::os::windows::process::CommandExt; c.creation_flags(0x0800_0000); } // CREATE_NO_WINDOW
    c
}
/// npm installs CLIs as `name.cmd` on Windows; Rust's Command only finds `.exe` by itself.
fn spawn_cmd(command: &str, args: &[String], cwd: &Path, stdin: bool, piped_out: bool) -> std::io::Result<Child> {
    match make_cmd(command, args, cwd, stdin, piped_out).spawn() {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound && cfg!(windows) && !command.contains('.') => make_cmd(&format!("{command}.cmd"), args, cwd, stdin, piped_out).spawn(),
        r => r,
    }
}

/// Arguments come from the UI; refuse anything a shell could interpret, since npm shims run through cmd.exe on Windows.
fn check_arg(a: &str) -> Result<(), String> {
    if a.chars().any(|c| matches!(c, '&' | '|' | '<' | '>' | '^' | '%' | '"' | '\n' | '\r' | '\0' | '`')) { return Err(format!("argument not allowed: {a}")); }
    Ok(())
}
fn check_command(c: &str) -> Result<(), String> {
    if c.is_empty() || !c.chars().all(|ch| ch.is_alphanumeric() || matches!(ch, '-' | '_' | '.' | '/' | '\\' | ':' | ' ')) { return Err(format!("invalid command: {c}")); }
    Ok(())
}

#[derive(Deserialize)]
struct RunOpts { command: String, args: Vec<String>, cwd: String, stdin: Option<String>, stream: String }

#[tauri::command]
fn run_session(app: AppHandle, opts: RunOpts) -> Result<u64, String> {
    check_command(&opts.command)?;
    for a in &opts.args { check_arg(a)?; }
    let cwd = PathBuf::from(&opts.cwd);
    if !cwd.is_dir() { return Err(format!("folder does not exist: {}", opts.cwd)); }
    let mut child = spawn_cmd(&opts.command, &opts.args, &cwd, opts.stdin.is_some(), true).map_err(|e| format!("could not start `{}`: {e}", opts.command))?;
    if let (Some(text), Some(mut si)) = (opts.stdin.clone(), child.stdin.take()) {
        thread::spawn(move || { let _ = si.write_all(text.as_bytes()); }); // dropping closes stdin
    }
    let id = NEXT_ID.fetch_add(1, Ordering::SeqCst);
    let out = child.stdout.take();
    let err = child.stderr.take();
    sessions().lock().unwrap().insert(id, child);
    let project = cwd.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_else(|| "?".into());

    if let Some(err) = err {
        let app2 = app.clone();
        thread::spawn(move || { for l in BufReader::new(err).lines().map_while(Result::ok) { let _ = app2.emit("session-line", json!({ "id": id, "stream": "err", "text": short(&l, 400) })); } });
    }
    let stream = opts.stream.clone();
    thread::spawn(move || {
        let mut task_map: HashMap<String, String> = HashMap::new();
        if let Some(out) = out {
            for l in BufReader::new(out).lines().map_while(Result::ok) {
                if stream == "claude" {
                    let mut evs = Vec::new();
                    parse_line(l.as_bytes(), &mut evs, Some(&mut task_map), "stdout", &project);
                    for e in evs { let _ = app.emit("claude-activity", e); }
                    if let Ok(v) = serde_json::from_str::<Value>(&l) {
                        match v["type"].as_str() {
                            Some("rate_limit_event") => { let _ = app.emit("session-limits", json!({ "id": id, "w": v["rate_limit_info"]["unifiedWindows"] })); }
                            Some("assistant") => if let Some(items) = v["message"]["content"].as_array() {
                                if v["parent_tool_use_id"].is_null() { let u = &v["message"]["usage"]; let used = u["input_tokens"].as_u64().unwrap_or(0) + u["cache_read_input_tokens"].as_u64().unwrap_or(0) + u["cache_creation_input_tokens"].as_u64().unwrap_or(0); if used > 0 { let _ = app.emit("session-ctx", json!({ "id": id, "used": used })); } }
                                for it in items { if it["type"] == "text" { if let Some(t) = it["text"].as_str() { let _ = app.emit("session-line", json!({ "id": id, "stream": "agent", "text": short(t, 500), "parent": v["parent_tool_use_id"] })); } } }
                            },
                            Some("result") => { let _ = app.emit("session-result", json!({
                                "id": id, "isError": v["is_error"], "text": v["result"], "denials": v["permission_denials"], "cost": v["total_cost_usd"], "turns": v["num_turns"], "usage": v["usage"], "window": v["modelUsage"].as_object().and_then(|m| m.values().filter_map(|x| x["contextWindow"].as_u64()).max()),
                            })); }
                            _ => {}
                        }
                    }
                } else {
                    let _ = app.emit("session-line", json!({ "id": id, "stream": "out", "text": short(&l, 500) }));
                }
            }
        }
        let code = sessions().lock().unwrap().remove(&id).and_then(|mut c| c.wait().ok()).and_then(|s| s.code());
        let _ = app.emit("session-exit", json!({ "id": id, "code": code }));
    });
    Ok(id)
}

#[tauri::command]
fn stop_session(id: u64) -> Result<(), String> {
    if let Some(c) = sessions().lock().unwrap().get_mut(&id) {
        #[cfg(windows)]
        {
            // kill the whole tree: the CLI is often a .cmd/node wrapper whose child would survive a plain kill
            let mut t = Command::new("taskkill");
            t.args(["/PID", &c.id().to_string(), "/T", "/F"]).stdout(Stdio::null()).stderr(Stdio::null());
            { use std::os::windows::process::CommandExt; t.creation_flags(0x0800_0000); }
            let _ = t.status();
        }
        let _ = c.kill();
    }
    Ok(())
}

#[derive(Serialize)]
struct Status { installed: bool, version: String, auth: String }

fn capture(command: &str, args: &[String], secs: u64) -> Result<String, String> {
    check_command(command)?;
    for a in args { check_arg(a)?; }
    let home = std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME")).map(PathBuf::from).unwrap_or_else(|| PathBuf::from("."));
    let child = spawn_cmd(command, args, &home, false, true).map_err(|e| e.to_string())?;
    let (tx, rx) = mpsc::channel();
    thread::spawn(move || { let _ = tx.send(child.wait_with_output()); });
    match rx.recv_timeout(Duration::from_secs(secs)) {
        Ok(Ok(o)) => Ok(format!("{}{}", String::from_utf8_lossy(&o.stdout), String::from_utf8_lossy(&o.stderr)).trim().to_string()),
        Ok(Err(e)) => Err(e.to_string()),
        Err(_) => Err("timed out".into()),
    }
}

#[tauri::command]
async fn provider_status(command: String, version_args: Vec<String>, auth_args: Option<Vec<String>>) -> Status {
    // blocking CLI calls must not run on the UI thread
    tauri::async_runtime::spawn_blocking(move || provider_status_sync(command, version_args, auth_args)).await.unwrap_or(Status { installed: false, version: String::new(), auth: String::new() })
}
fn provider_status_sync(command: String, version_args: Vec<String>, auth_args: Option<Vec<String>>) -> Status {
    match capture(&command, &version_args, 10) {
        Err(_) => Status { installed: false, version: String::new(), auth: String::new() },
        Ok(v) => {
            let auth = auth_args.map(|a| capture(&command, &a, 15).unwrap_or_else(|e| format!("could not check: {e}"))).unwrap_or_default();
            Status { installed: true, version: short(&v, 80), auth: short(&auth, 300) }
        }
    }
}

/// Starts the CLI's own login flow (it opens the browser). The app never sees credentials.
#[tauri::command]
fn provider_login(command: String, args: Vec<String>) -> Result<(), String> {
    check_command(&command)?;
    for a in &args { check_arg(a)?; }
    let home = std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME")).map(PathBuf::from).unwrap_or_else(|| PathBuf::from("."));
    spawn_cmd(&command, &args, &home, false, false).map(|_| ()).map_err(|e| format!("could not start `{command}`: {e}"))
}

/// Writes the custom-agents JSON to a temp file so it can be passed with `--agents <file>` (no shell quoting involved).
#[derive(Serialize)]
struct Docs { project: String, rules: Vec<(String, String)> }

/// The company rules (PROJECT.md) and the Seisen Hub rules are shipped inside the app as resources; the backend reads them from there.
#[tauri::command]
fn read_rules(app: AppHandle) -> Result<Docs, String> {
    let dir = app.path().resource_dir().map_err(|e| e.to_string())?;
    let project = std::fs::read_to_string(dir.join("PROJECT.md")).map_err(|e| format!("PROJECT.md: {e}"))?;
    let mut rules = Vec::new();
    for ent in std::fs::read_dir(dir.join("seisenRules")).map_err(|e| format!("seisenRules: {e}"))?.flatten() {
        let p = ent.path();
        if p.extension().map_or(false, |x| x == "md") {
            if let (Some(n), Ok(t)) = (p.file_name(), std::fs::read_to_string(&p)) { rules.push((n.to_string_lossy().to_string(), t)); }
        }
    }
    Ok(Docs { project, rules })
}

/// `claude mcp list`: the servers the CLI knows about, with their connection status.
#[tauri::command]
async fn list_mcp(command: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || capture(&command, &["mcp".to_string(), "list".to_string()], 60)).await.map_err(|e| e.to_string())?
}

static PREVIEW: OnceLock<Mutex<Option<Child>>> = OnceLock::new();
fn preview() -> &'static Mutex<Option<Child>> { PREVIEW.get_or_init(|| Mutex::new(None)) }

fn strip_ansi(s: &str) -> String {
    let mut o = String::new(); let mut it = s.chars().peekable();
    while let Some(c) = it.next() {
        if c == '\u{1b}' { if it.peek() == Some(&'[') { it.next(); for d in it.by_ref() { if d.is_ascii_alphabetic() { break; } } } } else { o.push(c); }
    }
    o
}

fn find_url(line: &str) -> Option<String> {
    let l = strip_ansi(line);
    let i = l.find("http://localhost").or_else(|| l.find("http://127.0.0.1"))?;
    Some(l[i..].split_whitespace().next()?.trim_end_matches(|c: char| c == '/' || c == ',' || c == ')').to_string())
}

/// Starts the project's own dev server (npm run dev/start/serve) so its UI can be shown in the review window.
#[tauri::command]
fn preview_start(app: AppHandle, cwd: String) -> Result<(), String> {
    let dir = PathBuf::from(&cwd);
    let pkg = std::fs::read_to_string(dir.join("package.json")).map_err(|_| "This folder has no package.json, so there is no dev server to start.".to_string())?;
    let v: Value = serde_json::from_str(&pkg).map_err(|e| e.to_string())?;
    let script = ["dev", "start", "serve"].into_iter().find(|s| v["scripts"][*s].is_string()).ok_or("package.json has no dev, start or serve script.")?;
    preview_stop();
    let mut child = spawn_cmd("npm", &["run".to_string(), script.to_string()], &dir, false, true).map_err(|e| e.to_string())?;
    for (stream, is_err) in [(child.stdout.take().map(|s| Box::new(s) as Box<dyn Read + Send>), false), (child.stderr.take().map(|s| Box::new(s) as Box<dyn Read + Send>), true)] {
        let Some(r) = stream else { continue };
        let app2 = app.clone();
        thread::spawn(move || {
            for l in BufReader::new(r).lines().map_while(Result::ok) {
                if let Some(u) = find_url(&l) { let _ = app2.emit("preview-url", json!({ "url": u })); }
                let t = strip_ansi(&l); let t = t.trim();
                if !t.is_empty() { let _ = app2.emit("preview-line", json!({ "text": short(t, 160), "err": is_err })); }
            }
        });
    }
    *preview().lock().unwrap() = Some(child);
    Ok(())
}

#[tauri::command]
fn preview_stop() {
    if let Some(mut c) = preview().lock().unwrap().take() {
        #[cfg(windows)]
        {
            let mut t = Command::new("taskkill");
            t.args(["/PID", &c.id().to_string(), "/T", "/F"]).stdout(Stdio::null()).stderr(Stdio::null());
            { use std::os::windows::process::CommandExt; t.creation_flags(0x0800_0000); }
            let _ = t.status();
        }
        let _ = c.kill();
    }
}

fn b64(d: &[u8]) -> String {
    const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut o = String::with_capacity(d.len() * 4 / 3 + 4);
    for c in d.chunks(3) {
        let n = (c[0] as u32) << 16 | (*c.get(1).unwrap_or(&0) as u32) << 8 | *c.get(2).unwrap_or(&0) as u32;
        o.push(T[(n >> 18) as usize & 63] as char); o.push(T[(n >> 12) as usize & 63] as char);
        o.push(if c.len() > 1 { T[(n >> 6) as usize & 63] as char } else { '=' }); o.push(if c.len() > 2 { T[n as usize & 63] as char } else { '=' });
    }
    o
}

/// Takes a screenshot of a page served on this machine, using the Edge or Chrome that is already installed (headless). Returns a PNG data URL.
#[tauri::command]
async fn capture_ui(url: String, width: u32, height: u32) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        if !(url.starts_with("http://localhost") || url.starts_with("http://127.0.0.1")) { return Err("only local pages can be captured".to_string()); }
        if url.chars().any(|c| c.is_whitespace() || c == '"') { return Err("invalid address".to_string()); }
        let pf = std::env::var("ProgramFiles").unwrap_or_default(); let pf86 = std::env::var("ProgramFiles(x86)").unwrap_or_default(); let lad = std::env::var("LOCALAPPDATA").unwrap_or_default();
        let browser = [format!("{pf86}\\Microsoft\\Edge\\Application\\msedge.exe"), format!("{pf}\\Microsoft\\Edge\\Application\\msedge.exe"), format!("{pf}\\Google\\Chrome\\Application\\chrome.exe"), format!("{pf86}\\Google\\Chrome\\Application\\chrome.exe"), format!("{lad}\\Google\\Chrome\\Application\\chrome.exe")]
            .into_iter().find(|p| Path::new(p).exists()).ok_or("Edge or Chrome was not found, so a screenshot cannot be taken.")?;
        let dir = std::env::temp_dir().join(format!("vo-shot-{}", NEXT_ID.fetch_add(1, Ordering::Relaxed)));
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let png = dir.join("s.png");
        let mut c = Command::new(&browser);
        c.args(["--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check", "--virtual-time-budget=6000"])
            .arg(format!("--window-size={},{}", width.clamp(320, 2000), height.clamp(240, 1600)))
            .arg(format!("--user-data-dir={}", dir.join("profile").display()))
            .arg(format!("--screenshot={}", png.display()))
            .arg(&url).stdout(Stdio::null()).stderr(Stdio::null());
        #[cfg(windows)]
        { use std::os::windows::process::CommandExt; c.creation_flags(0x0800_0000); }
        let mut ch = c.spawn().map_err(|e| e.to_string())?;
        let start = std::time::Instant::now();
        loop {
            if png.exists() && std::fs::metadata(&png).map(|m| m.len() > 0).unwrap_or(false) { thread::sleep(Duration::from_millis(300)); break; }
            if ch.try_wait().map_err(|e| e.to_string())?.is_some() { break; }
            if start.elapsed() > Duration::from_secs(45) { break; }
            thread::sleep(Duration::from_millis(200));
        }
        let _ = ch.kill(); let _ = ch.wait();
        let data = std::fs::read(&png).map_err(|_| "the browser did not produce a screenshot".to_string());
        let _ = std::fs::remove_dir_all(&dir);
        Ok(format!("data:image/png;base64,{}", b64(&data?)))
    }).await.map_err(|e| e.to_string())?
}

/// Which common dev-server ports on this machine are answering (this app's own 1430/1431 are left out).
#[tauri::command]
async fn preview_probe() -> Vec<u16> { tauri::async_runtime::spawn_blocking(preview_probe_sync).await.unwrap_or_default() }
fn preview_probe_sync() -> Vec<u16> {
    use std::net::{SocketAddr, TcpStream};
    [5173, 5174, 3000, 3001, 4173, 4200, 8000, 8080, 8081, 1420, 9000]
        .into_iter()
        .filter(|p| ["127.0.0.1:", "[::1]:"].iter().any(|h| format!("{h}{p}").parse::<SocketAddr>().ok().map(|a| TcpStream::connect_timeout(&a, Duration::from_millis(150)).is_ok()).unwrap_or(false)))
        .collect()
}

/// Reads a small project document (md, txt, json, log) for the document preview. It must lie inside the session folder.
#[tauri::command]
fn read_text_file(path: String, root: String) -> Result<String, String> {
    let p = std::fs::canonicalize(&path).map_err(|e| e.to_string())?;
    let r = std::fs::canonicalize(&root).map_err(|e| e.to_string())?;
    if !p.starts_with(&r) { return Err("file is outside the session folder".into()); }
    let ext = p.extension().and_then(|e| e.to_str()).unwrap_or("").to_lowercase();
    if !matches!(ext.as_str(), "md" | "txt" | "json" | "log" | "csv") { return Err("not a previewable file type".into()); }
    if std::fs::metadata(&p).map_err(|e| e.to_string())?.len() > 2_000_000 { return Err("file is too large to preview".into()); }
    std::fs::read_to_string(&p).map_err(|e| e.to_string())
}

#[tauri::command]
fn write_mcp_file(content: String) -> Result<String, String> {
    serde_json::from_str::<Value>(&content).map_err(|e| format!("invalid JSON: {e}"))?;
    let p = std::env::temp_dir().join("virtual-office-mcp.json");
    std::fs::write(&p, content).map_err(|e| e.to_string())?;
    Ok(p.display().to_string())
}

#[tauri::command]
fn write_agents_file(content: String) -> Result<String, String> {
    serde_json::from_str::<Value>(&content).map_err(|e| format!("invalid JSON: {e}"))?;
    let p = std::env::temp_dir().join("virtual-office-agents.json");
    std::fs::write(&p, content).map_err(|e| e.to_string())?;
    Ok(p.display().to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .invoke_handler(tauri::generate_handler![start_watch, run_session, stop_session, provider_status, provider_login, write_agents_file, read_rules, list_mcp, write_mcp_file, preview_start, preview_stop, preview_probe, capture_ui, read_text_file])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
