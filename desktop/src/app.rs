//! What the window knows and what its buttons do. Every call to the service
//! runs on a background thread.

use std::{collections::HashSet, path::PathBuf, sync::Arc, time::Duration};

use factory_client::{
    Action, Change, Client, Connections, Error, Options, ProviderId, RunDetail, Selection, Service,
    State, ToolId,
};
use factory_ui::{
    InputEvent, InputState, TextareaState,
    theme::{self, Appearance, Choice, Library},
};
use futures::{StreamExt as _, channel::mpsc};
use gpui::{AppContext as _, Context, Entity, Window};

use crate::{model, settings};

#[derive(Clone, PartialEq)]
pub enum Screen {
    Runs,
    Run(String),
    Connections,
    Settings,
    Licences,
}

/// The service.
pub enum Link {
    /// What has to be set before it can be started.
    Missing(Vec<String>),
    Starting,
    Up(Arc<Service>),
    Down(String),
}

#[derive(Clone, PartialEq)]
pub enum Ask {
    NewRequest,
    /// The commit that was on screen when the question was asked.
    Approve {
        run: String,
        sha: String,
    },
    Reject(String),
    Cancel(String),
    Install(ToolId),
    DeleteKey(ProviderId),
}

/// How a tool is to be used, before it is chosen.
#[derive(Clone, Copy, Default)]
pub struct Draft {
    pub key: bool,
    pub provider: usize,
}

/// One load at a time; a change during it asks for one more.
#[derive(Default)]
struct Slot {
    loading: bool,
    again: bool,
}

pub const PROVIDERS: [ProviderId; 3] = [
    ProviderId::Anthropic,
    ProviderId::Openai,
    ProviderId::Openrouter,
];

pub struct App {
    options: Options,
    pub data: PathBuf,
    pub library: Library,
    pub choice: Choice,
    pub theme_errors: Vec<String>,
    pub link: Link,
    /// Grows with each start, so late replies from an older service are dropped.
    generation: u64,
    pub screen: Screen,
    pub state: Option<Result<State, String>>,
    /// The run on screen and its diff.
    pub detail: Option<Result<(RunDetail, String), String>>,
    pub connections: Option<Result<Connections, String>>,
    /// The choice the cards were last set to.
    shown_choice: Option<Selection>,
    pub ask: Option<Ask>,
    /// Grows whenever a question opens or closes, so a late answer finds the
    /// one it belongs to, or none.
    asked: u64,
    pub busy: bool,
    /// What the service said no to, in the open question.
    pub error: Option<String>,
    pub failures: model::Failures,
    /// The commits whose diff has been on screen to its end.
    pub seen_end: HashSet<String>,
    pub open_logs: HashSet<String>,
    /// Indexed by `ToolId as usize`.
    pub drafts: [Draft; 6],
    pub title: Entity<InputState>,
    pub description: Entity<TextareaState>,
    pub comment: Entity<TextareaState>,
    /// In the order of `PROVIDERS`.
    pub keys: [Entity<InputState>; 3],
    /// In the order of `ToolId`.
    pub models: [Entity<InputState>; 5],
    state_slot: Slot,
    detail_slot: Slot,
    connections_slot: Slot,
}

/// The service's own words when it refuses; ours around them otherwise.
fn said(error: Error) -> String {
    match error {
        Error::Refused(reason) => reason,
        other => other.to_string(),
    }
}

fn missing(options: &Options) -> Vec<String> {
    let mut missing = Vec::new();
    if options.config.as_os_str().is_empty() {
        missing.push(
            "FACTORY_CONFIG is not set. Set it to the path of the factory's JSON config file."
                .to_owned(),
        );
    }
    if options.service_dir.as_os_str().is_empty() {
        missing.push(
            "FACTORY_SERVICE_DIR is not set. Set it to the folder that holds src/main.ts."
                .to_owned(),
        );
    }
    missing
}

impl App {
    pub fn new(window: &mut Window, cx: &mut Context<Self>) -> Self {
        let mut options = Options::from_env();
        // A development build knows the service beside it.
        if cfg!(debug_assertions) && options.service_dir.as_os_str().is_empty() {
            options.service_dir = concat!(env!("CARGO_MANIFEST_DIR"), "/..").into();
        }
        let data = settings::folder();
        let mut library = Library::shipped();
        let theme_errors = library.load_folder(&data.join("themes"));
        let (choice, damaged) = settings::theme(&data);
        let mut theme_errors = theme_errors;
        theme_errors.extend(damaged);

        let title = input(window, cx, "What should change?", false);
        let description = textarea(window, cx, "Details the agent needs (optional)");
        let comment = textarea(window, cx, "What has to be different");
        let keys = PROVIDERS.map(|_| input(window, cx, "Paste a key", true));
        let models =
            std::array::from_fn(|_| input(window, cx, "Optional unless the tool needs one", false));
        cx.observe_window_appearance(window, |app, window, cx| app.apply_theme(window, cx))
            .detach();
        // Tools are installed and signed in to outside this window.
        cx.observe_window_activation(window, |app, window, cx| {
            if window.is_window_active() && app.screen == Screen::Connections {
                app.refresh_connections(cx);
            }
        })
        .detach();

        let missing = missing(&options);
        let mut app = Self {
            options,
            data,
            library,
            choice,
            theme_errors,
            link: Link::Missing(missing.clone()),
            generation: 0,
            screen: Screen::Runs,
            state: None,
            detail: None,
            connections: None,
            shown_choice: None,
            ask: None,
            asked: 0,
            busy: false,
            error: None,
            failures: Default::default(),
            seen_end: HashSet::new(),
            open_logs: HashSet::new(),
            drafts: Default::default(),
            title,
            description,
            comment,
            keys,
            models,
            state_slot: Slot::default(),
            detail_slot: Slot::default(),
            connections_slot: Slot::default(),
        };
        app.apply_theme(window, cx);
        if missing.is_empty() {
            app.start(cx);
        }
        app
    }

    fn apply_theme(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let system = Appearance::from(window.appearance());
        theme::activate(self.library.pick(&self.choice, system), cx);
        cx.notify();
    }

    pub fn set_choice(&mut self, choice: Choice, window: &mut Window, cx: &mut Context<Self>) {
        self.choice = choice;
        if let Err(error) = settings::save_theme(&self.data, &self.choice) {
            self.theme_errors = vec![format!("The choice could not be saved: {error}")];
        }
        self.apply_theme(window, cx);
    }

    /// Starts the service, or starts it again.
    pub fn start(&mut self, cx: &mut Context<Self>) {
        self.generation += 1;
        let generation = self.generation;
        if let Link::Up(old) = std::mem::replace(&mut self.link, Link::Starting) {
            // Dropping it waits for it to end.
            cx.background_executor()
                .spawn(async move { drop(old) })
                .detach();
        }
        self.state = None;
        self.detail = None;
        self.connections = None;
        self.shown_choice = None;
        self.close_question();
        self.busy = false;
        self.error = None;
        self.state_slot = Slot::default();
        self.detail_slot = Slot::default();
        self.connections_slot = Slot::default();
        let options = self.options.clone();
        cx.notify();
        cx.spawn(async move |this, cx| {
            let started = cx
                .background_executor()
                .spawn(async move { Service::start(options).map(Arc::new) })
                .await;
            let _ = this.update(cx, |app, cx| {
                if app.generation != generation {
                    return;
                }
                match started {
                    Ok(service) => {
                        app.listen(&service, cx);
                        app.link = Link::Up(service);
                        app.refresh(cx);
                    }
                    Err(error) => app.link = Link::Down(error.to_string()),
                }
                cx.notify();
            });
        })
        .detach();
    }

    /// Follows the service's events, and notices when it stops.
    fn listen(&mut self, service: &Arc<Service>, cx: &mut Context<Self>) {
        enum Heard {
            Connected,
            Change(Change),
            Stopped(String),
        }
        let (send, mut heard) = mpsc::unbounded();
        let client = service.client();
        let service = Arc::downgrade(service);
        std::thread::spawn(move || {
            loop {
                if let Ok(events) = client.events() {
                    let _ = send.unbounded_send(Heard::Connected);
                    for change in events {
                        let _ = send.unbounded_send(Heard::Change(change));
                    }
                }
                // Gone: the app let go of it.
                let Some(service) = service.upgrade() else {
                    return;
                };
                if let Some(why) = service.exited() {
                    let _ = send.unbounded_send(Heard::Stopped(why));
                    return;
                }
                drop(service);
                std::thread::sleep(Duration::from_millis(500));
            }
        });
        let generation = self.generation;
        cx.spawn(async move |this, cx| {
            while let Some(heard) = heard.next().await {
                let current = this.update(cx, |app, cx| {
                    if app.generation != generation {
                        return false;
                    }
                    match heard {
                        // Changes made while not connected are not repeated.
                        Heard::Connected => app.refresh(cx),
                        Heard::Change(Change::Run(id)) => {
                            app.refresh_state(cx);
                            if app.screen == Screen::Run(id) {
                                app.refresh_run(cx);
                            }
                        }
                        Heard::Change(Change::Connections) => app.refresh_connections(cx),
                        Heard::Stopped(why) => {
                            app.link = Link::Down(why);
                            app.close_question();
                            app.busy = false;
                        }
                    }
                    cx.notify();
                    true
                });
                if !matches!(current, Ok(true)) {
                    break;
                }
            }
        })
        .detach();
    }

    /// Lets go of the service, for the app to end it.
    pub fn stop(&mut self) -> Link {
        self.generation += 1;
        std::mem::replace(&mut self.link, Link::Starting)
    }

    fn close_question(&mut self) {
        self.ask = None;
        self.asked += 1;
    }

    fn client(&self) -> Option<Client> {
        match &self.link {
            Link::Up(service) => Some(service.client()),
            _ => None,
        }
    }

    fn request<T: Send + 'static>(
        &mut self,
        cx: &mut Context<Self>,
        work: impl FnOnce(Client) -> Result<T, Error> + Send + 'static,
        done: impl FnOnce(&mut Self, Result<T, String>, &mut Context<Self>) + 'static,
    ) {
        let Some(client) = self.client() else { return };
        let generation = self.generation;
        cx.spawn(async move |this, cx| {
            let result = cx
                .background_executor()
                .spawn(async move { work(client) })
                .await;
            let _ = this.update(cx, |app, cx| {
                if app.generation == generation {
                    done(app, result.map_err(said), cx);
                    cx.notify();
                }
            });
        })
        .detach();
    }

    pub fn refresh(&mut self, cx: &mut Context<Self>) {
        self.refresh_state(cx);
        self.refresh_connections(cx);
        if matches!(self.screen, Screen::Run(_)) {
            self.refresh_run(cx);
        }
    }

    fn refresh_state(&mut self, cx: &mut Context<Self>) {
        if self.state_slot.loading {
            self.state_slot.again = true;
            return;
        }
        self.state_slot.loading = true;
        self.request(
            cx,
            |client| client.state(),
            |app, result, cx| {
                app.state = Some(result);
                app.state_slot.loading = false;
                if std::mem::take(&mut app.state_slot.again) {
                    app.refresh_state(cx);
                }
            },
        );
    }

    fn refresh_run(&mut self, cx: &mut Context<Self>) {
        let Screen::Run(id) = self.screen.clone() else {
            return;
        };
        if self.detail_slot.loading {
            self.detail_slot.again = true;
            return;
        }
        self.detail_slot.loading = true;
        let asked = id.clone();
        self.request(
            cx,
            move |client| Ok((client.run(&id)?, client.diff(&id)?)),
            move |app, result, cx| {
                app.detail_slot.loading = false;
                // The person may have moved on to another run meanwhile.
                let current = app.screen == Screen::Run(asked);
                if current {
                    app.detail = Some(result);
                }
                if std::mem::take(&mut app.detail_slot.again) || !current {
                    app.refresh_run(cx);
                }
            },
        );
    }

    fn refresh_connections(&mut self, cx: &mut Context<Self>) {
        if self.connections_slot.loading {
            self.connections_slot.again = true;
            return;
        }
        self.connections_slot.loading = true;
        self.request(
            cx,
            |client| client.connections(),
            |app, result, cx| {
                app.connections = Some(result);
                app.connections_slot.loading = false;
                if std::mem::take(&mut app.connections_slot.again) {
                    app.refresh_connections(cx);
                }
            },
        );
    }

    pub fn saw_end(&mut self, commit: String, cx: &mut Context<Self>) {
        if self.seen_end.insert(commit) {
            cx.notify();
        }
    }

    pub fn go(&mut self, screen: Screen, cx: &mut Context<Self>) {
        // A failure counts as told only where its screen could show it.
        let shown = matches!(self.link, Link::Up(_))
            && match self.screen {
                Screen::Runs => matches!(self.state, Some(Ok(_))),
                Screen::Run(_) => matches!(self.detail, Some(Ok(_))),
                Screen::Connections => matches!(self.connections, Some(Ok(_))),
                _ => true,
            };
        if shown && screen != self.screen {
            self.failures.forget(&self.screen);
        }
        self.screen = screen;
        self.error = None;
        match self.screen {
            Screen::Run(_) => {
                self.detail = None;
                self.open_logs.clear();
                self.refresh_run(cx);
            }
            // Tools may have been installed or signed in to meanwhile.
            Screen::Connections => self.refresh_connections(cx),
            // What failed before may work now.
            Screen::Runs => self.refresh_state(cx),
            _ => {}
        }
        cx.notify();
    }

    pub fn ask(&mut self, ask: Ask, window: &mut Window, cx: &mut Context<Self>) {
        match ask {
            Ask::NewRequest => {
                self.title.update(cx, |s, cx| s.set_value("", window, cx));
                self.description
                    .update(cx, |s, cx| s.set_value("", window, cx));
            }
            Ask::Reject(_) => self.comment.update(cx, |s, cx| s.set_value("", window, cx)),
            _ => {}
        }
        self.ask = Some(ask);
        self.asked += 1;
        self.error = None;
        cx.notify();
    }

    pub fn dismiss(&mut self, cx: &mut Context<Self>) {
        self.close_question();
        self.error = None;
        cx.notify();
    }

    /// The open question's answer can be sent.
    pub fn ready(&self, cx: &gpui::App) -> bool {
        match &self.ask {
            Some(Ask::NewRequest) => !self.title.read(cx).value().trim().is_empty(),
            Some(Ask::Reject(_)) => !self.comment.read(cx).value().trim().is_empty(),
            Some(_) => true,
            None => false,
        }
    }

    /// Yes to the open question.
    pub fn confirm(&mut self, cx: &mut Context<Self>) {
        if self.busy || !self.ready(cx) {
            return;
        }
        match self.ask.clone() {
            Some(Ask::NewRequest) => self.create(cx),
            Some(Ask::Approve { run, sha }) => self.act(run, Action::Approve { sha }, cx),
            Some(Ask::Reject(run)) => {
                let comment = self.comment.read(cx).value().trim().to_owned();
                self.act(run, Action::Reject { comment }, cx)
            }
            Some(Ask::Cancel(run)) => self.act(run, Action::Cancel, cx),
            Some(Ask::Install(tool)) => {
                self.change_connections(cx, "Not installed", move |c| c.install(tool))
            }
            Some(Ask::DeleteKey(provider)) => {
                self.change_connections(cx, "The key was not deleted", move |c| {
                    c.delete_key(provider)
                })
            }
            None => {}
        }
    }

    fn create(&mut self, cx: &mut Context<Self>) {
        let title = self.title.read(cx).value().trim().to_owned();
        let description = self.description.read(cx).value().trim().to_owned();
        let asked = self.asked;
        self.busy = true;
        self.error = None;
        self.request(
            cx,
            move |client| client.create(&title, &description),
            move |app, result, cx| {
                app.busy = false;
                match result {
                    Ok(run) if app.asked == asked => {
                        app.close_question();
                        app.go(Screen::Run(run.id), cx);
                    }
                    // Dismissed meanwhile: the person stays where they are.
                    Ok(_) => {}
                    Err(error) if app.asked == asked => app.error = Some(error),
                    Err(error) => app.failures.put(
                        Screen::Runs,
                        format!("The request was not started: {error}"),
                    ),
                }
                app.refresh_state(cx);
            },
        );
    }

    pub fn act(&mut self, run: String, action: Action, cx: &mut Context<Self>) {
        let (asked, screen) = (self.asked, Screen::Run(run.clone()));
        let failed = match action {
            Action::Approve { .. } => "Not approved",
            Action::Reject { .. } => "Not rejected",
            Action::Cancel => "Not cancelled",
            Action::Retry => "Not retried",
        };
        self.busy = true;
        self.error = None;
        self.failures.forget(&screen);
        self.request(
            cx,
            move |client| client.act(&run, action),
            move |app, result, cx| {
                app.busy = false;
                if app.asked == asked {
                    app.close_question();
                }
                // A refusal is about that run, not whatever is open now.
                if let Err(error) = result {
                    app.failures.put(screen, format!("{failed}: {error}"));
                }
                app.refresh_state(cx);
                app.refresh_run(cx);
            },
        );
        cx.notify();
    }

    fn change_connections(
        &mut self,
        cx: &mut Context<Self>,
        failed: &'static str,
        work: impl FnOnce(Client) -> Result<Connections, Error> + Send + 'static,
    ) {
        let asked = self.asked;
        self.busy = true;
        self.error = None;
        self.failures.forget(&Screen::Connections);
        self.request(cx, work, move |app, result, _| {
            app.busy = false;
            if app.asked == asked {
                app.close_question();
            }
            match result {
                Ok(connections) => app.connections = Some(Ok(connections)),
                Err(error) => app
                    .failures
                    .put(Screen::Connections, format!("{failed}: {error}")),
            }
        });
        cx.notify();
    }

    /// What the tool's card asks for, as it is set.
    pub fn wanted(&self, tool: ToolId, cx: &gpui::App) -> Selection {
        let providers = match &self.connections {
            Some(Ok(all)) => all.tools.iter().find(|t| t.id == tool),
            _ => None,
        }
        .map(|t| t.providers.as_slice())
        .unwrap_or_default();
        let model = self
            .models
            .get(tool as usize)
            .map(|m| m.read(cx).value().to_string())
            .unwrap_or_default();
        model::selection(tool, self.drafts[tool as usize], providers, &model)
    }

    /// Chooses a tool as its card is set. The service says if that is not valid.
    pub fn choose(&mut self, tool: ToolId, cx: &mut Context<Self>) {
        let selection = self.wanted(tool, cx);
        self.change_connections(cx, "The tool was not chosen", move |c| c.select(selection));
    }

    /// Sets the card of the tool in use to how it is used, when that changes:
    /// using it again must not change who pays.
    pub fn show_choice(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Some(Ok(all)) = &self.connections else {
            return;
        };
        if self.shown_choice == all.selected {
            return;
        }
        self.shown_choice = all.selected.clone();
        let Some(selected) = self.shown_choice.clone() else {
            return;
        };
        let Some(tool) = all.tools.iter().find(|t| t.id == selected.tool) else {
            return;
        };
        self.drafts[selected.tool as usize] = model::draft(&selected, &tool.providers);
        if let Some(field) = self.models.get(selected.tool as usize) {
            let value = selected.model.unwrap_or_default();
            field.update(cx, |s, cx| s.set_value(value, window, cx));
        }
    }

    pub fn key_field(&self, provider: ProviderId) -> Option<&Entity<InputState>> {
        self.keys
            .get(PROVIDERS.iter().position(|p| *p == provider)?)
    }

    /// Sends the typed key once and empties the field.
    pub fn save_key(&mut self, provider: ProviderId, window: &mut Window, cx: &mut Context<Self>) {
        let Some(field) = self.key_field(provider) else {
            return;
        };
        let key = field.read(cx).value().to_string();
        if key.is_empty() || self.busy {
            return;
        }
        field.update(cx, |s, cx| s.set_value("", window, cx));
        self.change_connections(cx, "The key was not saved", move |c| {
            c.save_key(provider, &key)
        });
    }

    pub fn sign_in(&mut self, tool: ToolId, cx: &mut Context<Self>) {
        self.change_connections(cx, "Sign-in was not opened", move |c| c.sign_in(tool));
    }

    pub fn toggle_log(&mut self, name: String, cx: &mut Context<Self>) {
        if !self.open_logs.remove(&name) {
            self.open_logs.insert(name);
        }
        cx.notify();
    }
}

fn input(
    window: &mut Window,
    cx: &mut Context<App>,
    placeholder: &'static str,
    secret: bool,
) -> Entity<InputState> {
    let state = cx.new(|cx| {
        InputState::new(window, cx)
            .placeholder(placeholder)
            .masked(secret)
    });
    cx.subscribe(&state, |_, _, _: &InputEvent, cx| cx.notify())
        .detach();
    state
}

fn textarea(
    window: &mut Window,
    cx: &mut Context<App>,
    placeholder: &'static str,
) -> Entity<TextareaState> {
    let state = cx.new(|cx| TextareaState::new(window, cx).placeholder(placeholder));
    cx.subscribe(&state, |_, _, _: &InputEvent, cx| cx.notify())
        .detach();
    state
}
