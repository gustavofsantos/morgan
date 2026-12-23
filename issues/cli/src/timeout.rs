use std::str::FromStr;
use std::time::Duration;

/// How long to wait, written `30s`, `10m` or `2h`.
#[derive(Clone, Copy, Debug)]
pub struct Timeout(pub(crate) Duration);

impl FromStr for Timeout {
    type Err = String;

    fn from_str(text: &str) -> Result<Self, Self::Err> {
        let wrong = || format!("`{text}` is not a time such as 30s, 10m or 2h");
        let (seconds, number) = [('s', 1), ('m', 60), ('h', 3600)]
            .into_iter()
            .find_map(|(unit, seconds)| Some((seconds, text.strip_suffix(unit)?)))
            .ok_or_else(wrong)?;
        let count: u32 = number.parse().map_err(|_| wrong())?;
        Ok(Self(Duration::from_secs(u64::from(count) * seconds)))
    }
}
