//! What starts an automation by itself: an issue entering a column, or a time of the day. Only the
//! enabled ones start, and a time that passed with nobody running is not made up for.

use std::sync::atomic::Ordering;

use jiff::ZonedDateTime;
use jiff::civil::Weekday as Day;
use morgan_issues_model::{Automation, IssueKey, Trigger, Weekday};

use crate::approval::{self, Standing};
use crate::parse::parse;
use crate::record::now;
use crate::runner::Runner;
use crate::{folder, history};

/// The most one automation is started by agents within `WINDOW`.
const STARTS_MAX: usize = 20;
/// Ten minutes, in milliseconds.
const WINDOW: u64 = 10 * 60 * 1000;

impl Runner {
    /// An issue is now in `column` of `board`, moved or created by the owner or an agent. What a run
    /// itself moves never gets here.
    pub fn entered(&self, issue: IssueKey, board: &str, column: &str, by_agent: bool) {
        // An agent writing while a run works on the issue is taken for the run's own.
        if by_agent && self.working_on(issue) {
            return;
        }
        for (id, automation) in self.enabled() {
            let Trigger::Column {
                board: on,
                column: at,
            } = automation.when
            else {
                continue;
            };
            if on == board && at == column && !(by_agent && self.too_often(&id)) {
                // One that is not ready says so in the list; one already on the issue goes on.
                drop(self.launch(&id, Some(issue)));
            }
        }
    }

    /// Starts what is due at this minute. To be called several times a minute.
    pub fn tick(&self) {
        self.tick_at(&ZonedDateTime::now());
    }

    /// [`Runner::tick`] at a given moment.
    pub fn tick_at(&self, now: &ZonedDateTime) {
        let time = now.strftime("%H:%M").to_string();
        let minute = now.timestamp().as_millisecond()
            - i64::from(now.second()) * 1000
            - i64::from(now.millisecond());
        let minute = u64::try_from(minute).unwrap_or_default();
        let mut scheduled = false;
        for (id, automation) in self.enabled() {
            let Trigger::Schedule { days, at } = automation.when else {
                continue;
            };
            scheduled = true;
            let today = weekday(now.weekday());
            if at == time && (days.is_empty() || days.contains(&today)) && !self.ran(&id, minute) {
                drop(self.launch(&id, None));
            }
        }
        self.scheduled.store(scheduled, Ordering::SeqCst);
    }

    fn enabled(&self) -> Vec<(String, Automation)> {
        let dir = &self.means.dir;
        let ids = folder::ids(dir).unwrap_or_default();
        ids.into_iter()
            .filter_map(|id| {
                let yaml = folder::read(dir, &id).ok()?;
                let on = approval::standing(dir, &id, &yaml) == Standing::On;
                let automation = parse(&yaml).ok()?;
                on.then_some((id, automation))
            })
            .collect()
    }

    /// Agents that keep moving issues into a column could start it for ever.
    fn too_often(&self, id: &str) -> bool {
        let since = now().saturating_sub(WINDOW);
        let runs = history::list(&self.means.dir, Some(id));
        runs.is_ok_and(|runs| {
            runs.iter().filter(|run| run.started_at >= since).count() >= STARTS_MAX
        })
    }

    /// Whether a run of it started since `moment`.
    fn ran(&self, id: &str, moment: u64) -> bool {
        let runs = history::list(&self.means.dir, Some(id));
        runs.is_ok_and(|runs| runs.iter().any(|run| run.started_at >= moment))
    }
}

const fn weekday(day: Day) -> Weekday {
    match day {
        Day::Monday => Weekday::Mon,
        Day::Tuesday => Weekday::Tue,
        Day::Wednesday => Weekday::Wed,
        Day::Thursday => Weekday::Thu,
        Day::Friday => Weekday::Fri,
        Day::Saturday => Weekday::Sat,
        Day::Sunday => Weekday::Sun,
    }
}
