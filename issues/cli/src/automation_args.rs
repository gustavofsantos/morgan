//! The arguments of `mi automation`, and what its help says of an automation's file.

use clap::Subcommand;
use morgan_issues_model::IssueKey;

pub(crate) const AUTOMATION_FILE: &str = "\
An automation is `automations/<id>.yaml` in the data folder (MORGAN_ISSUES_HOME, or
~/.local/share/morgan-issues), the id in letters, digits, - and _:

  name: Review crew
  when: { column: { board: tasks, column: doing } }
  # or: when: manual
  # or: when: { schedule: { days: [mon, fri], at: \"09:00\" } }
  steps:
    - agent: { name: Look, prompt: Find bugs. }    # by: claude | cursor
                                                  # access: read_code | edit_code | run_commands
    - parallel: [ ... ]
    - if: { step: Look, says: bug, then: [ ... ], otherwise: [ ... ] }
    - ask: { question: Ship it?, yes: [ ... ], no: [ ... ] }
    - comment: \"{Look}\"    # an agent step's answer, by its name
    - move: needs-me
    - file: { board: tasks, title: Follow up, priority: low }
    - run: make test

Only the owner runs one, or turns it on to start by itself, in the window. Changing
the file of one that is on turns it off.";

#[derive(Debug, Subcommand)]
pub enum AutomationCommand {
    /// Every automation: what starts it, and whether it is ready.
    List,
    /// Its file, and what keeps it from running.
    Show { id: String },
    /// Say what is wrong with a file, kept among the others or not.
    Check { file: std::path::PathBuf },
    /// What running it would do. Nothing is changed and no agent is called.
    Plan {
        id: String,
        /// The issue it would act on.
        #[arg(long)]
        issue: Option<IssueKey>,
    },
    /// The runs, newest first, with what each step answered. Only the owner starts one.
    Runs { id: Option<String> },
}
