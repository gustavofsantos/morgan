#![allow(dead_code)]

use std::sync::{Arc, Mutex};

use morgan_core::{Core, Ctx, EventSink};
use morgan_protocol::Event;
use morgan_store_sqlite::SqliteStore;

#[derive(Clone, Default)]
pub struct Events(pub Arc<Mutex<Vec<Event>>>);

impl EventSink for Events {
    fn emit(&self, event: Event) {
        self.0.lock().unwrap().push(event);
    }
}

impl Events {
    pub fn take(&self) -> Vec<Event> {
        std::mem::take(&mut self.0.lock().unwrap())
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
