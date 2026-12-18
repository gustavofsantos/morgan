#![allow(dead_code)]

use std::sync::{Arc, Mutex};

use morgan_core::{Core, Ctx, EventSink};
use morgan_protocol::{Event, Work};
use morgan_store_sqlite::SqliteStore;

#[derive(Clone, Default)]
pub struct Events(
    pub Arc<Mutex<Vec<Event>>>,
    pub Arc<Mutex<Vec<Work>>>,
    pub Arc<Mutex<Vec<(String, String)>>>,
);

impl EventSink for Events {
    fn emit(&self, event: Event) {
        self.0.lock().unwrap().push(event);
    }

    fn work(&self, work: Work) {
        self.1.lock().unwrap().push(work);
    }

    fn wake(&self, agent: &str, thread: &str) {
        self.2
            .lock()
            .unwrap()
            .push((agent.to_owned(), thread.to_owned()));
    }
}

impl Events {
    pub fn take(&self) -> Vec<Event> {
        std::mem::take(&mut self.0.lock().unwrap())
    }

    pub fn works(&self) -> Vec<Work> {
        std::mem::take(&mut self.1.lock().unwrap())
    }

    pub fn wakes(&self) -> Vec<(String, String)> {
        std::mem::take(&mut self.2.lock().unwrap())
    }
}

pub fn core() -> (Core, Events) {
    let events = Events::default();
    let core = Core::new(
        Box::new(SqliteStore::in_memory().unwrap()),
        Box::new(events.clone()),
    );
    (core, events)
}

pub fn me() -> Ctx {
    Ctx::person()
}

pub fn claude() -> Ctx {
    Ctx::agent("Claude Code", "conn-1")
}

pub fn gemini() -> Ctx {
    Ctx::agent("Gemini", "conn-2")
}

/// `ctx` with a fresh write token of `board`.
pub fn holding(core: &mut Core, ctx: &Ctx, board: &str) -> Ctx {
    let token = core.acquire_token(ctx, board, &[]).unwrap();
    ctx.with_token(Some(token.token))
}
