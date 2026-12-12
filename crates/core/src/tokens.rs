//! Write tokens. An agent asks for a token of one board, passes it on every write to that board and
//! gives it back when its work ends. While a token is active, no other agent writes to the board.
//! The person at the app needs no token and is never blocked. A token is a lease: it ends after
//! [`TOKEN_TTL`] without use, and when its agent's connection closes.

use std::collections::HashMap;

use morgan_protocol::{Author, Millis, Work, WriteToken};

use crate::items::live_board;
use crate::{Core, CoreError, Ctx, RecordKind, RecordRef};

/// How long a token lives without use. Each write renews it.
pub const TOKEN_TTL: Millis = 10 * 60 * 1000;

const ASK: &str = "peça um token do quadro com token_acquire";

struct Lease {
    /// The work's id, kept on each change made with the token. Unlike the token, it is not secret.
    work: String,
    token: String,
    holder: Author,
    connection: Option<String>,
    started_at: Millis,
    expires_at: Millis,
}

impl Lease {
    fn work(&self, board: &str, ended_at: Option<Millis>) -> Work {
        Work {
            id: self.work.clone(),
            board: board.to_owned(),
            author: self.holder.clone(),
            started_at: self.started_at,
            ended_at,
        }
    }
}

/// The active leases, by workspace and board.
#[derive(Default)]
pub(crate) struct Leases {
    by_board: HashMap<(String, String), Lease>,
}

/// What a writer may write.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum Right {
    /// The person: anything.
    Any,
    /// An agent with a token: the token's board, and the taskboard a note is sent to.
    Board { work: String, boards: Vec<String> },
    /// An agent without a token: only a new board.
    NewBoardOnly,
}

impl Right {
    /// The work a change belongs to.
    pub fn work(&self) -> Option<String> {
        match self {
            Self::Board { work, .. } => Some(work.clone()),
            _ => None,
        }
    }

    /// Whether an op on `record` is allowed. `creates` tells an op that creates the record.
    pub fn allows(&self, record: RecordRef<'_>, creates: bool) -> Result<(), CoreError> {
        match self {
            Self::Any => Ok(()),
            Self::Board { boards, .. } if boards.iter().any(|board| board == record.board) => {
                Ok(())
            }
            Self::Board { boards, .. } => Err(CoreError::invalid(format!(
                "este token é do quadro morgan://board/{}; para escrever em outro quadro, {ASK}",
                boards.first().map(String::as_str).unwrap_or_default()
            ))),
            Self::NewBoardOnly if creates && record.kind == RecordKind::Board => Ok(()),
            Self::NewBoardOnly => Err(CoreError::invalid(format!(
                "escrever num quadro pede um token de escrita: {ASK} e passe o token"
            ))),
        }
    }
}

impl Leases {
    /// Ends the leases `ends` picks, and gives back their works, ended at `at`.
    fn end(&mut self, at: Millis, ends: impl Fn(&(String, String), &Lease) -> bool) -> Vec<Work> {
        let mut ended = Vec::new();
        self.by_board.retain(|key, lease| {
            let ends = ends(key, lease);
            if ends {
                ended.push(lease.work(&key.1, Some(at)));
            }
            !ends
        });
        ended
    }

    fn drop_expired(&mut self, at: Millis) -> Vec<Work> {
        self.end(at, |_, lease| lease.expires_at <= at)
    }

    /// The right of `ctx`, renewing its token. Expired leases must be dropped first.
    fn right(&mut self, ctx: &Ctx, at: Millis) -> Result<Right, CoreError> {
        if ctx.author == Author::Person {
            return Ok(Right::Any);
        }
        let Some(token) = &ctx.token else {
            return Ok(Right::NewBoardOnly);
        };
        let found = self.by_board.iter_mut().find(|((ws, _), lease)| {
            ws == &ctx.workspace && &lease.token == token && lease.connection == ctx.connection
        });
        let Some(((_, board), lease)) = found else {
            return Err(CoreError::invalid(format!(
                "token inválido ou vencido; {ASK}"
            )));
        };
        lease.expires_at = at + TOKEN_TTL;
        Ok(Right::Board {
            work: lease.work.clone(),
            boards: vec![board.clone()],
        })
    }

    /// Lets `right` also write to `board`, unless another agent holds that board's token.
    fn widen(&self, ctx: &Ctx, right: Right, board: &str) -> Result<Right, CoreError> {
        let Right::Board { work, mut boards } = right else {
            return Ok(right);
        };
        let key = (ctx.workspace.clone(), board.to_owned());
        if let Some(lease) = self.by_board.get(&key)
            && lease.connection != ctx.connection
        {
            return Err(CoreError::Locked(format!(
                "{} está escrevendo no quadro de destino; tente de novo quando terminar",
                holder_name(&lease.holder)
            )));
        }
        boards.push(board.to_owned());
        Ok(Right::Board { work, boards })
    }
}

impl Core {
    /// The right of `ctx` to write, renewing its token.
    pub(crate) fn right(&mut self, ctx: &Ctx, at: Millis) -> Result<Right, CoreError> {
        self.expire_tokens_at(at);
        self.leases.right(ctx, at)
    }

    /// Lets an agent writing with a token also write to `board`, the taskboard it sends a note to.
    pub(crate) fn widen(&self, ctx: &Ctx, right: Right, board: &str) -> Result<Right, CoreError> {
        self.leases.widen(ctx, right, board)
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
            .by_board
            .iter()
            .filter(|((ws, _), _)| ws == &ctx.workspace)
            .map(|((_, board), lease)| lease.work(board, None))
            .collect();
        works.sort_by(|a, b| (a.started_at, &a.id).cmp(&(b.started_at, &b.id)));
        works
    }

    /// A write token for `board`. The agent that holds the board's token gets it back renewed;
    /// another agent is refused while it is active.
    pub fn acquire_token(&mut self, ctx: &Ctx, board: &str) -> Result<WriteToken, CoreError> {
        let at = self.now();
        {
            let tx = self.store.begin()?;
            live_board(tx.as_ref(), &ctx.workspace, board)?;
        }
        self.expire_tokens_at(at);
        let key = (ctx.workspace.clone(), board.to_owned());
        if let Some(lease) = self.leases.by_board.get_mut(&key) {
            if lease.connection.is_none() || lease.connection != ctx.connection {
                return Err(CoreError::Locked(format!(
                    "{} está escrevendo neste quadro; tente de novo quando terminar",
                    holder_name(&lease.holder)
                )));
            }
            lease.expires_at = at + TOKEN_TTL;
            return Ok(issued(board, lease));
        }
        let lease = Lease {
            work: crate::new_id(),
            token: crate::new_id(),
            holder: ctx.author.clone(),
            connection: ctx.connection.clone(),
            started_at: at,
            expires_at: at + TOKEN_TTL,
        };
        let token = issued(board, &lease);
        self.events.work(lease.work(board, None));
        self.leases.by_board.insert(key, lease);
        Ok(token)
    }

    /// Gives a token back. A token that is unknown or already over is fine.
    pub fn release_token(&mut self, ctx: &Ctx, token: &str) {
        let ended = self.leases.end(self.now(), |(ws, _), lease| {
            ws == &ctx.workspace && lease.token == token && lease.connection == ctx.connection
        });
        self.ended(ended);
    }

    /// Gives back every token of a connection that closed.
    pub fn release_connection(&mut self, connection: &str) {
        let ended = self.leases.end(self.now(), |_, lease| {
            lease.connection.as_deref() == Some(connection)
        });
        self.ended(ended);
    }
}

fn issued(board: &str, lease: &Lease) -> WriteToken {
    WriteToken {
        token: lease.token.clone(),
        board: morgan_protocol::Address::board(board),
        work: lease.work.clone(),
        expires_at: lease.expires_at,
    }
}

fn holder_name(author: &Author) -> &str {
    match author {
        Author::Person => "A pessoa",
        Author::Agent { name } => name,
    }
}
