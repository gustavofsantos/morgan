//! Write tokens. An agent asks for a token of one board, passes it on every write to that board and
//! gives it back when its work ends. While a token is active, no other agent writes to the board.
//! The person at the app needs no token and is never blocked. A token is a lease: it ends after
//! [`TOKEN_TTL`] without use, and when its agent's connection closes.

use std::collections::HashMap;

use morgan_protocol::{Author, Millis, WriteToken};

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
    expires_at: Millis,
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
    /// An agent with a token: the token's board.
    Board { work: String, board: String },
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
            Self::Board { board, .. } if board == record.board => Ok(()),
            Self::Board { board, .. } => Err(CoreError::invalid(format!(
                "este token é do quadro morgan://board/{board}; para escrever em outro quadro, {ASK}"
            ))),
            Self::NewBoardOnly if creates && record.kind == RecordKind::Board => Ok(()),
            Self::NewBoardOnly => Err(CoreError::invalid(format!(
                "escrever num quadro pede um token de escrita: {ASK} e passe o token"
            ))),
        }
    }
}

impl Leases {
    fn drop_expired(&mut self, at: Millis) {
        self.by_board.retain(|_, lease| lease.expires_at > at);
    }

    /// The right of `ctx`, renewing its token.
    pub fn right(&mut self, ctx: &Ctx, at: Millis) -> Result<Right, CoreError> {
        if ctx.author == Author::Person {
            return Ok(Right::Any);
        }
        let Some(token) = &ctx.token else {
            return Ok(Right::NewBoardOnly);
        };
        self.drop_expired(at);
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
            board: board.clone(),
        })
    }

    /// Gives back every token of a connection.
    pub fn release_connection(&mut self, connection: &str) {
        self.by_board
            .retain(|_, lease| lease.connection.as_deref() != Some(connection));
    }
}

impl Core {
    /// A write token for `board`. The agent that holds the board's token gets it back renewed;
    /// another agent is refused while it is active.
    pub fn acquire_token(&mut self, ctx: &Ctx, board: &str) -> Result<WriteToken, CoreError> {
        let at = self.now();
        {
            let tx = self.store.begin()?;
            live_board(tx.as_ref(), &ctx.workspace, board)?;
        }
        self.leases.drop_expired(at);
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
            expires_at: at + TOKEN_TTL,
        };
        let token = issued(board, &lease);
        self.leases.by_board.insert(key, lease);
        Ok(token)
    }

    /// Gives a token back. A token that is unknown or already over is fine.
    pub fn release_token(&mut self, ctx: &Ctx, token: &str) {
        self.leases.by_board.retain(|(ws, _), lease| {
            !(ws == &ctx.workspace && lease.token == token && lease.connection == ctx.connection)
        });
    }

    /// Gives back every token of a connection that closed.
    pub fn release_connection(&mut self, connection: &str) {
        self.leases.release_connection(connection);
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
