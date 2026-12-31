//! Writing what the owner built in the window.

use morgan_issues_model::{Access, Auth, Automation, ErrorCode, Failure, Step};

use crate::approval::{self, Standing};
use crate::folder;
use crate::parse::{parse, write};
use crate::refusal::{owner, refused};
use crate::runner::Runner;

impl Runner {
    /// Gives the id it was kept under. It stays on only while turning it on would not have to be
    /// asked about again.
    pub(crate) fn save(
        &self,
        auth: &Auth,
        id: Option<&str>,
        automation: &Automation,
    ) -> Result<String, Failure> {
        owner(auth, "changes an automation")?;
        let dir = &self.means.dir;
        let internal = |error: std::io::Error| refused(ErrorCode::Internal, error.to_string());
        // One that is on stays on through what the owner changes, unless that asks for new leave.
        let (id, on) = match id {
            Some(id) => {
                let yaml = folder::read(dir, id)
                    .map_err(|error| refused(ErrorCode::NotFound, format!("`{id}`: {error}")))?;
                let on = approval::standing(dir, id, &yaml) == Standing::On;
                (id.to_owned(), on.then(|| parse(&yaml).ok()).flatten())
            }
            None => (self.unused(&automation.name)?, None),
        };
        // One not ready stays on too: it does not start until it is.
        let stays = on.is_some_and(|before| before_covers(&before, automation));
        let yaml = written(automation).map_err(|error| refused(ErrorCode::Invalid, error))?;
        folder::fits(&yaml).map_err(internal)?;
        folder::save(dir, &id, &yaml).map_err(internal)?;
        if stays {
            approval::turn_on(dir, &id, &yaml).map_err(internal)?;
        }
        self.tick();
        Ok(id)
    }

    /// An id made of the name, not yet taken.
    fn unused(&self, name: &str) -> Result<String, Failure> {
        if name.trim().is_empty() {
            return Err(refused(ErrorCode::Invalid, "give it a name".to_owned()));
        }
        let letters: String = name
            .trim()
            .chars()
            .map(|letter| match letter.to_ascii_lowercase() {
                letter if letter.is_ascii_alphanumeric() => letter,
                _ => '-',
            })
            .collect();
        let words: Vec<_> = letters.split('-').filter(|word| !word.is_empty()).collect();
        let base = if words.is_empty() {
            "automation".to_owned()
        } else {
            words.join("-")
        };
        let taken = folder::ids(&self.means.dir)
            .map_err(|error| refused(ErrorCode::Internal, error.to_string()))?;
        let numbered = (2..).map(|number| format!("{base}-{number}"));
        let mut ids = std::iter::once(base.clone()).chain(numbered);
        // A disk that ignores case would take one for the other.
        // A broken file is listed with its extension, and any of them holds the name.
        let taken: Vec<_> = taken
            .iter()
            .map(|one| {
                let one = one.to_ascii_lowercase();
                let stem = one
                    .strip_suffix(".yaml")
                    .or_else(|| one.strip_suffix(".yml"));
                stem.unwrap_or(&one).to_owned()
            })
            .collect();
        ids.find(|id| !taken.contains(id))
            .ok_or_else(|| refused(ErrorCode::Internal, "no id is free".to_owned()))
    }
}

/// The file's text: whether it is on is not said there.
fn written(automation: &Automation) -> Result<String, String> {
    let yaml = write(automation)?;
    let kept = yaml.lines().filter(|line| !line.starts_with("enabled:"));
    Ok(kept.collect::<Vec<_>>().join("\n") + "\n")
}

/// Whether what was allowed when it was turned on still covers it: one that can do anything on
/// this computer is asked about again after any change to when or what it does.
fn before_covers(before: &Automation, after: &Automation) -> bool {
    !anything(&after.steps) || (before.when == after.when && before.steps == after.steps)
}

fn anything(steps: &[Step]) -> bool {
    steps.iter().any(|step| match step {
        Step::Run(_) => true,
        Step::Agent(agent) => agent.access == Access::RunCommands,
        Step::Parallel(steps) => anything(steps),
        Step::If(condition) => anything(&condition.then) || anything(&condition.otherwise),
        Step::Ask(ask) => anything(&ask.yes) || anything(&ask.no),
        Step::Move(_) | Step::Comment(_) | Step::File(_) => false,
    })
}
