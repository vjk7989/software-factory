//! Mirrors the parts of app/src/contract.ts that the client's calls return or send.
//! Unknown fields are ignored; unknown values become `Other`.

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum RunState {
    Queued,
    Building,
    Checking,
    Reviewing,
    AwaitingApproval,
    Publishing,
    Done,
    NeedsAttention,
    Cancelled,
    #[serde(other)]
    Other,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Run {
    pub id: String,
    pub title: String,
    pub description: String,
    pub state: RunState,
    pub attempt: u32,
    pub tries_used: u32,
    pub base_sha: Option<String>,
    pub branch: Option<String>,
    pub worktree_path: Option<String>,
    pub head_sha: Option<String>,
    pub checked_sha: Option<String>,
    pub reviewed_sha: Option<String>,
    pub approved_sha: Option<String>,
    pub feedback: Option<String>,
    pub reason: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ActorKind {
    Human,
    System,
    #[serde(other)]
    Other,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct Actor {
    pub kind: ActorKind,
    pub name: String,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CheckResult {
    pub name: String,
    pub exit_code: Option<i64>,
    pub duration_ms: f64,
    pub log: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Severity {
    Blocking,
    Advice,
    #[serde(other)]
    Other,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct Finding {
    pub severity: Severity,
    pub file: Option<String>,
    pub message: String,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct Review {
    pub summary: String,
    pub findings: Vec<Finding>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ToolId {
    Demo,
    Claude,
    Codex,
    Opencode,
    Pi,
    #[serde(other)]
    Other,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ProviderId {
    Anthropic,
    Openai,
    Openrouter,
    #[serde(other)]
    Other,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Billing {
    None,
    Plan,
    Key,
    #[serde(other)]
    Unknown,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Usage {
    pub input_tokens: u64,
    pub output_tokens: u64,
    pub cached_input_tokens: u64,
    pub cost_usd: Option<f64>,
}

/// What did the work. Evidence for people.
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct ToolUse {
    pub tool: ToolId,
    pub version: Option<String>,
    pub billing: Billing,
    pub provider: Option<ProviderId>,
    pub model: Option<String>,
    pub usage: Option<Usage>,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(
    tag = "type",
    rename_all = "snake_case",
    rename_all_fields = "camelCase"
)]
pub enum RunEvent {
    Start {
        actor: Actor,
        base_sha: String,
        branch: String,
        worktree_path: String,
    },
    WorkerExit {
        actor: Actor,
        attempt: u32,
        exit_code: Option<i64>,
        head_sha: Option<String>,
        changed_files: Vec<String>,
        log: String,
        r#use: Option<ToolUse>,
    },
    ChecksDone {
        actor: Actor,
        attempt: u32,
        sha: String,
        results: Vec<CheckResult>,
    },
    ReviewDone {
        actor: Actor,
        attempt: u32,
        sha: String,
        review: Option<Review>,
        r#use: Option<ToolUse>,
    },
    Approve {
        actor: Actor,
        sha: String,
    },
    Reject {
        actor: Actor,
        comment: String,
    },
    Published {
        actor: Actor,
        sha: String,
        r#ref: String,
    },
    Failed {
        actor: Actor,
        attempt: u32,
        reason: String,
    },
    Retry {
        actor: Actor,
    },
    Cancel {
        actor: Actor,
    },
    #[serde(other)]
    Other,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct CheckConfig {
    pub name: String,
    pub command: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FactoryConfig {
    pub repo_path: String,
    pub base_branch: String,
    pub checks: Vec<CheckConfig>,
    pub protected_paths: Vec<String>,
    pub max_attempts: u32,
    pub max_active_runs: u32,
    pub stage_timeout_ms: u64,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredEvent {
    pub seq: u64,
    pub run_id: String,
    pub at: String,
    pub event: RunEvent,
    pub accepted: bool,
    pub refusal: Option<String>,
    pub from: RunState,
    pub to: RunState,
}

/// GET /api/state
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct State {
    pub config: FactoryConfig,
    pub runs: Vec<Run>,
}

/// GET /api/runs/:id
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct RunDetail {
    pub run: Run,
    pub events: Vec<StoredEvent>,
}

/// none: demo only. own: the tool's own sign-in. key: a key saved here.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Auth {
    None,
    Own,
    Key,
    #[serde(other)]
    Other,
}

/// How agents run.
#[derive(Debug, Clone, PartialEq, Deserialize, Serialize)]
pub struct Selection {
    pub tool: ToolId,
    pub auth: Auth,
    pub provider: Option<ProviderId>,
    pub model: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum SignIn {
    In,
    Out,
    NotNeeded,
    /// Set up in a way we cannot run yet; `detail` says which.
    Unsupported,
    #[serde(other)]
    Unknown,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct Install {
    pub package: String,
    pub version: String,
    pub folder: String,
    pub running: bool,
    pub error: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolStatus {
    pub id: ToolId,
    pub name: String,
    pub path: Option<String>,
    pub version: Option<String>,
    pub sign_in: SignIn,
    pub billing: Billing,
    pub detail: Option<String>,
    /// None when we do not install this tool.
    pub install: Option<Install>,
    pub providers: Vec<ProviderId>,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Provider {
    pub id: ProviderId,
    pub name: String,
    pub has_key: bool,
}

/// GET /api/connections
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct Connections {
    pub tools: Vec<ToolStatus>,
    pub providers: Vec<Provider>,
    pub selected: Option<Selection>,
}

/// `HumanAction` in the contract.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum Action {
    Approve { sha: String },
    Reject { comment: String },
    Retry,
    Cancel,
}
