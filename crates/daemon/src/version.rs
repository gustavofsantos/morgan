/// Whether version `a` is newer than `b`, comparing dotted numbers (`0.10.0` > `0.9.3`).
pub fn is_newer(a: &str, b: &str) -> bool {
    parse(a) > parse(b)
}

fn parse(version: &str) -> Vec<u64> {
    version
        .split(['.', '-', '+'])
        .map_while(|part| part.parse().ok())
        .collect()
}
