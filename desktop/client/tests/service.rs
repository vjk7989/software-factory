use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use factory_client::*;

const TOKEN: &str = "ab12ab12ab12ab12";

fn options(mode: &str) -> Options {
    let dir = Path::new(env!("CARGO_TARGET_TMPDIR")).join(format!(
        "{mode}-{}-{:?}",
        std::process::id(),
        std::thread::current().id()
    ));
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("config.json"), format!("{{\"mode\":\"{mode}\"}}")).unwrap();
    Options {
        service_dir: PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/fake"),
        config: dir.join("config.json"),
        data_dir: dir,
        node: None,
    }
}

fn alive(options: &Options) -> bool {
    let pid = std::fs::read_to_string(options.data_dir.join("pid")).unwrap();
    // Signal 0 only asks, on every system.
    Command::new("node")
        .args(["-e", "process.kill(+process.argv[1], 0)", &pid])
        .stderr(Stdio::null())
        .status()
        .unwrap()
        .success()
}

fn no_token(text: impl std::fmt::Display) {
    assert!(!text.to_string().contains(TOKEN), "token shown");
}

#[test]
fn happy_path() {
    let options = options("ok");
    let service = Service::start(options.clone()).unwrap();
    let client = service.client();
    assert_eq!(service.exited(), None);

    let state = client.state().unwrap();
    assert_eq!(state.runs[0].state, RunState::AwaitingApproval);
    assert_eq!(state.runs[1].state, RunState::Other);

    let detail = client.run("r1").unwrap();
    assert!(matches!(detail.events[0].event, RunEvent::Start { .. }));
    assert_eq!(detail.events[1].event, RunEvent::Other);
    assert_eq!(detail.events[1].to, RunState::Other);
    assert!(
        matches!(&detail.events[2].event, RunEvent::ReviewDone { review: Some(r), r#use: Some(u), .. } if r.findings[0].severity == Severity::Blocking && u.tool == ToolId::Other && u.billing == Billing::Plan)
    );

    assert_eq!(client.diff("r1").unwrap(), "é\n".repeat(500_000));
    let made = client.create("New \"one\"", "é\n").unwrap();
    assert_eq!(
        (made.title.as_str(), made.description.as_str()),
        ("New \"one\"", "é\n")
    );
    assert_eq!(
        client
            .act("r1", Action::Approve { sha: "h".into() })
            .unwrap()
            .state,
        RunState::Publishing
    );

    let refused = client.act("r1", Action::Retry).unwrap_err();
    assert_eq!(refused, Error::Refused("not now [token]".into()));
    assert_eq!(
        client.run("nope").unwrap_err(),
        Error::Status(404, "Unknown run".into())
    );
    assert!(client.run("a b\r\nX: y").is_err());

    // From another thread, and ending when the server closes.
    let other = client.clone();
    let changes: Vec<Change> = std::thread::spawn(move || other.events().unwrap().collect())
        .join()
        .unwrap();
    assert_eq!(
        changes,
        [
            Change::Run("r1".into()),
            Change::Connections,
            Change::Run("r2".into())
        ]
    );

    for text in [
        format!("{service:?}"),
        format!("{client:?}"),
        format!("{options:?}"),
        format!("{state:?}"),
        format!("{detail:?}"),
        format!("{refused:?} {refused}"),
    ] {
        no_token(text);
    }

    let env = std::fs::read_to_string(options.data_dir.join("env.json")).unwrap();
    assert!(env.contains("\"PORT\":\"0\"") && env.contains("\"FACTORY_PARENT\":\"1\""));
    assert!(!env.contains("CARGO"), "environment was not cleared");

    let started = Instant::now();
    drop(service);
    assert!(
        started.elapsed() < Duration::from_secs(4),
        "closing stdin should be enough"
    );
    assert!(!alive(&options));
    assert!(matches!(client.state(), Err(Error::Io(_))));
}

#[test]
fn not_signed_in() {
    let service = Service::start(options("401")).unwrap();
    let client = service.client();
    for error in [
        client.state().unwrap_err(),
        client.events().map(|_| ()).unwrap_err(),
    ] {
        assert_eq!(error, Error::Unauthorized);
        no_token(&error);
    }
}

#[test]
fn connections() {
    let service = Service::start(options("ok")).unwrap();
    let client = service.client();
    let all = client.connections().unwrap();
    assert_eq!(
        (all.tools[0].sign_in, all.tools[1].sign_in),
        (SignIn::Out, SignIn::NotNeeded)
    );
    assert_eq!(all.tools[2].sign_in, SignIn::Unsupported);
    assert_eq!(
        all.tools[0].providers,
        [ProviderId::Openai, ProviderId::Other]
    );
    assert!(all.tools[0].install.as_ref().unwrap().running && !all.providers[0].has_key);

    let mut selection = Selection {
        tool: ToolId::Demo,
        auth: Auth::None,
        provider: None,
        model: None,
    };
    assert_eq!(
        client.select(selection.clone()).unwrap().selected,
        Some(selection.clone())
    );
    selection.tool = ToolId::Pi;
    assert_eq!(
        client.select(selection).unwrap_err(),
        Error::Refused("needs a model".into())
    );

    client.save_key(ProviderId::Openai, "sk-good").unwrap();
    let error = client
        .save_key(ProviderId::Openai, "sk-SECRET")
        .unwrap_err();
    assert_eq!(error, Error::Refused("bad key [key]".into()));
    assert!(!format!("{error} {error:?} {client:?} {service:?}").contains("SECRET"));

    client.delete_key(ProviderId::Openai).unwrap();
    client.install(ToolId::Codex).unwrap();
    assert_eq!(
        client.install(ToolId::Pi).unwrap_err(),
        Error::Refused("already installed".into())
    );
    client.sign_in(ToolId::Claude).unwrap();
}

#[test]
fn call_timeout() {
    let service = Service::start(options("ok")).unwrap();
    let client = service.client().with_timeout(Duration::from_millis(500));
    for id in ["slow", "stalls"] {
        let started = Instant::now();
        assert_eq!(
            client.run(id).unwrap_err(),
            Error::Io("no answer in time".into())
        );
        assert!(
            started.elapsed() >= Duration::from_millis(500)
                && started.elapsed() < Duration::from_secs(3)
        );
    }
}

/// Variables can only be set safely for a new process, so the test runs itself again with them.
#[test]
fn claude_variables_reach_the_service_by_name_only() {
    if std::env::var_os("FACTORY_TEST_CHILD").is_none() {
        let status = Command::new(std::env::current_exe().unwrap())
            .args(["--exact", "claude_variables_reach_the_service_by_name_only"])
            .env("FACTORY_TEST_CHILD", "1")
            .envs(CLAUDE_NAMES.map(|name| (name, "SECRET-VALUE")))
            // The three ways of saying off.
            .env("ANTHROPIC_PROFILE", "")
            .env("ANTHROPIC_AUTH_TOKEN", "0")
            .env("CLAUDE_CODE_USE_VERTEX", "false")
            .status()
            .unwrap();
        assert!(status.success());
        return;
    }
    let options = options("ok");
    let service = Service::start(options.clone()).unwrap();
    let env = std::fs::read_to_string(options.data_dir.join("env.json")).unwrap();
    drop(service);
    let set: Vec<&str> = CLAUDE_NAMES
        .into_iter()
        .filter(|n| {
            ![
                "ANTHROPIC_PROFILE",
                "ANTHROPIC_AUTH_TOKEN",
                "CLAUDE_CODE_USE_VERTEX",
            ]
            .contains(n)
        })
        .collect();
    assert!(
        env.contains(&format!("\"FACTORY_CLAUDE_ENV\":\"{}\"", set.join(","))),
        "{env}"
    );
    assert!(!env.contains("SECRET-VALUE"));
    for name in CLAUDE_NAMES {
        assert!(!env.contains(&format!("\"{name}\":")), "{name} got through");
    }
}

const CLAUDE_NAMES: [&str; 8] = [
    "ANTHROPIC_API_KEY",
    "ANTHROPIC_AUTH_TOKEN",
    "CLAUDE_CODE_OAUTH_TOKEN",
    "CLAUDE_CODE_USE_BEDROCK",
    "CLAUDE_CODE_USE_VERTEX",
    "CLAUDE_CODE_USE_FOUNDRY",
    "ANTHROPIC_PROFILE",
    "ANTHROPIC_FEDERATION_RULE_ID",
];

fn start_error(mode: &str, limit: Duration) -> String {
    let options = options(mode);
    let error = Service::start_within(options.clone(), limit).unwrap_err();
    assert!(!alive(&options), "child left running");
    no_token(format!("{error:?} {error}"));
    error.to_string()
}

#[test]
fn wrong_first_line() {
    assert!(start_error("wrong", Duration::from_secs(20)).contains("not the expected one"));
}

#[test]
fn no_line_in_time() {
    let error = start_error("silent", Duration::from_secs(2));
    assert!(
        error.contains("not ready within 2s") && error.contains("still thinking"),
        "{error}"
    );
}

#[test]
fn quits_at_start() {
    let error = start_error("quit", Duration::from_secs(20));
    assert!(
        error.contains("before it was ready") && error.contains("factory: bad config"),
        "{error}"
    );
}

#[test]
fn service_dies() {
    let service = Service::start(options("ok")).unwrap();
    let client = service.client();
    let error = client.run("die").unwrap_err();
    assert!(matches!(error, Error::Io(_)), "{error}");
    let deadline = Instant::now() + Duration::from_secs(5);
    let why = loop {
        if let Some(why) = service.exited() {
            break why;
        }
        assert!(Instant::now() < deadline);
        std::thread::sleep(Duration::from_millis(10));
    };
    assert!(
        why.contains("boom [token]") && why.contains("line 2999") && !why.contains("line 2000 "),
        "{why}"
    );
    assert_eq!(why.lines().count(), 101);
    no_token(why);
    no_token(client.state().unwrap_err());
}

#[test]
fn drop_kills_a_child_that_ignores_stdin() {
    let options = options("stubborn");
    let service = Service::start(options.clone()).unwrap();
    let started = Instant::now();
    drop(service);
    assert!(started.elapsed() >= Duration::from_secs(5));
    assert!(!alive(&options));
}

#[test]
fn old_or_missing_node() {
    let mut old = options("ok");
    // This test program itself: it runs, and prints no version.
    old.node = Some(std::env::current_exe().unwrap());
    let error = Service::start(old.clone()).unwrap_err();
    assert!(
        matches!(&error, Error::Node(m) if m.contains("26 or newer")),
        "{error}"
    );
    old.node = Some("/nonexistent/node".into());
    assert!(matches!(Service::start(old), Err(Error::Node(_))));
    assert!(matches!(
        Service::start(Options::default()),
        Err(Error::Start(_))
    ));
}
