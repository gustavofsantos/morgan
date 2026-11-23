# Cargo's build output: ./target, or the directory CARGO_TARGET_DIR names.
TARGET_DIR := $(or $(CARGO_TARGET_DIR),target)

.PHONY: build run install uninstall install-app uninstall-app test lint fmt check clean

# The desktop app, as a release bundle.
build:
	pnpm build

# The desktop app with hot reload.
run:
	pnpm dev

# `make install` builds the headless morgan binary (only `morgan mcp`, no GUI
# libraries needed) and registers it with Claude Code as the `morgan` MCP server.
# PREFIX is where it puts bin/morgan. Unset, cargo's own install root applies:
# $CARGO_INSTALL_ROOT, else ~/.cargo, so ~/.cargo/bin/morgan. SCOPE is the
# Claude Code scope: user (every project, the default), local or project.
PREFIX ?=
SCOPE ?= user
ROOT := $(or $(PREFIX),$(CARGO_INSTALL_ROOT),$(HOME)/.cargo)

# The registration uses the absolute path, since Claude Code's PATH may lack
# ROOT/bin. Removing first makes a second `make install` replace the old entry.
install:
	cargo install --path crates/morgan --locked --force --no-default-features --root '$(ROOT)'
	@if command -v claude >/dev/null 2>&1; then \
		claude mcp remove --scope '$(SCOPE)' morgan >/dev/null 2>&1 || true; \
		claude mcp add --scope '$(SCOPE)' morgan -- '$(ROOT)/bin/morgan' mcp >/dev/null && \
		echo "Registered the morgan MCP server with Claude Code ($(SCOPE) scope)"; \
	else \
		echo "Claude Code (claude) not found; register later with: claude mcp add --scope $(SCOPE) morgan -- $(ROOT)/bin/morgan mcp"; \
	fi

uninstall:
	-claude mcp remove --scope '$(SCOPE)' morgan
	cargo uninstall morgan --root '$(ROOT)'

# `make install-app` builds and installs the desktop app (needs the Tauri system
# libraries and pnpm), then registers its `morgan mcp` with Claude Code. APP_PREFIX
# is where bin/morgan goes (default ~/.local). On Linux share/ (icons, desktop entry)
# goes there too, the same layout install.sh gives a release. On macOS Morgan.app goes
# to APPDIR (default ~/Applications) so Spotlight finds it. It replaces the headless
# binary from `make install` in Claude Code's registration.
APP_PREFIX ?= $(HOME)/.local
APPDIR ?= $(HOME)/Applications
APP_VERSION := $(shell git describe --tags --always --dirty 2>/dev/null || echo 0.0.0)

install-app:
	pnpm install --frozen-lockfile
	pnpm tauri build --no-bundle
	rm -rf '$(TARGET_DIR)/app-stage'
	scripts/stage-release.sh '$(TARGET_DIR)/release/morgan' '$(TARGET_DIR)/app-stage' '$(APP_VERSION)'
	mkdir -p '$(APP_PREFIX)/bin'
	install -m755 '$(TARGET_DIR)/app-stage/morgan' '$(APP_PREFIX)/bin/morgan'
ifeq ($(shell uname -s),Darwin)
	mkdir -p '$(APPDIR)'
	rm -rf '$(APPDIR)/Morgan.app'
	cp -R '$(TARGET_DIR)/app-stage/Morgan.app' '$(APPDIR)/Morgan.app'
else
	mkdir -p '$(APP_PREFIX)/share'
	cp -R '$(TARGET_DIR)/app-stage/share/.' '$(APP_PREFIX)/share/'
	sed 's|^Exec=.*|Exec=$(APP_PREFIX)/bin/morgan|' '$(APP_PREFIX)/share/applications/morgan.desktop' > '$(APP_PREFIX)/share/applications/morgan.desktop.tmp'
	mv '$(APP_PREFIX)/share/applications/morgan.desktop.tmp' '$(APP_PREFIX)/share/applications/morgan.desktop'
endif
	@if command -v claude >/dev/null 2>&1; then \
		claude mcp remove --scope '$(SCOPE)' morgan >/dev/null 2>&1 || true; \
		claude mcp add --scope '$(SCOPE)' morgan -- '$(APP_PREFIX)/bin/morgan' mcp >/dev/null && \
		echo "Registered the morgan MCP server with Claude Code ($(SCOPE) scope)"; \
	fi

uninstall-app:
	-claude mcp remove --scope '$(SCOPE)' morgan
	rm -f '$(APP_PREFIX)/bin/morgan'
ifeq ($(shell uname -s),Darwin)
	rm -rf '$(APPDIR)/Morgan.app'
else
	rm -f '$(APP_PREFIX)/share/applications/morgan.desktop'
	find '$(APP_PREFIX)/share/icons/hicolor' -name morgan.png -delete 2>/dev/null || true
endif

test:
	cargo test --workspace
	pnpm --filter morgan-ui test

lint:
	pnpm --filter morgan-ui lint

fmt:
	cargo fmt --all

# What AGENTS.md asks for before every commit.
check: lint test
	pnpm --filter morgan-ui build

clean:
	cargo clean --target-dir '$(TARGET_DIR)'
