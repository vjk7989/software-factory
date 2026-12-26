//! What the screens say about what the service sent. No GPUI and no rules of
//! the product: the service decides what is allowed.

use chrono::{DateTime, Local, TimeZone};
use factory_client::{
    Auth, Billing, CheckResult, ProviderId, Review, RunDetail, RunEvent, RunState, Selection,
    Severity, StoredEvent, ToolId, ToolUse,
};
use factory_ui::Status;

use crate::app::{Draft, Screen};

/// What was refused, kept by the screen it belongs to until the person has been
/// there: an answer can come after they have moved on.
#[derive(Default)]
pub struct Failures(Vec<(Screen, String)>);

impl Failures {
    pub fn put(&mut self, screen: Screen, why: String) {
        self.forget(&screen);
        self.0.push((screen, why));
    }

    pub fn get(&self, screen: &Screen) -> Option<&str> {
        self.0
            .iter()
            .find(|(of, _)| of == screen)
            .map(|(_, why)| why.as_str())
    }

    /// The person has seen it and left, or is trying again.
    pub fn forget(&mut self, screen: &Screen) {
        self.0.retain(|(of, _)| of != screen);
    }
}

pub fn state_word(state: RunState) -> (Status, &'static str) {
    match state {
        RunState::Queued => (Status::Idle, "Queued"),
        RunState::Building => (Status::Working, "Building"),
        RunState::Checking => (Status::Working, "Checking"),
        RunState::Reviewing => (Status::Working, "Reviewing"),
        RunState::AwaitingApproval => (Status::WaitingApproval, "Waiting for approval"),
        RunState::Publishing => (Status::Working, "Publishing"),
        RunState::Done => (Status::Done, "Published"),
        RunState::NeedsAttention => (Status::NeedsPerson, "Needs attention"),
        RunState::Cancelled => (Status::Cancelled, "Cancelled"),
        RunState::Other => (Status::Idle, "Unknown state"),
    }
}

/// The actions that make sense in a state. The service still decides.
#[derive(Debug, Default, PartialEq)]
pub struct Offer {
    /// Approve and reject.
    pub decide: bool,
    pub retry: bool,
    pub cancel: bool,
}

pub fn offer(state: RunState) -> Offer {
    Offer {
        decide: state == RunState::AwaitingApproval,
        retry: state == RunState::NeedsAttention,
        cancel: !matches!(
            state,
            RunState::Done | RunState::Cancelled | RunState::Other
        ),
    }
}

/// Build, checks, review, approval and publishing of the latest attempt.
pub fn stages(detail: &RunDetail) -> [(&'static str, Status, &'static str); 5] {
    let run = &detail.run;
    let mut passed = [None::<bool>; 5];
    for stored in detail.events.iter().filter(|e| e.accepted) {
        match &stored.event {
            RunEvent::WorkerExit {
                attempt, exit_code, ..
            } if *attempt == run.attempt => {
                // Where the run went says whether the build was taken.
                passed[0] = Some(*exit_code == Some(0) && stored.to == RunState::Checking)
            }
            RunEvent::ChecksDone {
                attempt, results, ..
            } if *attempt == run.attempt => {
                passed[1] = Some(results.iter().all(|r| r.exit_code == Some(0)))
            }
            RunEvent::ReviewDone {
                attempt, review, ..
            } if *attempt == run.attempt => {
                passed[2] =
                    Some(review.as_ref().is_some_and(|r| {
                        r.findings.iter().all(|f| f.severity != Severity::Blocking)
                    }))
            }
            RunEvent::Approve { .. } => passed[3] = Some(true),
            RunEvent::Published { .. } => passed[4] = Some(true),
            _ => {}
        }
    }
    // A new attempt is not approved by an older approval.
    if run.approved_sha.is_none() {
        passed[3] = None;
    }
    let working = match run.state {
        RunState::Building => Some(0),
        RunState::Checking => Some(1),
        RunState::Reviewing => Some(2),
        RunState::Publishing => Some(4),
        _ => None,
    };
    let stopped_at = (run.state == RunState::NeedsAttention)
        .then(|| passed.iter().position(|p| *p != Some(true)))
        .flatten();
    let names = ["Build", "Checks", "Review", "Approval", "Publish"];
    std::array::from_fn(|i| {
        let (status, word) = match passed[i] {
            _ if stopped_at == Some(i) => (Status::NeedsPerson, "stopped"),
            _ if working == Some(i) => (Status::Working, "working"),
            _ if i == 3 && run.state == RunState::AwaitingApproval => {
                (Status::WaitingApproval, "waiting")
            }
            Some(true) => (Status::Done, "done"),
            Some(false) => (Status::NeedsPerson, "failed"),
            None => (Status::Idle, "not yet"),
        };
        (names[i], status, word)
    })
}

pub fn tool_name(tool: ToolId) -> &'static str {
    match tool {
        ToolId::Demo => "Demo (no AI)",
        ToolId::Claude => "Claude Code",
        ToolId::Codex => "Codex",
        ToolId::Opencode => "OpenCode",
        ToolId::Pi => "Pi",
        ToolId::Other => "Another tool",
    }
}

/// The service has no sign-in of their own for these, only a key. The
/// connection list does not say so; choosing "own" is refused.
pub fn key_only(tool: ToolId) -> bool {
    matches!(tool, ToolId::Opencode | ToolId::Pi)
}

pub fn provider_name(provider: ProviderId) -> &'static str {
    match provider {
        ProviderId::Anthropic => "Anthropic",
        ProviderId::Openai => "OpenAI",
        ProviderId::Openrouter => "OpenRouter",
        ProviderId::Other => "another provider",
    }
}

pub fn billing_word(billing: Billing) -> &'static str {
    match billing {
        Billing::None => "nothing is billed",
        Billing::Plan => "on a plan",
        Billing::Key => "on an API key",
        Billing::Unknown => "plan or key not known",
    }
}

/// One line on what did a build or a review.
pub fn used(tool: &ToolUse) -> String {
    let mut parts = vec![tool_name(tool.tool).to_owned()];
    if let Some(version) = &tool.version {
        parts.push(version.clone());
    }
    let mut billing = billing_word(tool.billing).to_owned();
    if let Some(provider) = tool.provider {
        billing += &format!(" ({})", provider_name(provider));
    }
    parts.push(billing);
    parts.push(format!(
        "model {}",
        tool.model.as_deref().unwrap_or("not reported")
    ));
    parts.push(match &tool.usage {
        None => "tokens not reported".to_owned(),
        Some(u) => {
            let cost = u.cost_usd.map(|c| format!(", ${c:.4}")).unwrap_or_default();
            format!(
                "tokens: {} in, {} out, {} cached{cost}",
                u.input_tokens, u.output_tokens, u.cached_input_tokens
            )
        }
    });
    parts.join(" · ")
}

/// The time in this computer's time zone, with the date only when it is not
/// today.
pub fn when(at: &str) -> String {
    when_seen(at, &Local::now())
}

fn when_seen<Z: TimeZone>(at: &str, now: &DateTime<Z>) -> String
where
    Z::Offset: std::fmt::Display,
{
    let Ok(at) = DateTime::parse_from_rfc3339(at) else {
        return at.to_owned();
    };
    let at = at.with_timezone(&now.timezone());
    let form = if at.date_naive() == now.date_naive() {
        "%H:%M"
    } else {
        "%Y-%m-%d %H:%M"
    };
    at.format(form).to_string()
}

/// The events the run accepted. A refused one changed nothing and says nothing
/// about what was built.
pub fn accepted(detail: &RunDetail) -> impl DoubleEndedIterator<Item = &StoredEvent> {
    detail.events.iter().filter(|e| e.accepted)
}

/// The checks of the current attempt.
pub fn check_results(detail: &RunDetail) -> Option<&[CheckResult]> {
    accepted(detail).rev().find_map(|e| match &e.event {
        RunEvent::ChecksDone {
            attempt, results, ..
        } if *attempt == detail.run.attempt => Some(results.as_slice()),
        _ => None,
    })
}

/// The review of the current attempt; inside it, `None` if it could not be read.
pub fn review(detail: &RunDetail) -> Option<Option<&Review>> {
    accepted(detail).rev().find_map(|e| match &e.event {
        RunEvent::ReviewDone {
            attempt, review, ..
        } if *attempt == detail.run.attempt => Some(review.as_ref()),
        _ => None,
    })
}

/// The files the current attempt's build changed.
pub fn changed_files(detail: &RunDetail) -> &[String] {
    accepted(detail)
        .rev()
        .find_map(|e| match &e.event {
            RunEvent::WorkerExit {
                attempt,
                changed_files,
                ..
            } if *attempt == detail.run.attempt => Some(changed_files.as_slice()),
            _ => None,
        })
        .unwrap_or_default()
}

/// What the person has to know when not all of the change is on screen: the
/// service cuts a very long diff and says so in its last line.
pub fn left_out(diff: &str, branch: Option<&str>) -> Option<String> {
    let last = diff.lines().next_back()?;
    last.starts_with("[diff cut:").then(|| {
        format!(
            "Not all of the change is shown: the diff is too long and the service cut it. \
             Read the rest on branch {} before you approve.",
            factory_ui::visible_line(branch.unwrap_or("of this run"))
        )
    })
}

/// What a tool's card asks for, as it is set.
pub fn selection(tool: ToolId, draft: Draft, providers: &[ProviderId], model: &str) -> Selection {
    let auth = match tool {
        ToolId::Demo => Auth::None,
        _ if key_only(tool) || draft.key => Auth::Key,
        _ => Auth::Own,
    };
    let model = model.trim();
    Selection {
        tool,
        auth,
        provider: (auth == Auth::Key)
            .then(|| providers.get(draft.provider).copied())
            .flatten(),
        model: (!model.is_empty() && tool != ToolId::Demo).then(|| model.to_owned()),
    }
}

/// How a card is set to show what is in use.
pub fn draft(selected: &Selection, providers: &[ProviderId]) -> Draft {
    Draft {
        key: selected.auth == Auth::Key,
        provider: providers
            .iter()
            .position(|p| Some(*p) == selected.provider)
            .unwrap_or(0),
    }
}

/// What happened, and what it says.
pub fn event(stored: &StoredEvent) -> (String, String) {
    let (what, said) = match &stored.event {
        RunEvent::Start { .. } => ("Started", String::new()),
        RunEvent::WorkerExit { exit_code, .. } => ("Build ended", exit(*exit_code)),
        RunEvent::ChecksDone { results, .. } => {
            let passed = results.iter().filter(|r| r.exit_code == Some(0)).count();
            (
                "Checks ended",
                format!("{passed} of {} passed", results.len()),
            )
        }
        RunEvent::ReviewDone { .. } => ("Review ended", String::new()),
        RunEvent::Approve { sha, .. } => ("Approved", sha.clone()),
        RunEvent::Reject { comment, .. } => ("Rejected", comment.clone()),
        RunEvent::Published { r#ref, .. } => ("Published", r#ref.clone()),
        RunEvent::Failed { reason, .. } => ("Failed", reason.clone()),
        RunEvent::Retry { .. } => ("Retried", String::new()),
        RunEvent::Cancel { .. } => ("Cancelled", String::new()),
        RunEvent::Other => ("Something newer than this app", String::new()),
    };
    let mut note = when(&stored.at);
    if stored.from != stored.to {
        note += &format!(" · now {}", state_word(stored.to).1.to_lowercase());
    }
    if !said.is_empty() {
        note += &format!(" · {said}");
    }
    (what.to_owned(), note)
}

pub fn exit(code: Option<i64>) -> String {
    match code {
        Some(code) => format!("exit code {code}"),
        None => "did not finish".to_owned(),
    }
}

/// The rows of `THIRD_PARTY.md`'s table: file, source, licence, changes.
pub fn licences(text: &str) -> Vec<[String; 4]> {
    text.lines()
        .filter(|l| l.starts_with('|'))
        .skip(2)
        .filter_map(|line| {
            let cells: Vec<String> = line
                .trim_matches('|')
                .split('|')
                .map(|c| c.trim().replace('`', ""))
                .collect();
            cells.try_into().ok()
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_actions_that_make_sense_are_offered() {
        let of = |s| {
            let o = offer(s);
            (o.decide, o.retry, o.cancel)
        };
        assert_eq!(of(RunState::AwaitingApproval), (true, false, true));
        assert_eq!(of(RunState::NeedsAttention), (false, true, true));
        assert_eq!(of(RunState::Building), (false, false, true));
        assert_eq!(of(RunState::Done), (false, false, false));
        assert_eq!(of(RunState::Cancelled), (false, false, false));
    }

    #[test]
    fn every_licence_row_is_listed() {
        let text = include_str!("../../THIRD_PARTY.md");
        let rows = licences(text);
        let lines = text.lines().filter(|l| l.starts_with('|')).count();
        assert_eq!(rows.len(), lines - 2);
        assert!(rows.iter().all(|r| !r[2].is_empty()));
    }

    #[test]
    fn times_are_in_the_local_zone_with_the_date_only_when_not_today() {
        let zone = chrono::FixedOffset::east_opt(2 * 3600).unwrap();
        let now = zone.with_ymd_and_hms(2026, 12, 26, 23, 0, 0).unwrap();
        assert_eq!(when_seen("2026-12-26T14:03:11.532Z", &now), "16:03");
        // Already tomorrow here.
        assert_eq!(when_seen("2026-12-26T22:30:00Z", &now), "2026-12-27 00:30");
        assert_eq!(when_seen("2026-12-25T23:30:00Z", &now), "01:30");
        assert_eq!(when_seen("soon", &now), "soon");
    }

    fn detail(attempt: u32, events: serde_json::Value) -> RunDetail {
        let run = serde_json::json!({
            "id": "r", "title": "t", "description": "", "state": "checking",
            "attempt": attempt, "triesUsed": 0, "baseSha": null, "branch": "factory/r",
            "worktreePath": null, "headSha": null, "checkedSha": null,
            "reviewedSha": null, "approvedSha": null, "feedback": null, "reason": null,
            "createdAt": "", "updatedAt": "",
        });
        serde_json::from_value(serde_json::json!({ "run": run, "events": events })).unwrap()
    }

    #[test]
    fn only_accepted_events_of_the_current_attempt_are_shown() {
        let exit = |seq: u32, attempt: u32, file: &str, accepted: bool| {
            serde_json::json!({
                "seq": seq, "runId": "r", "at": "", "accepted": accepted, "refusal": null,
                "from": "building", "to": "checking",
                "event": { "type": "worker_exit", "attempt": attempt, "exitCode": 0,
                           "changedFiles": [file], "headSha": null, "log": "", "use": null,
                           "actor": { "kind": "system", "name": "x" } },
            })
        };
        let events = serde_json::json!([
            exit(1, 1, "old", true),
            exit(2, 2, "new", true),
            exit(3, 2, "refused", false),
        ]);
        assert_eq!(changed_files(&detail(2, events.clone())), ["new"]);
        assert!(changed_files(&detail(3, events.clone())).is_empty());
        assert_eq!(accepted(&detail(2, events)).count(), 2);
    }

    #[test]
    fn a_cut_diff_is_said_with_the_branch() {
        let cut = "+a\n[diff cut: only the first 1000000 characters are shown]";
        assert!(
            left_out(cut, Some("factory/r1"))
                .unwrap()
                .contains("branch factory/r1")
        );
        assert_eq!(left_out("+[diff cut: a line of the change]\n", None), None);
        assert_eq!(left_out("", None), None);
    }

    #[test]
    fn a_card_starts_from_what_is_in_use() {
        let providers = [ProviderId::Anthropic, ProviderId::Openai];
        let used = Selection {
            tool: ToolId::Codex,
            auth: Auth::Key,
            provider: Some(ProviderId::Openai),
            model: Some("gpt-x".to_owned()),
        };
        let set = draft(&used, &providers);
        assert!(selection(ToolId::Codex, set, &providers, "gpt-x") == used);
        assert!(selection(ToolId::Codex, Draft::default(), &providers, "gpt-x") != used);
    }

    #[test]
    fn a_failure_waits_for_the_person_on_its_own_screen() {
        let run = Screen::Run("a".to_owned());
        let mut failures = Failures::default();
        failures.put(Screen::Connections, "The key was not saved".to_owned());
        failures.put(run.clone(), "one".to_owned());
        failures.put(run.clone(), "two".to_owned());
        assert_eq!(failures.get(&Screen::Runs), None);
        assert_eq!(failures.get(&run), Some("two"));
        failures.forget(&run);
        assert_eq!(failures.get(&run), None);
        assert_eq!(
            failures.get(&Screen::Connections),
            Some("The key was not saved")
        );
    }
}
