//! The service as our child process.

use std::collections::VecDeque;
use std::io::{BufRead, BufReader, Read};
use std::net::SocketAddr;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::mpsc::{Receiver, RecvTimeoutError, channel};
use std::sync::{Arc, Mutex, MutexGuard};
use std::thread;
use std::time::{Duration, Instant};

use serde::Deserialize;

use crate::{Client, Error};

const START_LIMIT: Duration = Duration::from_secs(30);
const VERSION_LIMIT: Duration = Duration::from_secs(10);
const STOP_LIMIT: Duration = Duration::from_secs(5);
const NODE_MAJOR: u32 = 26;
const KEPT_LINES: usize = 100;
const MAX_LINE: u64 = 4096;
const PASSED_ON: [&str; 10] = [
    "PATH",
    "HOME",
    "USER",
    "LOGNAME",
    "SHELL",
    "LANG",
    "LC_ALL",
    "TMPDIR",
    "CLAUDE_CONFIG_DIR",
    "CODEX_HOME",
];
/// Windows programs cannot open a connection or make random numbers without SystemRoot.
#[cfg(windows)]
const PASSED_ON_WINDOWS: [&str; 7] = [
    "SystemRoot",
    "TEMP",
    "TMP",
    "USERPROFILE",
    "APPDATA",
    "LOCALAPPDATA",
    "PATHEXT",
];
/// Ways of signing Claude Code in that we do not pass on. The service is told which are set, by name only.
const CLAUDE_ENV: [&str; 8] = [
    "ANTHROPIC_API_KEY",
    "ANTHROPIC_AUTH_TOKEN",
    "CLAUDE_CODE_OAUTH_TOKEN",
    "CLAUDE_CODE_USE_BEDROCK",
    "CLAUDE_CODE_USE_VERTEX",
    "CLAUDE_CODE_USE_FOUNDRY",
    "ANTHROPIC_PROFILE",
    "ANTHROPIC_FEDERATION_RULE_ID",
];

#[derive(Debug, Clone, Default)]
pub struct Options {
    /// The folder that holds `src/main.ts`.
    pub service_dir: PathBuf,
    pub config: PathBuf,
    /// Empty: the service's own default.
    pub data_dir: PathBuf,
    pub node: Option<PathBuf>,
}

impl Options {
    /// Reads FACTORY_SERVICE_DIR, FACTORY_CONFIG, FACTORY_DATA and FACTORY_NODE.
    /// A missing one is left empty; `Service::start` says which it needs.
    pub fn from_env() -> Options {
        let path = |name| {
            std::env::var_os(name)
                .filter(|v| !v.is_empty())
                .map(PathBuf::from)
        };
        Options {
            service_dir: path("FACTORY_SERVICE_DIR").unwrap_or_default(),
            config: path("FACTORY_CONFIG").unwrap_or_default(),
            data_dir: path("FACTORY_DATA").unwrap_or_default(),
            node: path("FACTORY_NODE"),
        }
    }
}

/// The last lines of the service's stderr.
type Lines = Arc<Mutex<VecDeque<String>>>;

pub struct Service {
    child: Mutex<Child>,
    lines: Lines,
    /// Disconnects when stderr is closed.
    stderr_done: Mutex<Receiver<()>>,
    addr: SocketAddr,
    token: String,
}

impl std::fmt::Debug for Service {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Service")
            .field("addr", &self.addr)
            .finish_non_exhaustive()
    }
}

#[derive(Deserialize)]
struct Ready {
    factory: u32,
    url: String,
    token: String,
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

impl Service {
    pub fn start(options: Options) -> Result<Service, Error> {
        Service::start_within(options, START_LIMIT)
    }

    /// `start` with another limit for the service's first line.
    pub fn start_within(options: Options, limit: Duration) -> Result<Service, Error> {
        // The service runs in its own folder, so relative paths are settled here.
        let absolute = |path: &Path, name: &str| {
            std::path::absolute(path).map_err(|_| Error::Start(format!("{name} is not set")))
        };
        let service_dir = absolute(&options.service_dir, "FACTORY_SERVICE_DIR")?;
        let config = absolute(&options.config, "FACTORY_CONFIG")?;
        if !service_dir.join("src/main.ts").is_file() {
            return Err(Error::Start(format!(
                "no src/main.ts in {}",
                service_dir.display()
            )));
        }
        let node = find_node(options.node.as_deref())?;

        let mut command = Command::new(&node);
        command
            .arg("src/main.ts")
            .current_dir(&service_dir)
            .env_clear();
        for (name, value) in std::env::vars_os() {
            if name.to_str().is_some_and(passed_on) {
                command.env(name, value);
            }
        }
        // Set to nothing, "0" or "false" means off, as the service reads it.
        let set = CLAUDE_ENV.iter().filter(|name| {
            std::env::var_os(name).is_some_and(|v| !matches!(v.to_str(), Some("" | "0" | "false")))
        });
        command.env(
            "FACTORY_CLAUDE_ENV",
            set.copied().collect::<Vec<_>>().join(","),
        );
        command
            .env("PORT", "0")
            .env("FACTORY_PARENT", "1")
            .env("FACTORY_CONFIG", config);
        if !options.data_dir.as_os_str().is_empty() {
            command.env("FACTORY_DATA", absolute(&options.data_dir, "FACTORY_DATA")?);
        }
        let mut child = command
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| Error::Start(format!("cannot run {}: {e}", node.display())))?;

        let lines = Lines::default();
        let (done, stderr_done) = channel::<()>();
        let stderr = child.stderr.take().expect("stderr is piped");
        let kept = lines.clone();
        thread::spawn(move || {
            let _done = done;
            keep_lines(stderr, &kept);
        });
        let (first, ready) = channel();
        let stdout = child.stdout.take().expect("stdout is piped");
        thread::spawn(move || {
            let mut stdout = BufReader::new(stdout);
            let mut line = Vec::new();
            let _ = (&mut stdout).take(MAX_LINE).read_until(b'\n', &mut line);
            let _ = first.send(line);
            let _ = std::io::copy(&mut stdout, &mut std::io::sink());
        });

        let mut service = Service {
            child: Mutex::new(child),
            lines,
            stderr_done: Mutex::new(stderr_done),
            addr: SocketAddr::from(([127, 0, 0, 1], 0)),
            token: String::new(),
        };
        // The line itself is never quoted in an error: it may hold the token.
        let problem = match ready.recv_timeout(limit) {
            Err(RecvTimeoutError::Timeout) => format!("the service was not ready within {limit:?}"),
            Ok(line) if line.ends_with(b"\n") => match read_ready(&line) {
                Some((addr, token)) => {
                    service.addr = addr;
                    service.token = token;
                    return Ok(service);
                }
                None => "the service's first line was not the expected one".into(),
            },
            _ => "the service stopped before it was ready".into(),
        };
        // It gets no time to stop by itself: it never became usable.
        let _ = lock(&service.child).kill();
        let _ = lock(&service.child).wait();
        Err(Error::Start(format!("{problem}{}", service.tail())))
    }

    pub fn client(&self) -> Client {
        Client::new(self.addr, self.token.clone())
    }

    /// Why the service is no longer running, or None while it is.
    pub fn exited(&self) -> Option<String> {
        let status = match lock(&self.child).try_wait() {
            Ok(None) => return None,
            Ok(Some(status)) => status.to_string(),
            Err(e) => e.to_string(),
        };
        Some(format!("the service stopped ({status}){}", self.tail()))
    }

    /// The end of stderr, for an error message.
    fn tail(&self) -> String {
        // Let the reader catch up. Bounded: a grandchild may still hold the pipe.
        let _ = lock(&self.stderr_done).recv_timeout(Duration::from_millis(500));
        let lines = lock(&self.lines);
        if lines.is_empty() {
            return String::new();
        }
        let mut text = String::from(":");
        for line in lines.iter() {
            text.push('\n');
            text.push_str(&without_secrets(line, &self.token));
        }
        text
    }
}

impl Drop for Service {
    fn drop(&mut self) {
        let child = self
            .child
            .get_mut()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        drop(child.stdin.take()); // the service stops when this closes
        let deadline = Instant::now() + STOP_LIMIT;
        while Instant::now() < deadline {
            if !matches!(child.try_wait(), Ok(None)) {
                return;
            }
            thread::sleep(Duration::from_millis(20));
        }
        let _ = child.kill();
        let _ = child.wait();
    }
}

/// Our token, and anything else that looks like one (64 or more hex digits), is blanked.
fn without_secrets(line: &str, token: &str) -> String {
    let line = if token.is_empty() {
        line.to_string()
    } else {
        line.replace(token, "[token]")
    };
    let mut out = String::new();
    let mut hex = String::new();
    for c in line.chars().map(Some).chain([None]) {
        match c {
            Some(c) if c.is_ascii_hexdigit() => hex.push(c),
            _ => {
                out.push_str(if hex.len() >= 64 { "[token]" } else { &hex });
                hex.clear();
                out.extend(c);
            }
        }
    }
    out
}

#[cfg(not(windows))]
fn passed_on(name: &str) -> bool {
    PASSED_ON.contains(&name) || (name.starts_with("XDG_") && name.ends_with("_HOME"))
}

/// Upper and lower case are the same in Windows names: its PATH is written `Path`.
#[cfg(windows)]
fn passed_on(name: &str) -> bool {
    PASSED_ON
        .iter()
        .chain(&PASSED_ON_WINDOWS)
        .any(|known| known.eq_ignore_ascii_case(name))
}

fn keep_lines(stderr: impl Read, lines: &Lines) {
    let mut reader = BufReader::new(stderr);
    let mut line = Vec::new();
    loop {
        line.clear();
        // A very long line arrives in pieces.
        match (&mut reader).take(MAX_LINE).read_until(b'\n', &mut line) {
            Ok(0) | Err(_) => return,
            Ok(_) => {}
        }
        let mut lines = lock(lines);
        if lines.len() == KEPT_LINES {
            lines.pop_front();
        }
        lines.push_back(String::from_utf8_lossy(&line).trim_end().to_string());
    }
}

/// The address and token, if this is the service's ready line and the address is on this computer.
fn read_ready(line: &[u8]) -> Option<(SocketAddr, String)> {
    let ready: Ready = serde_json::from_slice(line).ok()?;
    let addr: SocketAddr = ready.url.strip_prefix("http://")?.parse().ok()?;
    let plain = !ready.token.is_empty() && ready.token.bytes().all(|b| b.is_ascii_graphic());
    (ready.factory == 1 && addr.ip().is_loopback() && plain).then_some((addr, ready.token))
}

fn find_node(chosen: Option<&Path>) -> Result<PathBuf, Error> {
    let node = match chosen {
        // A bare name is looked up in PATH by the system; a relative path must not move with the folder.
        Some(path) if path.components().count() > 1 => {
            std::path::absolute(path).map_err(|e| Error::Node(e.to_string()))?
        }
        Some(path) => path.to_path_buf(),
        None => std::env::var_os("PATH")
            .iter()
            .flat_map(std::env::split_paths)
            .chain(["/opt/homebrew/bin", "/usr/local/bin"].map(PathBuf::from))
            .filter(|dir| dir.is_absolute())
            .map(|dir| dir.join(if cfg!(windows) { "node.exe" } else { "node" }))
            .find(|path| path.is_file())
            .ok_or_else(|| {
                Error::Node(format!(
                    "Node {NODE_MAJOR} or newer is needed, and none was found"
                ))
            })?,
    };
    let version = version_of(&node, VERSION_LIMIT)?;
    let major = version
        .trim_start_matches('v')
        .split('.')
        .next()
        .and_then(|m| m.parse::<u32>().ok());
    if major.is_some_and(|m| m >= NODE_MAJOR) {
        Ok(node)
    } else {
        let found = if version.is_empty() {
            "no version"
        } else {
            &version
        };
        Err(Error::Node(format!(
            "Node {NODE_MAJOR} or newer is needed; {} reports {found}",
            node.display()
        )))
    }
}

/// What `node --version` prints, if it answers within `limit`.
fn version_of(node: &Path, limit: Duration) -> Result<String, Error> {
    let failed = |e: std::io::Error| Error::Node(format!("cannot run {}: {e}", node.display()));
    let mut child = Command::new(node)
        .arg("--version")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(failed)?;
    let deadline = Instant::now() + limit;
    while child.try_wait().map_err(failed)?.is_none() {
        if Instant::now() >= deadline {
            let _ = child.kill();
            let _ = child.wait();
            return Err(Error::Node(format!(
                "{} did not say its version within {limit:?}",
                node.display()
            )));
        }
        thread::sleep(Duration::from_millis(10));
    }
    // It has ended: what it wrote is in the pipe. A version is short.
    let mut line = Vec::new();
    if let Some(stdout) = child.stdout.take() {
        BufReader::new(stdout.take(MAX_LINE))
            .read_until(b'\n', &mut line)
            .map_err(failed)?;
    }
    Ok(String::from_utf8_lossy(&line).trim().to_string())
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    #[test]
    fn a_node_that_does_not_answer_is_given_up_on() {
        use std::os::unix::fs::PermissionsExt;
        let path = std::env::temp_dir().join(format!("factory-silent-node-{}", std::process::id()));
        std::fs::write(&path, "#!/bin/sh\nexec sleep 30\n").unwrap();
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o700)).unwrap();
        let started = Instant::now();
        let limit = Duration::from_millis(300);
        let result = version_of(&path, limit);
        std::fs::remove_file(&path).unwrap();
        let error = result.unwrap_err();
        assert!(
            error.to_string().contains("did not say its version"),
            "{error}"
        );
        assert!(started.elapsed() < Duration::from_secs(5));
    }
}
