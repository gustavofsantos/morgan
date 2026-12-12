//! Fractional order keys: strings that sort as the cards of a column do, so a card moves by
//! writing one key between its new neighbours. The in-memory client has the same function.

const DIGITS: &[u8] = b"0123456789abcdefghijklmnopqrstuvwxyz";
const BASE: usize = DIGITS.len();

fn digit(key: &[u8], at: usize) -> usize {
    key.get(at)
        .and_then(|byte| DIGITS.iter().position(|digit| digit == byte))
        .unwrap_or(0)
}

/// A key after `low` and before `high`; no bound means the start or the end. The key never ends in
/// `0`, so there is always room before it.
pub fn between(low: Option<&str>, high: Option<&str>) -> String {
    let low = low.unwrap_or("").as_bytes();
    let mut high = high.map(str::as_bytes);
    let mut key = Vec::new();
    let mut at = 0;
    loop {
        let a = digit(low, at);
        let b = match high {
            Some(high) if at < high.len().max(low.len()) => digit(high, at),
            _ => {
                high = None;
                BASE
            }
        };
        if b > a + 1 {
            key.push(DIGITS[(a + b) / 2]);
            return String::from_utf8(key).unwrap_or_default();
        }
        key.push(DIGITS[a]);
        if b == a + 1 {
            high = None;
        }
        at += 1;
    }
}

#[cfg(test)]
mod tests {
    use super::between;

    #[test]
    fn keys_sort_between_their_bounds() {
        let first = between(None, None);
        let after = between(Some(&first), None);
        let before = between(None, Some(&first));
        let middle = between(Some(&before), Some(&first));
        assert!(before < middle && middle < first && first < after);
        let tight = between(Some("a"), Some("b"));
        assert!("a" < tight.as_str() && tight.as_str() < "b");
        let end = between(Some("zz"), None);
        assert!(end.as_str() > "zz");
        let start = between(None, Some("01"));
        assert!(start.as_str() < "01" && !start.ends_with('0'));
    }

    #[test]
    fn many_inserts_at_the_top_stay_in_order() {
        let mut keys = vec![between(None, None)];
        for _ in 0..200 {
            let top = between(None, Some(&keys[0]));
            assert!(top < keys[0] && !top.ends_with('0'));
            keys.insert(0, top);
        }
    }
}
