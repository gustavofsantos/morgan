//! What the window last read from the tracker, and how it reads it.

use morgan_issues_model::{
    BoardSummary, BoardView, Card, Command, IssueView, ProjectSummary, Read, RelationType, Reply,
    Settings, Workspace as Checkout,
};

use crate::Backend;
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
}

/// Everything the screen shows, read in one go. A board that is gone gives way to the first one.
pub(crate) fn fetch(
    backend: &dyn Backend,
    selected: Option<String>,
    screen: Screen,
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
        | Screen::Archived => None,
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
    if issue.is_some()
        && let Reply::Issues(cards) = ask(Read::Search(String::new()))?
    {
        everything = cards;
    }
    let mut archived = Vec::new();
    if screen == Screen::Archived
        && let Reply::Issues(cards) = ask(Read::Archived)?
    {
        archived = cards;
    }
    let mut board = None;
    if let Some(id) = id
        && let Reply::Board(view) = ask(Read::Board(id))?
    {
        board = Some(view);
    }
    let Reply::Workspaces(workspaces) = ask(Read::Workspaces)? else {
        return Err("unexpected reply to the list of workspaces".to_owned());
    };
    let mut settings = None;
    if screen == Screen::Preferences
        && let Reply::Settings(stored) = ask(Read::Settings)?
    {
        settings = Some(stored);
    }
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
    })
}
