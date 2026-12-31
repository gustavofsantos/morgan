//! What the window last read from the tracker, and how it reads it.

use morgan_issues_model::IssueKey;
use morgan_issues_model::{
    AutomationOp, AutomationRun, BoardSummary, BoardView, Card, Command, IssueView, ProjectSummary,
    Read, RelationType, Reply, Settings, Whiteboard, WhiteboardSummary, Workspace as Checkout,
};

use crate::Backend;
use crate::automation_data::{Automations, automations};
use crate::workspace::Screen;

/// What was last read from the tracker.
#[derive(Default, PartialEq)]
pub(crate) struct Data {
    pub boards: Vec<BoardSummary>,
    pub board: Option<BoardView>,
    pub projects: Vec<ProjectSummary>,
    pub issue: Option<IssueView>,
    /// With an issue open: what it can be tied by, and to.
    pub relation_types: Vec<RelationType>,
    /// Read only while their page is open.
    pub archived: Vec<Card>,
    pub everything: Vec<Card>,
    pub workspaces: Vec<Checkout>,
    /// Read for the app's settings.
    pub settings: Option<Settings>,
    pub automations: Automations,
    /// The runs waiting for an answer, read for a board and for an issue's page.
    pub asking: Vec<AutomationRun>,
    /// Read for the pages of whiteboards.
    pub whiteboards: Vec<WhiteboardSummary>,
    pub whiteboard: Option<Whiteboard>,
}

/// Which of the things with a page of their own is open.
pub(crate) struct Open {
    pub whiteboard: Option<String>,
    pub automation: Option<String>,
    /// The issue the open automation's preview is about.
    pub plan_issue: Option<IssueKey>,
}

/// Everything the screen shows, read in one go. A board that is gone gives way to the first one.
pub(crate) fn fetch(
    backend: &dyn Backend,
    selected: Option<String>,
    screen: Screen,
    open: Open,
) -> Result<Data, String> {
    let ask = |read| backend.send(Command::Read(read));
    let Reply::Boards(boards) = ask(Read::Boards)? else {
        return Err("unexpected reply to the list of boards".to_owned());
    };
    let Reply::Projects(projects) = ask(Read::Projects)? else {
        return Err("unexpected reply to the list of projects".to_owned());
    };
    let issue = match screen {
        Screen::Issue(key) => {
            if let Reply::Issue(view) = ask(Read::Issue(key))? {
                Some(*view)
            } else {
                None
            }
        }
        Screen::Board
        | Screen::Settings
        | Screen::Project
        | Screen::Preferences
        | Screen::Archived
        | Screen::Whiteboards
        | Screen::Whiteboard
        | Screen::Automations
        | Screen::Automation => None,
    };
    // An open issue decides the board: it may have been moved.
    let wanted = issue.as_ref().map(|issue| issue.board.clone()).or(selected);
    let id = boards
        .iter()
        .find(|board| Some(&board.id) == wanted.as_ref())
        .or_else(|| boards.first())
        .map(|board| board.id.clone());
    let (mut relation_types, mut everything) = (Vec::new(), Vec::new());
    // Listed on an issue's page and in the app's settings.
    if (issue.is_some() || screen == Screen::Preferences)
        && let Reply::RelationTypes(kinds) = ask(Read::RelationTypes)?
    {
        relation_types = kinds;
    }
    // To tie to an issue, or to run an automation on one.
    if (issue.is_some() || screen == Screen::Automation)
        && let Reply::Issues(cards) = ask(Read::Search(String::new()))?
    {
        everything = cards;
    }
    let asking = asking(backend, screen)?;
    let mut archived = Vec::new();
    if screen == Screen::Archived
        && let Reply::Issues(cards) = ask(Read::Archived)?
    {
        archived = cards;
    }
    let board = match id.map(|id| ask(Read::Board(id))).transpose()? {
        Some(Reply::Board(view)) => Some(view),
        _ => None,
    };
    let Reply::Workspaces(workspaces) = ask(Read::Workspaces)? else {
        return Err("unexpected reply to the list of workspaces".to_owned());
    };
    let mut settings = None;
    if screen == Screen::Preferences
        && let Reply::Settings(stored) = ask(Read::Settings)?
    {
        settings = Some(stored);
    }
    let (whiteboards, whiteboard) = whiteboards(backend, screen, open.whiteboard)?;
    let automations = automations(backend, screen, open.automation, open.plan_issue, &boards)?;
    Ok(Data {
        boards,
        board,
        projects,
        issue,
        relation_types,
        archived,
        everything,
        workspaces,
        settings,
        automations,
        asking,
        whiteboards,
        whiteboard,
    })
}

/// What the pages of whiteboards show.
fn whiteboards(
    backend: &dyn Backend,
    screen: Screen,
    open: Option<String>,
) -> Result<(Vec<WhiteboardSummary>, Option<Whiteboard>), String> {
    let ask = |read| backend.send(Command::Read(read));
    let (mut all, mut shown) = (Vec::new(), None);
    if matches!(screen, Screen::Whiteboards | Screen::Whiteboard)
        && let Reply::Whiteboards(found) = ask(Read::Whiteboards)?
    {
        all = found;
    }
    // One that is gone answers with a failure: the list takes its place.
    if screen == Screen::Whiteboard
        && let Some(id) = open
        && let Reply::Whiteboard(found) = ask(Read::Whiteboard(id))?
    {
        shown = Some(*found);
    }
    Ok((all, shown))
}

/// Where the owner's answer is waited for.
fn asking(backend: &dyn Backend, screen: Screen) -> Result<Vec<AutomationRun>, String> {
    if !matches!(
        screen,
        Screen::Board | Screen::Issue(_) | Screen::Automations
    ) {
        return Ok(Vec::new());
    }
    let reply = backend.send(Command::Automation(AutomationOp::Waiting))?;
    let Reply::Runs(runs) = reply else {
        return Ok(Vec::new());
    };
    Ok(runs)
}

impl Data {
    /// Whether the owner's answer is waited for, by an agent's question or a run's.
    pub(crate) fn waits(&self, card: &Card) -> bool {
        card.asks || self.asking.iter().any(|run| run.issue == Some(card.key))
    }
}
