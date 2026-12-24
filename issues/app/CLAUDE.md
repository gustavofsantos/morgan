# morgan-issues-app

The window. It draws and sends commands; it holds no rules. Colours and fonts come from the theme
(`cx.theme()`); a test refuses colour values here.

- `workspace.rs` holds the data and reads it again every second. A page sends what it wants done as
  a `Write` event; only the workspace talks to the `Backend`.
- What a person typed is saved on leaving its field and on leaving its page.
- `make test MOD=morgan-issues-app` runs the headless window tests.
- How the window was left (layout, filter, page, folds, frame) comes back on the next run: a new
  choice of view goes in `remembered.rs`.
- A view is one file. A UI change comes with a test that clicks and types as a person does, and a
  `make screenshot` you looked at.
- Give elements a test can find an `.id(..)` and `.test_support()`.
