# morgan-issues-app

The window. It draws and sends commands; it holds no rules. Colours and fonts come from the theme
(`cx.theme()`); a test refuses colour values here.

- `make test MOD=morgan-issues-app` runs the headless window tests.
- A view is one file. A UI change comes with a test that clicks and types as a person does, and a
  `make screenshot` you looked at.
- Give elements a test can find an `.id(..)` and `.test_support()`.
