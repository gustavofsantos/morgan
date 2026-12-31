//! What a request to the runner is refused with.

use morgan_issues_model::{Auth, ErrorCode, Failure};

pub(crate) fn owner(auth: &Auth, what: &str) -> Result<(), Failure> {
    if *auth == Auth::Owner {
        return Ok(());
    }
    Err(refused(ErrorCode::Denied, format!("only the owner {what}")))
}

pub(crate) fn refused(code: ErrorCode, message: String) -> Failure {
    Failure { code, message }
}
