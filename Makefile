# Cargo's build output: ./target, or the directory CARGO_TARGET_DIR names.
TARGET_DIR := $(or $(CARGO_TARGET_DIR),target)

.PHONY: build run install uninstall test lint fmt check clean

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
