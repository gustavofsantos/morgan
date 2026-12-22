//! The arguments of a `morgan` command: words, `--flag value`, `--flag=value` and bare `--flag`.

use std::collections::HashMap;

/// A command line after the command's own name.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Args {
    pub words: Vec<String>,
    flags: HashMap<String, Option<String>>,
}

/// Flags that take no value.
const SWITCHES: [&str; 3] = ["json", "needs-you", "help"];

impl Args {
    pub fn parse(raw: &[String]) -> Result<Self, String> {
        let mut args = Self::default();
        let mut rest = raw.iter();
        while let Some(word) = rest.next() {
            let Some(flag) = word.strip_prefix("--").filter(|flag| !flag.is_empty()) else {
                args.words.push(word.clone());
                continue;
            };
            let (name, value) = match flag.split_once('=') {
                Some((name, value)) => (name, Some(value.to_owned())),
                None if SWITCHES.contains(&flag) => (flag, None),
                None => match rest.next() {
                    Some(value) => (flag, Some(value.clone())),
                    None => return Err(format!("--{flag} needs a value")),
                },
            };
            args.flags.insert(name.to_owned(), value);
        }
        Ok(args)
    }

    pub fn has(&self, name: &str) -> bool {
        self.flags.contains_key(name)
    }

    pub fn value(&self, name: &str) -> Option<&str> {
        self.flags.get(name).and_then(Option::as_deref)
    }

    pub fn word(&self, at: usize) -> Option<&str> {
        self.words.get(at).map(String::as_str)
    }

    /// The flags that are not among `known`, to refuse a typo.
    pub fn unknown(&self, known: &[&str]) -> Option<String> {
        let mut extra: Vec<&String> = self
            .flags
            .keys()
            .filter(|name| !known.contains(&name.as_str()) && name.as_str() != "json")
            .collect();
        extra.sort();
        extra.first().map(|name| format!("--{name}"))
    }
}
