# Cenários no app de verdade

Scenarios in Gherkin (`features/*.feature`, in Portuguese) run against the built Morgan app through
[tauri-driver](https://v2.tauri.app/develop/tests/webdriver/) with WebdriverIO and Cucumber. They catch what
only the real WebView shows: pointer input and drag, the system clipboard, the daemon behind the window.

```sh
cargo install tauri-driver --locked                          # once
sudo apt-get install webkit2gtk-driver xvfb xclip            # once, on Debian or Ubuntu
make app-test                                                # builds the app, runs every scenario
pnpm --filter @morgan/e2e-tauri test --spec features/arrastar-cartoes.feature   # one feature, app already built
```

- Each run gets its own Morgan (`MORGAN_HOME` in a temp folder, removed at the end; `MORGAN_E2E_KEEP=1`
  keeps it). On Linux the window opens in xvfb, off your screen and your clipboard.
- Steps set up boards and check what was saved over MCP (`morgan mcp`, `support/morgan.ts`), the way an
  agent would; the window is driven by visible names (`support/screen.ts`).
- Pictures: a scenario that fails leaves a picture of the window in `shots/` (in CI, the `e2e-shots`
  artifact). `MORGAN_E2E_SHOTS=/tmp/shots make app-test` saves one for every scenario, plus each
  `eu tiro o print "…"` step, to look over the screens by eye.
- Steps go by subject: `boards`, `whiteboard`, `taskboard`, `addenda`, `menu`, `screens` (⌘K, Configurações,
  agents, Markdown, diagrams) and `common` (clicks, keys, typing, toasts, pictures). WebKitWebDriver types
  a doubled letter once when keys go one by one, so typing goes through `addValue` on the focused field.
- Linux and Windows only (Windows needs `msedgedriver` on the PATH, not set up in CI). macOS has no
  WebDriver for WKWebView: check the app there by hand.
