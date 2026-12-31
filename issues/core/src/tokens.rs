//! Write tokens. An agent asks for a token of one board or whiteboard under a name, passes it on every
//! write and gives it back. What a token holds is issues: no other agent writes them while it lives.

use std::collections::BTreeSet;

use morgan_issues_model::{Grant, IssueKey, Scope};

use crate::CoreError;

/// How long a token lives without a write, in milliseconds. Each write renews it.
pub const TOKEN_TTL: u64 = 10 * 60 * 1000;

#[derive(Clone, Debug)]
pub(crate) struct Lease {
    pub token: String,
    pub name: String,
    pub scope: Scope,
    pub holds: BTreeSet<IssueKey>,
    expires_at: u64,
}

impl Lease {
    /// One that only signs: it holds nothing and is not among the living.
    pub(crate) fn signing(name: &str) -> Self {
        Self {
            token: String::new(),
            name: name.to_owned(),
            scope: Scope::Board(String::new()),
            holds: BTreeSet::new(),
            expires_at: 0,
        }
    }

    pub(crate) fn grant(&self) -> Grant {
        Grant {
            token: self.token.clone(),
            name: self.name.clone(),
            scope: self.scope.clone(),
            holds: self.holds.iter().copied().collect(),
            expires_in_minutes: TOKEN_TTL / 60_000,
        }
    }
}

/// The tokens alive now. They live in the daemon's memory: a restart ends them all.
#[derive(Default)]
pub(crate) struct Leases {
    leases: Vec<Lease>,
}

impl Leases {
    pub(crate) fn expire(&mut self, now: u64) {
        self.leases.retain(|lease| lease.expires_at > now);
    }

    /// Starts a lease. A name in use is refused, so a name says which agent did what.
    pub(crate) fn request(
        &mut self,
        name: String,
        scope: Scope,
        issue: Option<IssueKey>,
        now: u64,
    ) -> Result<Grant, CoreError> {
        if self.leases.iter().any(|lease| lease.name == name) {
            return Err(CoreError::Denied(format!(
                "{name} is in use. Pick another name."
            )));
        }
        if let Some(key) = issue
            && let Some(holder) = self.holder(key)
        {
            return Err(CoreError::Held {
                holder: holder.to_owned(),
                what: key.to_string(),
            });
        }
        let lease = Lease {
            token: fresh_token()?,
            name,
            scope,
            holds: issue.into_iter().collect(),
            expires_at: now + TOKEN_TTL,
        };
        let grant = lease.grant();
        self.leases.push(lease);
        Ok(grant)
    }

    pub(crate) fn release(&mut self, token: &str) {
        self.leases.retain(|lease| lease.token != token);
    }

    /// Ends the tokens of what is gone, so that none writes on a later one of the same id.
    pub(crate) fn release_scope(&mut self, scope: &Scope) {
        self.leases.retain(|lease| lease.scope != *scope);
    }

    pub(crate) fn find(&self, token: &str) -> Option<&Lease> {
        self.leases.iter().find(|lease| lease.token == token)
    }

    /// The name holding an issue.
    pub(crate) fn holder(&self, key: IssueKey) -> Option<&str> {
        self.leases
            .iter()
            .find(|lease| lease.holds.contains(&key))
            .map(|lease| lease.name.as_str())
    }

    /// After a write: the token holds the issue written, if one was, and lives another [`TOKEN_TTL`].
    pub(crate) fn renew(&mut self, token: &str, key: Option<IssueKey>, now: u64) {
        if let Some(lease) = self.leases.iter_mut().find(|lease| lease.token == token) {
            lease.holds.extend(key);
            lease.expires_at = now + TOKEN_TTL;
        }
    }
}

fn fresh_token() -> Result<String, CoreError> {
    let mut bytes = [0_u8; 8];
    getrandom::fill(&mut bytes)
        .map_err(|error| CoreError::Invalid(format!("no randomness for a token: {error}")))?;
    Ok(format!("{:012x}", u64::from_be_bytes(bytes) >> 16))
}
