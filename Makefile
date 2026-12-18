# Tasks for working on Morgan. `make` (or `make help`) lists them; `make <task>` runs one.
# The tools (Rust, Node, pnpm) and their versions come from mise.toml: run make in a shell where mise
# is active, or as `mise exec -- make <task>`.
# Kept to what the GNU make 3.81 that ships with macOS understands (no .ONESHELL).

.DEFAULT_GOAL := help
.PHONY: help setup deps protocol check version coverage-rust web storybook sidecar app app-build app-install app-test-build app-test

PROFILE ?= release
TRIPLE = $$(rustc -vV | sed -n 's/^host: //p')

# Stamped when the frontend dependencies were installed: the tasks that need them install again when the
# lockfile or a package.json is newer, so a `git pull` that adds a dependency needs no `pnpm install` by hand.
DEPS := node_modules/.morgan-deps
MANIFESTS := pnpm-lock.yaml pnpm-workspace.yaml package.json $(wildcard frontend/*/package.json) shells/tauri/package.json e2e/tauri/package.json

help: ## List the tasks
	@awk 'BEGIN { FS = ":.*## " } /^[a-z][a-z-]*:.*## / { printf "  %-14s %s\n", $$1, $$2 }' $(MAKEFILE_LIST)

setup: ## Install the frontend dependencies and the git hooks
	pnpm install
	@touch $(DEPS)

deps: $(DEPS) ## Install the frontend dependencies if the lockfile or a package.json changed

$(DEPS): $(MANIFESTS)
	pnpm install
	@touch $@

protocol: ## Regenerate the TypeScript types from crates/protocol (ts-rs)
	TS_RS_EXPORT_DIR=$(CURDIR)/frontend/protocol/src/generated cargo test -p morgan-protocol --features ts --quiet

check: $(DEPS) ## Everything CI checks: format, lints, types, tests and coverage
	cargo fmt --all --check
	cargo clippy --workspace --all-targets --locked -- -D warnings
	cargo test --locked
	pnpm lint
	pnpm typecheck
	pnpm coverage

version: ## Set the version in Cargo.toml, every package.json and Cargo.lock: make version V=0.3.0
	@echo "$(V)" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+$$' || { echo "versão inválida: '$(V)' (use make version V=x.y.z)"; exit 1; }
	V="$(V)" perl -0pi -e 's/(\[workspace\.package\]\nversion = ")[^"]*"/$$1$$ENV{V}"/' Cargo.toml
	for f in package.json frontend/*/package.json shells/tauri/package.json; do \
	  V="$(V)" perl -0pi -e 's/"version": "[^"]*"/"version": "$$ENV{V}"/' "$$f" || exit 1; \
	done
	cargo update --workspace --quiet
	git diff --stat

coverage-rust: ## Rust line coverage (needs cargo-llvm-cov), 80% minimum
	cargo llvm-cov --locked --ignore-filename-regex '/tests/' --fail-under-lines 80

web: $(DEPS) ## The interface in a browser, with an in-memory Morgan (no daemon)
	pnpm web

storybook: $(DEPS) ## Storybook: every component and screen over the sample shop, at http://localhost:6006
	pnpm storybook

sidecar: ## Build `morgan` and put it where Tauri bundles it (PROFILE=release or debug)
	@if [ "$(PROFILE)" = release ]; then \
	  echo "cargo build --release -p morgan-cli --locked"; cargo build --release -p morgan-cli --locked; \
	else \
	  echo "cargo build -p morgan-cli --locked"; cargo build -p morgan-cli --locked; \
	fi
	cp "target/$(PROFILE)/morgan" "shells/tauri/binaries/morgan-$(TRIPLE)"

app: $(DEPS) ## Run Morgan.app in development, with its own data in .morgan-dev
	$(MAKE) sidecar PROFILE=debug
	MORGAN_HOME=$(CURDIR)/.morgan-dev MORGAN_BIN=$(CURDIR)/target/debug/morgan pnpm dev

app-build: $(DEPS) sidecar ## Build the installers for this computer (macOS: .app and .dmg; Linux: .deb and .rpm)
	pnpm --filter @morgan/shell-tauri tauri build

app-install: $(DEPS) sidecar ## Build Morgan and install it on this computer
	@set -e; \
	if [ "$$(uname)" = Darwin ]; then \
	  pnpm --filter @morgan/shell-tauri tauri build --bundles app; \
	  rm -rf /Applications/Morgan.app; \
	  cp -R target/release/bundle/macos/Morgan.app /Applications/; \
	  bin=/opt/homebrew/bin; [ -w "$$bin" ] || bin="$$HOME/.local/bin"; \
	  mkdir -p "$$bin" && ln -sf /Applications/Morgan.app/Contents/MacOS/morgan "$$bin/morgan"; \
	  echo "Morgan instalado em /Applications; o comando morgan está em $$bin/morgan"; \
	else \
	  if command -v rpm >/dev/null && ! command -v dpkg >/dev/null; then kind=rpm; else kind=deb; fi; \
	  pnpm --filter @morgan/shell-tauri tauri build --bundles "$$kind"; \
	  package=$$(ls -t target/release/bundle/"$$kind"/*."$$kind" | head -1); \
	  if [ "$$kind" = deb ]; then cmd="apt install"; else cmd="dnf install"; fi; \
	  echo "Para instalar: sudo $$cmd ./$$package"; \
	fi

app-test-build: $(DEPS) ## Build the app the scenarios run against: debug, with its frontend inside, no installers
	$(MAKE) sidecar PROFILE=debug
	pnpm --filter @morgan/shell-tauri tauri build --debug --no-bundle

# On Linux the window opens in a virtual display (xvfb), so it stays off the screen and the clipboard.
app-test: app-test-build ## The scenarios in e2e/tauri against the real app, through tauri-driver (Linux, Windows)
	@if [ "$$(uname)" = Linux ] && command -v xvfb-run >/dev/null; then \
	  echo "xvfb-run -a pnpm --filter @morgan/e2e-tauri test"; \
	  GDK_BACKEND=x11 xvfb-run -a pnpm --filter @morgan/e2e-tauri test; \
	else \
	  pnpm --filter @morgan/e2e-tauri test; \
	fi
