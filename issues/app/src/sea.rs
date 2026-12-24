//! The sea an empty board shows, drawn as text: one frame for each tick.

use std::f64::consts::PI;

const WIDTH: i32 = 56;
const HEIGHT: usize = 15;
/// For how many ticks the cannon's ball is in the air.
const FLIGHT: u32 = 14;

/// In a sprite, a space lets what is behind show and a comma paints a blank over it.
struct Grid(Vec<Vec<char>>);

impl Grid {
    fn put(&mut self, x: i32, y: i32, sprite: &str) {
        let Some(row) = usize::try_from(y).ok().and_then(|y| self.0.get_mut(y)) else {
            return;
        };
        for (at, mark) in (x..).zip(sprite.chars()) {
            let cell = usize::try_from(at).ok().and_then(|at| row.get_mut(at));
            if let Some(cell) = cell.filter(|_| mark != ' ') {
                *cell = if mark == ',' { ' ' } else { mark };
            }
        }
    }

    /// Draws only where nothing else is.
    fn fill(&mut self, x: i32, y: usize, mark: char) {
        let row = self.0.get_mut(y);
        let cell = row.and_then(|row| usize::try_from(x).ok().and_then(|x| row.get_mut(x)));
        if let Some(cell) = cell.filter(|cell| **cell == ' ') {
            *cell = mark;
        }
    }
}

/// The rows of the scene at `tick`. `shot` is the tick the cannon was last fired on.
pub fn sea(tick: u32, shot: Option<u32>) -> Vec<String> {
    let mut grid = Grid(vec![vec![' '; WIDTH.unsigned_abs() as usize]; HEIGHT]);
    let beat = |every: u32| (tick / every) % 2 == 1;
    let bob = i32::from(beat(7));
    let (x, y) = (18, 2 + bob);
    sky(&mut grid, tick, &beat);
    ship(&mut grid, x, y, beat(3));
    water(&mut grid, tick, x, bob);
    // A message in a bottle, drifting by.
    grid.put(WIDTH + 8 - cycle(tick / 2, WIDTH + 40), 13, "c[___]");
    if let Some(since) = shot.and_then(|shot| tick.checked_sub(shot)) {
        cannon(&mut grid, x + 17, y + 7, since);
    }
    grid.0
        .into_iter()
        .map(|row| row.into_iter().collect::<String>().trim_end().to_owned())
        .collect()
}

/// `tick` counted around `length`.
fn cycle(tick: u32, length: i32) -> i32 {
    i32::try_from(tick % length.unsigned_abs()).unwrap_or_default()
}

/// The sun and two gulls.
fn sky(grid: &mut Grid, tick: u32, beat: &impl Fn(u32) -> bool) {
    grid.put(46, 1, "_");
    grid.put(45, 2, "( )");
    let gull = cycle(tick / 2, WIDTH + 20) - 6;
    let wings = if beat(3) { "v" } else { "-" };
    grid.put(gull, 2 + i32::from(beat(9)), wings);
    grid.put(gull - 5, 4, if beat(4) { "-" } else { "v" });
}

fn ship(grid: &mut Grid, x: i32, y: i32, flutter: bool) {
    let sprite = [
        (8, if flutter { "|>" } else { "|~" }),
        (8, "|"),
        (7, "/|\\"),
        (6, "/,|,\\"),
        (5, "/,,|,,\\"),
        (4, "/___|___\\"),
        (1, "_______|_______"),
        (0, "\\,,,o,,,o,,,o,,,/"),
        (1, "\\_____________/"),
    ];
    for (line, (indent, part)) in (y..).zip(sprite) {
        grid.put(x + indent, line, part);
    }
}

fn water(grid: &mut Grid, tick: u32, ship: i32, bob: i32) {
    let waves = [
        "~    ~~      ~   ",
        "  ~~     ~     ~~ ",
        "    ~      ~~  ~   ",
    ];
    // The nearer the wave, the faster it goes by.
    for ((row, wave), slowness) in (11..).zip(waves).zip([3, 2, 1]) {
        let offset = (tick / slowness) as usize % wave.len();
        for (x, mark) in (0..WIDTH).zip(wave.chars().cycle().skip(offset)) {
            if mark != ' ' {
                grid.fill(x, row, mark);
            }
        }
    }
    // The water line, broken where the hull is.
    let line = if bob == 1 { 11 } else { 10 };
    for x in (0..WIDTH).filter(|x| *x < ship || *x > ship + 16) {
        grid.fill(x, line, '~');
    }
}

fn cannon(grid: &mut Grid, x: i32, y: i32, since: u32) {
    if since >= FLIGHT {
        return;
    }
    if since < 3 {
        grid.put(x, y, if since < 1 { "*" } else { "(*)" });
    }
    let climb = (3. * (PI * f64::from(since) / f64::from(FLIGHT - 1)).sin()).round();
    // The height is between nothing and three rows.
    #[expect(clippy::cast_possible_truncation, reason = "a whole number up to 3")]
    let climb = climb as i32;
    let ball = if since > 11 { "\\|/" } else { "o" };
    grid.put(x + cycle(since, WIDTH) * 2, y - climb, ball);
}
