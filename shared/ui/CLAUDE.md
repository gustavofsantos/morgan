# morgan-ui

The Morgan look on GPUI Kit. Apps reach GPUI through `morgan_ui::kit`.

- `src/palette.rs` is the only place with colour values. `src/theme.rs` maps them to the Kit's theme.
- `src/fonts.rs`: Manrope for text, JetBrains Mono for code, bundled from `assets/fonts`.
- `assets/icons`: Phosphor (regular), saved under the file names the Kit asks for. A test fails when a
  Kit update asks for a new icon: copy the matching Phosphor file under that name. Never draw one.
- `button`: the four kinds (primary, secondary, quiet, danger). A labelled button is one of them.
- `cooldown`: the wait before an irreversible confirmation can be pressed.
- `actions`: commands every app has (declaring one needs GPUI itself).
- Ours: `icon` (a Phosphor file by name), `field` (input bound to a stored value),
  `manuscript` (a whole Markdown text, written as it
  reads, with its Mermaid diagrams drawn), `segmented` (one of a few, in a track), `when` (a moment in words), `layout` (page, title, section,
  field row, muted text), `tone_color` and `tag_color` (state signs and the owner's own marks).
- The window itself: `run` opens it, `frame` keeps where it was, `window_buttons` draws Linux's own.
- Look here before writing a component, and put here what another app would also need.
- Read both `gpui-kit` skills before writing a screen or a component.

## GPUI traps

- Never invent an API: read the source under `~/.cargo/registry/src/`. GPUI is pre-1.0.
- In tests, do not `use gpui_kit::*`: it brings a `test` macro that shadows `#[test]` and the build
  fails with "recursion limit reached". Import by name.
- A test that uses `#[gpui_kit::test]` needs `gpui-kit` in its own dev-dependencies.
- The Kit version is pinned in the root `Cargo.toml`. Raise it together with the vendored skills.

## Seeing the screen

`make screenshot` writes the picture to the shots folder. To drive the running app, see "Driving an app" in the
`gpui-kit` skill (the `driver` feature).
