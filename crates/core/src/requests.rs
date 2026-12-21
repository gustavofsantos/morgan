//! Approval requests: an agent parks the exact payload of a write outside Morgan, the person approves
//! or rejects that payload by its hash, and a runner outside Morgan claims what was approved, executes
//! it and says how it went. Morgan never executes anything: it keeps the record and tells the thread.
//!
//! Parked → Approved → Claimed → Executed or Failed; Parked → Rejected; Parked past its time → Expired.
//! A claim holds for its lease: a runner that dies gives the request back when the lease ends.

use morgan_protocol::{
    Address, ApprovalRequest, Author, Claim, Millis, RequestState, Thread, Written, payload_hash,
};
use serde_json::Value;

use crate::items::{all, get, to_value};
use crate::mail::{thread, write_message};
use crate::rights::Right;
use crate::writer::{Writer, finish};
use crate::{Core, CoreError, Ctx, RecordKind, RecordRef, Tx};

const HOUR: Millis = 60 * 60 * 1000;
/// How long a request waits for the person unless it says otherwise.
pub const DEFAULT_TTL: Millis = 24 * HOUR;
const MAX_TTL: Millis = 30 * 24 * HOUR;
/// How long a claim holds unless the runner says otherwise.
pub const DEFAULT_LEASE: Millis = 5 * 60 * 1000;
const MAX_LEASE: Millis = HOUR;
const PAYLOAD_MAX: usize = 64 * 1024;

/// Who writes the thread's message when a request expires: no person, no runner.
const MORGAN: &str = "Morgan";

/// A request to park.
#[derive(Clone, Debug, Default)]
pub struct Park {
    pub thread: String,
    pub kind: String,
    pub target: String,
    pub summary: Option<String>,
    pub payload: Value,
    pub ttl: Option<Millis>,
}

/// Which requests to list; absent fields match all.
#[derive(Clone, Debug, Default)]
pub struct RequestFilter {
    pub state: Option<RequestState>,
    /// A kind, or a prefix ending in `*` (`jira.*`).
    pub kind: Option<String>,
    pub thread: Option<String>,
}

/// The person's answer to a parked request, for the payload whose hash they saw.
#[derive(Clone, Debug, Default)]
pub struct Decision {
    pub approve: bool,
    pub hash: String,
    pub note: Option<String>,
}

/// How a claimed request ended.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Outcome {
    Done(String),
    Failed(String),
}

impl Core {
    pub fn park_request(
        &mut self,
        ctx: &Ctx,
        park: Park,
    ) -> Result<Written<ApprovalRequest>, CoreError> {
        let at = self.now();
        let mut writer = Writer::new(self.store.begin()?, ctx, Right::Mail, at, None);
        let found = thread(writer.tx.as_ref(), &ctx.workspace, &park.thread)?;
        let request = new_request(ctx, &found, park, at)?;
        writer.create(request_ref(&request), &to_value(&request))?;
        let change = finish(self.events.as_ref(), &mut self.leases, writer)?;
        Ok(Written {
            value: request,
            change,
        })
    }

    /// The person approves the request whose payload is `hash`, or rejects it.
    pub fn decide_request(
        &mut self,
        ctx: &Ctx,
        id: &str,
        decision: Decision,
    ) -> Result<Written<ApprovalRequest>, CoreError> {
        let Decision {
            approve,
            hash,
            note,
        } = decision;
        if ctx.author != Author::Person {
            return Err(CoreError::invalid(
                "Só a pessoa aprova ou rejeita um pedido",
            ));
        }
        self.expire_requests(ctx)?;
        let at = self.now();
        let mut writer = Writer::new(self.store.begin()?, ctx, Right::Any, at, None);
        let old = request(writer.tx.as_ref(), &ctx.workspace, id)?;
        expect(&old, &[RequestState::Parked])?;
        if old.hash != hash {
            return Err(CoreError::invalid(
                "O pedido mudou desde que você o viu: confira o payload de novo",
            ));
        }
        let note = note
            .as_deref()
            .map(str::trim)
            .filter(|note| !note.is_empty());
        let new = ApprovalRequest {
            state: if approve {
                RequestState::Approved
            } else {
                RequestState::Rejected
            },
            decided_at: Some(at),
            outcome: (!approve)
                .then(|| note.unwrap_or_default().to_owned())
                .filter(|o| !o.is_empty()),
            ended_at: (!approve).then_some(at),
            ..old.clone()
        };
        writer.update(request_ref(&new), &to_value(&old), &to_value(&new))?;
        if !approve {
            tell(&mut writer, ctx, &new, rejected(&new, note))?;
        }
        let change = finish(self.events.as_ref(), &mut self.leases, writer)?;
        if !approve {
            self.events.wake(&new.agent_id, &new.thread_id);
        }
        Ok(Written { value: new, change })
    }

    pub fn list_requests(
        &mut self,
        ctx: &Ctx,
        filter: &RequestFilter,
    ) -> Result<Vec<ApprovalRequest>, CoreError> {
        let tx = self.store.begin()?;
        let thread = filter
            .thread
            .as_deref()
            .map(|id| id.strip_prefix("morgan://thread/").unwrap_or(id));
        let mut found: Vec<ApprovalRequest> =
            all(tx.as_ref(), &ctx.workspace, RecordKind::Request, None)?;
        found.retain(|request| {
            filter.state.is_none_or(|state| request.state == state)
                && filter
                    .kind
                    .as_deref()
                    .is_none_or(|kind| kind_matches(kind, &request.kind))
                && thread.is_none_or(|thread| request.thread_id == thread)
        });
        found.sort_by(|a, b| (a.created_at, &a.id).cmp(&(b.created_at, &b.id)));
        Ok(found)
    }

    /// A runner takes an approved request (or one whose claim ran out) for `lease`.
    pub fn claim_request(
        &mut self,
        ctx: &Ctx,
        id: &str,
        runner: &str,
        lease: Option<Millis>,
    ) -> Result<Written<ApprovalRequest>, CoreError> {
        let runner = clean_runner(runner)?;
        let lease = lease.unwrap_or(DEFAULT_LEASE);
        if lease <= 0 || lease > MAX_LEASE {
            return Err(CoreError::invalid("O lease vai de 1 s a 1 h"));
        }
        let at = self.now();
        let mut writer = Writer::new(self.store.begin()?, ctx, Right::Mail, at, None);
        let old = request(writer.tx.as_ref(), &ctx.workspace, id)?;
        let free = match (&old.state, &old.claim) {
            (RequestState::Approved, _) => true,
            (RequestState::Claimed, Some(claim)) => claim.until <= at || claim.runner == runner,
            _ => false,
        };
        if !free {
            return Err(refused(
                &old,
                "não está aprovado ou outro runner o reservou",
            ));
        }
        let new = ApprovalRequest {
            state: RequestState::Claimed,
            claim: Some(Claim {
                runner,
                until: at + lease,
            }),
            ..old.clone()
        };
        writer.update(request_ref(&new), &to_value(&old), &to_value(&new))?;
        let change = finish(self.events.as_ref(), &mut self.leases, writer)?;
        Ok(Written { value: new, change })
    }

    /// The runner that claimed a request says how it went; the thread hears it and the agent wakes.
    pub fn finish_request(
        &mut self,
        ctx: &Ctx,
        id: &str,
        runner: &str,
        outcome: Outcome,
    ) -> Result<Written<ApprovalRequest>, CoreError> {
        let at = self.now();
        let mut writer = Writer::new(self.store.begin()?, ctx, Right::Mail, at, None);
        let old = request(writer.tx.as_ref(), &ctx.workspace, id)?;
        expect(&old, &[RequestState::Claimed])?;
        let held_by = old.claim.as_ref().map(|claim| claim.runner.as_str());
        if held_by != Some(runner.trim()) {
            return Err(refused(&old, "foi reservado por outro runner"));
        }
        let (state, said) = match outcome {
            Outcome::Done(result) => (RequestState::Executed, result),
            Outcome::Failed(error) => (RequestState::Failed, error),
        };
        let new = ApprovalRequest {
            state,
            outcome: Some(said.trim().to_owned()).filter(|said| !said.is_empty()),
            ended_at: Some(at),
            ..old.clone()
        };
        writer.update(request_ref(&new), &to_value(&old), &to_value(&new))?;
        tell(&mut writer, ctx, &new, ended(&new))?;
        let change = finish(self.events.as_ref(), &mut self.leases, writer)?;
        self.events.wake(&new.agent_id, &new.thread_id);
        Ok(Written { value: new, change })
    }

    /// Parked requests past their time expire, each with a message in its thread. Returns how many.
    pub fn expire_requests(&mut self, ctx: &Ctx) -> Result<usize, CoreError> {
        let at = self.now();
        let overdue: Vec<ApprovalRequest> = self
            .list_requests(
                ctx,
                &RequestFilter {
                    state: Some(RequestState::Parked),
                    ..Default::default()
                },
            )?
            .into_iter()
            .filter(|request| request.expires_at <= at)
            .collect();
        if overdue.is_empty() {
            return Ok(0);
        }
        let as_morgan = Ctx {
            author: Author::Agent {
                name: MORGAN.to_owned(),
            },
            connection: None,
            token: None,
            ..ctx.clone()
        };
        let mut writer = Writer::new(self.store.begin()?, &as_morgan, Right::Any, at, None);
        for old in &overdue {
            let new = ApprovalRequest {
                state: RequestState::Expired,
                ended_at: Some(at),
                ..old.clone()
            };
            writer.update(request_ref(&new), &to_value(old), &to_value(&new))?;
            let body = format!(
                "The request {} expired: nobody approved it in time.",
                label(&new)
            );
            tell(&mut writer, &as_morgan, &new, body)?;
        }
        finish(self.events.as_ref(), &mut self.leases, writer)?;
        for request in &overdue {
            self.events.wake(&request.agent_id, &request.thread_id);
        }
        Ok(overdue.len())
    }
}

fn new_request(
    ctx: &Ctx,
    thread: &Thread,
    park: Park,
    at: Millis,
) -> Result<ApprovalRequest, CoreError> {
    let kind = clean_word(&park.kind, "O tipo (kind)", 80)?;
    let target = clean_word(&park.target, "O alvo (target)", 200)?;
    let summary = park
        .summary
        .as_deref()
        .map(str::trim)
        .filter(|summary| !summary.is_empty())
        .map_or_else(|| format!("{kind} on {target}"), str::to_owned);
    if summary.chars().count() > 200 {
        return Err(CoreError::invalid("O resumo tem até 200 caracteres"));
    }
    if park.payload.is_null() || morgan_protocol::canonical(&park.payload).len() > PAYLOAD_MAX {
        return Err(CoreError::invalid("O payload é um JSON de até 64 KB"));
    }
    let ttl = park.ttl.unwrap_or(DEFAULT_TTL);
    if ttl <= 0 || ttl > MAX_TTL {
        return Err(CoreError::invalid("O prazo (ttl) vai de 1 s a 30 dias"));
    }
    let id = crate::new_id();
    Ok(ApprovalRequest {
        address: Address::request(&id),
        id,
        thread_id: thread.id.clone(),
        agent_id: thread.agent_id.clone(),
        kind,
        target,
        summary,
        hash: payload_hash(&park.payload),
        payload: park.payload,
        state: RequestState::Parked,
        author: ctx.author.clone(),
        created_at: at,
        expires_at: at + ttl,
        decided_at: None,
        claim: None,
        outcome: None,
        ended_at: None,
    })
}

/// Writes a message about `request` in its thread, as `ctx`'s author.
fn tell(
    writer: &mut Writer<'_>,
    ctx: &Ctx,
    request: &ApprovalRequest,
    body: String,
) -> Result<(), CoreError> {
    let found = thread(writer.tx.as_ref(), &ctx.workspace, &request.thread_id)?;
    write_message(writer, ctx, &found, body, None).map(drop)
}

fn label(request: &ApprovalRequest) -> String {
    format!(
        "{} ({} on {})",
        request.address, request.kind, request.target
    )
}

fn rejected(request: &ApprovalRequest, note: Option<&str>) -> String {
    match note {
        Some(note) => format!("The person rejected the request {}: {note}", label(request)),
        None => format!("The person rejected the request {}.", label(request)),
    }
}

fn ended(request: &ApprovalRequest) -> String {
    let said = request
        .outcome
        .as_deref()
        .map(|said| format!(": {said}"))
        .unwrap_or_default();
    match request.state {
        RequestState::Executed => format!("The request {} was executed{said}", label(request)),
        _ => format!("The request {} failed{said}", label(request)),
    }
}

fn kind_matches(pattern: &str, kind: &str) -> bool {
    match pattern.strip_suffix('*') {
        Some(prefix) => kind.starts_with(prefix),
        None => pattern == kind,
    }
}

fn expect(request: &ApprovalRequest, states: &[RequestState]) -> Result<(), CoreError> {
    if states.contains(&request.state) {
        return Ok(());
    }
    Err(refused(request, "não está no estado certo"))
}

fn refused(request: &ApprovalRequest, why: &str) -> CoreError {
    CoreError::invalid(format!(
        "O pedido {} está {} e {why}",
        request.address,
        request.state.as_str()
    ))
}

fn clean_word(value: &str, what: &str, max: usize) -> Result<String, CoreError> {
    let value = value.trim();
    let count = value.chars().count();
    if count == 0 || count > max || value.chars().any(char::is_whitespace) {
        return Err(CoreError::invalid(format!(
            "{what} tem de 1 a {max} caracteres, sem espaços"
        )));
    }
    Ok(value.to_owned())
}

fn clean_runner(runner: &str) -> Result<String, CoreError> {
    clean_word(runner, "O nome do runner", 80)
}

pub(crate) fn request(tx: &dyn Tx, ws: &str, id: &str) -> Result<ApprovalRequest, CoreError> {
    get_request(tx, ws, id)?.ok_or_else(|| CoreError::not_found(format!("O pedido {id}")))
}

pub(crate) fn get_request(
    tx: &dyn Tx,
    ws: &str,
    id: &str,
) -> Result<Option<ApprovalRequest>, CoreError> {
    let id = id.strip_prefix("morgan://request/").unwrap_or(id);
    get::<ApprovalRequest>(tx, ws, RecordKind::Request, id)
}

/// A thread's requests, oldest first.
pub(crate) fn of_thread(
    tx: &dyn Tx,
    ws: &str,
    agent: &str,
    thread: &str,
) -> Result<Vec<ApprovalRequest>, CoreError> {
    let mut found: Vec<ApprovalRequest> = all(tx, ws, RecordKind::Request, Some(agent))?;
    found.retain(|request| request.thread_id == thread);
    found.sort_by(|a, b| (a.created_at, &a.id).cmp(&(b.created_at, &b.id)));
    Ok(found)
}

/// How many of a thread's requests wait for the person.
pub(crate) fn parked_in(
    tx: &dyn Tx,
    ws: &str,
    agent: &str,
    thread: &str,
) -> Result<u32, CoreError> {
    let parked = of_thread(tx, ws, agent, thread)?
        .into_iter()
        .filter(|request| request.state == RequestState::Parked)
        .count();
    Ok(u32::try_from(parked).unwrap_or(u32::MAX))
}

fn request_ref(request: &ApprovalRequest) -> RecordRef<'_> {
    RecordRef {
        kind: RecordKind::Request,
        id: &request.id,
        board: &request.agent_id,
    }
}
