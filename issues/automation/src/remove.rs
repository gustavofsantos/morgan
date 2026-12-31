//! Deleting an automation: its file and what turned it on. Its runs stay.

use morgan_issues_model::{Auth, ErrorCode, Failure};

use crate::refusal::{owner, refused};
use crate::runner::Runner;
use crate::{approval, folder};

impl Runner {
    pub(crate) fn remove(&self, auth: &Auth, id: &str) -> Result<(), Failure> {
        owner(auth, "deletes an automation")?;
        if self.running(id) {
            let why = "it is running: stop its run first".to_owned();
            return Err(refused(ErrorCode::Held, why));
        }
        let dir = &self.means.dir;
        folder::remove(dir, id)
            .map_err(|error| refused(ErrorCode::NotFound, format!("`{id}`: {error}")))?;
        approval::turn_off(dir, id)
            .map_err(|error| refused(ErrorCode::Internal, error.to_string()))?;
        self.tick();
        Ok(())
    }
}
