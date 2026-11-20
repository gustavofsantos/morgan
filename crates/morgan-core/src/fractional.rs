//! Lexicographic fractional keys shared with the board UI.

const DIGITS: &[u8] = b"!0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

pub fn is_order_key(key: &str) -> bool {
    !key.is_empty() && !key.ends_with('!') && key.bytes().all(|byte| DIGITS.contains(&byte))
}

fn digit(byte: u8) -> usize {
    DIGITS.iter().position(|value| *value == byte).unwrap()
}

/// Returns a key strictly between two bounds. Missing bounds are unbounded.
/// Invalid or unordered bounds return None.
pub fn key_between(lower: Option<&str>, upper: Option<&str>) -> Option<String> {
    if lower.is_some_and(|key| !is_order_key(key))
        || upper.is_some_and(|key| !is_order_key(key))
        || matches!((lower, upper), (Some(a), Some(b)) if a >= b)
    {
        return None;
    }

    let lower = lower.unwrap_or_default();
    let mut result = String::new();
    if let Some(upper) = upper {
        let lower = lower.as_bytes();
        for (index, high) in upper.bytes().enumerate() {
            let low = lower.get(index).copied().unwrap_or(DIGITS[0]);
            let (low_index, high_index) = (digit(low), digit(high));
            if low_index == high_index {
                result.push(low as char);
                continue;
            }
            if high_index - low_index > 1 {
                result.push(DIGITS[(low_index + high_index) / 2] as char);
                return Some(result);
            }

            result.push(low as char);
            return Some(after(result, lower.get(index + 1..).unwrap_or_default()));
        }
        unreachable!("ordered bounds must diverge before the upper bound ends");
    }

    Some(after(result, lower.as_bytes()))
}

fn after(mut prefix: String, suffix: &[u8]) -> String {
    if let Some(index) = suffix
        .iter()
        .rposition(|byte| *byte != DIGITS[DIGITS.len() - 1])
    {
        prefix.push_str(std::str::from_utf8(&suffix[..index]).unwrap());
        prefix.push(DIGITS[digit(suffix[index]) + 1] as char);
    } else {
        prefix.push_str(std::str::from_utf8(suffix).unwrap());
        prefix.push(DIGITS[DIGITS.len() / 2] as char);
    }
    prefix
}
