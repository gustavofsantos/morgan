use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use gpui_kit::component::Root;
use gpui_kit::test::{TestQueryExt, TestWindowExt};
use gpui_kit::{AppContext, ElementId, Pixels, SharedString, TestAppContext, VisualTestContext};
use morgan_issues_app::{Backend, Workspace};
use morgan_issues_core::Core;
use morgan_issues_model::{
    Auth, BoardPatch, BoardView, Command, IssueDraft, IssueKey, IssueView, Read, Reply, Write,
};
use morgan_issues_store::SqliteStore;
use morgan_issues_workspace::Workspaces;

use crate::canned::Automations;

/// The daemon's place, taken by the rules in this process.
pub(crate) struct Memory(
    Mutex<Core>,
    Mutex<Option<String>>,
    pub Mutex<Automations>,
    /// Set, no write gets through.
    pub AtomicBool,
);

impl Backend for Memory {
    fn recall(&self) -> Option<String> {
        self.1.lock().unwrap().clone()
    }

    fn remember(&self, view: &str) -> Result<(), String> {
        *self.1.lock().unwrap() = Some(view.to_owned());
        Ok(())
    }

    fn send(&self, command: Command) -> Result<Reply, String> {
        if self.3.load(Ordering::Relaxed) && matches!(command, Command::Write(..)) {
            return Err("The daemon is gone".to_owned());
        }
        // The daemon answers about automations: here a script stands in for it.
        if let Command::Automation(op) = &command {
            return Ok(self.2.lock().unwrap().answer(op));
        }
        // It carries workspaces out itself too.
        if let Command::Workspace(auth, op) = &command {
            return Ok(Workspaces::default().run(&self.0, auth, op));
        }
        Ok(self.0.lock().unwrap().run(command))
    }
}

impl Memory {
    pub(crate) fn read(&self, read: Read) -> Reply {
        self.send(Command::Read(read)).unwrap()
    }

    pub(crate) fn owner(&self, write: Write) {
        let reply = self.send(Command::Write(Auth::Owner, write)).unwrap();
        let Reply::Done(_) = reply else {
            panic!("not done: {reply:?}")
        };
    }

    pub(crate) fn board(&self, id: &str) -> BoardView {
        let reply = self.read(Read::Board(id.to_owned()));
        let Reply::Board(board) = reply else {
            panic!("no board: {reply:?}")
        };
        board
    }

    pub(crate) fn issue(&self, number: u32) -> IssueView {
        let reply = self.read(Read::Issue(IssueKey(number)));
        let Reply::Issue(issue) = reply else {
            panic!("no issue: {reply:?}")
        };
        *issue
    }

    pub(crate) fn file(&self, title: &str) {
        self.owner(Write::CreateIssue(IssueDraft {
            board: Some("tasks".to_owned()),
            title: title.to_owned(),
            ..IssueDraft::default()
        }));
    }
}

/// A tracker with one board, `tasks`, as a new data folder has.
pub(crate) fn tracker() -> Arc<Memory> {
    let store = SqliteStore::in_memory().unwrap();
    let core = Core::new(Box::new(store), || 1_000);
    let memory = Arc::new(Memory(
        Mutex::new(core),
        Mutex::new(None),
        Mutex::default(),
        AtomicBool::new(false),
    ));
    memory.owner(Write::CreateBoard {
        name: "Tasks".to_owned(),
        patch: BoardPatch::default(),
    });
    memory
}

pub(crate) struct App<'a> {
    pub cx: &'a mut VisualTestContext,
}

impl<'a> App<'a> {
    pub(crate) fn open(backend: &Arc<Memory>, cx: &'a mut TestAppContext) -> Self {
        cx.update(morgan_ui::init);
        cx.update(morgan_issues_app::init);
        let backend = Arc::clone(backend);
        let (_, cx) = cx.add_window_view(|window, cx| {
            let workspace = cx.new(|cx| Workspace::new(backend, window, cx));
            Root::new(workspace, window, cx)
        });
        let mut app = Self { cx };
        app.settle();
        app
    }

    /// Closes the window, as quitting does.
    pub(crate) fn close(self) {
        self.cx.update(|window, _| window.remove_window());
        self.cx.run_until_parked();
    }

    /// Makes the window the one being used, as it is for a person: only then does focus leaving a
    /// field say so.
    pub(crate) fn activate(&mut self) {
        self.cx.update(|window, _| window.activate_window());
        self.settle();
    }

    pub(crate) fn settle(&mut self) {
        for _ in 0..3 {
            self.cx.run_until_parked();
            self.cx.update(TestWindowExt::render_frame);
        }
    }

    pub(crate) fn click(&mut self, id: &str) {
        let id = SharedString::from(id.to_owned());
        self.cx.update(|window, cx| window.click(id, cx));
        self.settle();
    }

    pub(crate) fn input(&mut self, text: &str) {
        self.cx.update(|window, cx| window.input(text, cx));
        self.settle();
    }

    pub(crate) fn keys(&mut self, keys: &str) {
        self.cx.simulate_keystrokes(keys);
        self.settle();
    }

    pub(crate) fn drag(&mut self, from: &str, to: &str) {
        let id = |name: &str| ElementId::from(SharedString::from(name.to_owned()));
        let (from, to) = (id(from), id(to));
        self.cx.update(|window, cx| window.drag_to(from, to, cx));
        self.settle();
    }

    pub(crate) fn width(&mut self, id: &str) -> Pixels {
        let id = ElementId::from(SharedString::from(id.to_owned()));
        self.cx.update(|window, _| {
            let shown = window.elements();
            let found = shown
                .iter()
                .find(|element| element.path().last() == Some(&id));
            found.map_or_else(Pixels::default, |element| element.bounds().size.width)
        })
    }

    pub(crate) fn shows(&mut self, id: &str) -> bool {
        let id = ElementId::from(SharedString::from(id.to_owned()));
        self.cx.update(|window, _| {
            let shown = window.elements();
            shown
                .iter()
                .any(|element| element.path().last() == Some(&id))
        })
    }

    /// Clicks a button that waits a moment after showing up, once it can act.
    pub(crate) fn confirm(&mut self, id: &str) {
        self.wait();
        self.click(id);
        // What the click closes is gone only after its way out.
        self.wait();
    }

    /// Picks the nth entry, from 1, of the page's "⋯" menu.
    pub(crate) fn more(&mut self, entry: usize) {
        self.click("more");
        self.keys(&["down"].repeat(entry).join(" "));
        self.keys("enter");
    }

    /// Lets the next look at the tracker happen.
    pub(crate) fn wait(&mut self) {
        self.cx.executor().advance_clock(Duration::from_secs(2));
        self.settle();
    }
}
