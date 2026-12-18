//! Write tokens. An agent asks for a token of one board, passes it on every write and gives it back
//! when its work ends. Several agents hold tokens on the same board at once; what one holds is notes:
//! the notes it names when it asks, creates or first writes. While its token is active, no other agent
//! writes those notes, nor lines that touch them. The person at the app needs no token and is never
//! blocked. A token is a lease: it ends after [`TOKEN_TTL`] without use, and when its agent's
//! connection closes; the notes it held are free again.

use std::collections::{BTreeSet, HashMap};

use morgan_protocol::{Address, Author, Millis, Work, WriteToken};

use crate::items::{live_board, live_note};
use crate::rights::{ASK, Grant, Right};
use crate::{Core, CoreError, Ctx};

/// How long a token lives without use. Each write renews it.
pub const TOKEN_TTL: Millis = 10 * 60 * 1000;

struct Lease {
    /// The work's id, kept on each change made with the token. Unlike the token, it is not secret.
    work: String,
    token: String,
    workspace: String,
    board: String,
    /// The notes the token holds, by id.
    notes: BTreeSet<String>,
    holder: Author,
    connection: Option<String>,
    started_at: Millis,
    expires_at: Millis,
}

impl Lease {
    fn work(&self, ended_at: Option<Millis>) -> Work {
        Work {
            id: self.work.clone(),
            board: self.board.clone(),
            author: self.holder.clone(),
            started_at: self.started_at,
            ended_at,
        }
    }

    fn issued(&self) -> WriteToken {
        WriteToken {
            token: self.token.clone(),
            board: Address::board(&self.board),
            work: self.work.clone(),
            notes: self.notes.iter().map(|note| Address::note(note)).collect(),
            expires_at: self.expires_at,
        }
    }

    fn is(&self, ctx: &Ctx, token: &str) -> bool {
        self.workspace == ctx.workspace && self.token == token && self.connection == ctx.connection
    }

    /// Whether the lease is another agent's, in `ctx`'s workspace. An agent's own tokens, on the
    /// same connection, never stand in its way.
    fn of_another(&self, ctx: &Ctx) -> bool {
        self.workspace == ctx.workspace
            && (self.connection.is_none() || self.connection != ctx.connection)
    }
}

/// The active leases.
#[derive(Default)]
pub(crate) struct Leases {
    leases: Vec<Lease>,
}

impl Leases {
    /// Ends the leases `ends` picks, and gives back their works, ended at `at`.
    fn end(&mut self, at: Millis, ends: impl Fn(&Lease) -> bool) -> Vec<Work> {
        let mut ended = Vec::new();
        self.leases.retain(|lease| {
            let ends = ends(lease);
            if ends {
                ended.push(lease.work(Some(at)));
            }
            !ends
        });
        ended
    }

    fn drop_expired(&mut self, at: Millis) -> Vec<Work> {
        self.end(at, |lease| lease.expires_at <= at)
    }

    /// The right of `ctx`, renewing its token. Expired leases must be dropped first.
    fn right(&mut self, ctx: &Ctx, at: Millis) -> Result<Right, CoreError> {
        if ctx.author == Author::Person {
            return Ok(Right::Any);
        }
        let Some(token) = &ctx.token else {
            return Ok(Right::NewBoardOnly);
        };
        let Some(lease) = self.leases.iter_mut().find(|lease| lease.is(ctx, token)) else {
            return Err(CoreError::invalid(format!(
                "token inválido ou vencido; {ASK}"
            )));
        };
        lease.expires_at = at + TOKEN_TTL;
        let (work, board) = (lease.work.clone(), lease.board.clone());
        let others = || self.leases.iter().filter(|other| other.of_another(ctx));
        Ok(Right::Token(Grant {
            taken: others()
                .flat_map(|other| other.notes.iter().map(|note| (note.clone(), name(other))))
                .collect(),
            shared: others()
                .map(|other| (other.board.clone(), name(other)))
                .collect(),
            boards: vec![board],
            work,
        }))
    }

    /// The holder of each of `notes` that another agent holds.
    fn holders(&self, ctx: &Ctx, notes: &[String]) -> HashMap<String, String> {
        self.leases
            .iter()
            .filter(|lease| lease.of_another(ctx))
            .flat_map(|lease| {
                notes
                    .iter()
                    .filter(|note| lease.notes.contains(*note))
                    .map(|note| (note.clone(), name(lease)))
            })
            .collect()
    }

    /// The right of an agent writing a diagram's batch with no token on `board`: no lock, so only the
    /// notes other agents' tokens hold are refused.
    pub(crate) fn diagram_right(&self, ctx: &Ctx, board: &str) -> Right {
        let others = || self.leases.iter().filter(|other| other.of_another(ctx));
        Right::Diagram(Grant {
            taken: others()
                .flat_map(|other| other.notes.iter().map(|note| (note.clone(), name(other))))
                .collect(),
            shared: HashMap::new(),
            boards: vec![board.to_owned()],
            work: String::new(),
        })
    }

    /// Records that `work`'s token now holds `notes`, which it just wrote.
    pub(crate) fn claim(&mut self, work: &str, notes: BTreeSet<String>) {
        if let Some(lease) = self.leases.iter_mut().find(|lease| lease.work == work) {
            lease.notes.extend(notes);
        }
    }
}

impl Core {
    /// The right of `ctx` to write, renewing its token.
    pub(crate) fn right(&mut self, ctx: &Ctx, at: Millis) -> Result<Right, CoreError> {
        self.expire_tokens_at(at);
        self.leases.right(ctx, at)
    }

    /// The right of `ctx` to write a diagram's batch on `board`. The person has the right to anything.
    pub(crate) fn diagram_right(&mut self, ctx: &Ctx, board: &str, at: Millis) -> Right {
        self.expire_tokens_at(at);
        match ctx.author {
            Author::Person => Right::Any,
            Author::Agent { .. } => self.leases.diagram_right(ctx, board),
        }
    }

    fn ended(&self, works: Vec<Work>) {
        for work in works {
            self.events.work(work);
        }
    }

    fn expire_tokens_at(&mut self, at: Millis) {
        let ended = self.leases.drop_expired(at);
        self.ended(ended);
    }

    /// Ends the tokens unused for [`TOKEN_TTL`]. The daemon calls it now and then.
    pub fn expire_tokens(&mut self) {
        self.expire_tokens_at(self.now());
    }

    /// The agents' works in progress, oldest first.
    pub fn works(&self, ctx: &Ctx) -> Vec<Work> {
        let mut works: Vec<Work> = self
            .leases
            .leases
            .iter()
            .filter(|lease| lease.workspace == ctx.workspace)
            .map(|lease| lease.work(None))
            .chain(self.run_works(ctx))
            .collect();
        works.sort_by(|a, b| (a.started_at, &a.id).cmp(&(b.started_at, &b.id)));
        works
    }

    /// A write token for `board`, holding `notes` (ids of notes on the board). An agent that already
    /// holds a token of the board on this connection gets it back renewed, holding `notes` too. If
    /// another agent holds any of `notes`, nothing is held and the request is refused.
    pub fn acquire_token(
        &mut self,
        ctx: &Ctx,
        board: &str,
        notes: &[String],
    ) -> Result<WriteToken, CoreError> {
        let at = self.now();
        self.check_notes(ctx, board, notes)?;
        self.expire_tokens_at(at);
        let mine = self.leases.leases.iter().position(|lease| {
            lease.workspace == ctx.workspace
                && lease.board == board
                && lease.connection.is_some()
                && lease.connection == ctx.connection
        });
        if let Some((note, holder)) = self.leases.holders(ctx, notes).iter().next() {
            return Err(CoreError::Locked(format!(
                "{holder} está escrevendo na nota morgan://note/{note}; tente de novo quando terminar"
            )));
        }
        let at_index = match mine {
            Some(index) => index,
            None => self.start_lease(ctx, board, at),
        };
        let lease = &mut self.leases.leases[at_index];
        lease.expires_at = at + TOKEN_TTL;
        lease.notes.extend(notes.iter().cloned());
        Ok(lease.issued())
    }

    /// The board is live, and each note is a live note of it.
    fn check_notes(&mut self, ctx: &Ctx, board: &str, notes: &[String]) -> Result<(), CoreError> {
        let tx = self.store.begin()?;
        live_board(tx.as_ref(), &ctx.workspace, board)?;
        for id in notes {
            if live_note(tx.as_ref(), &ctx.workspace, id)?.board_id != board {
                return Err(CoreError::invalid(format!(
                    "a nota morgan://note/{id} não está no quadro morgan://board/{board}"
                )));
            }
        }
        Ok(())
    }

    /// Starts a lease and its work, and gives its index.
    fn start_lease(&mut self, ctx: &Ctx, board: &str, at: Millis) -> usize {
        let lease = Lease {
            work: crate::new_id(),
            token: crate::new_id(),
            workspace: ctx.workspace.clone(),
            board: board.to_owned(),
            notes: BTreeSet::new(),
            holder: ctx.author.clone(),
            connection: ctx.connection.clone(),
            started_at: at,
            expires_at: at + TOKEN_TTL,
        };
        self.events.work(lease.work(None));
        self.leases.leases.push(lease);
        self.leases.leases.len() - 1
    }

    /// Gives a token back, freeing its notes. A token that is unknown or already over is fine.
    pub fn release_token(&mut self, ctx: &Ctx, token: &str) {
        let ended = self.leases.end(self.now(), |lease| lease.is(ctx, token));
        self.ended(ended);
    }

    /// Gives back every token of a connection that closed.
    pub fn release_connection(&mut self, connection: &str) {
        let ended = self.leases.end(self.now(), |lease| {
            lease.connection.as_deref() == Some(connection)
        });
        self.ended(ended);
    }
}

fn name(lease: &Lease) -> String {
    match &lease.holder {
        Author::Person => "A pessoa".to_owned(),
        Author::Agent { name } => name.clone(),
    }
}
