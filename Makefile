# `make` lists the tasks. MOD=<crate> narrows test and lint to one crate (e.g. MOD=morgan-ui).
.DEFAULT_GOAL := help
.PHONY: help setup check fmt lint test coverage mutants docs deps unused duplicates typos run screenshot screens install uninstall

JSCPD := npx --yes jscpd@5.4.4
SCOPE := $(if $(MOD),-p $(MOD),--workspace)
# Clippy and coverage put their own wrapper in place of the one in .cargo/config.toml, which keeps
# checkouts apart in the shared build folder: they build inside this checkout.
OWN_BUILD = CARGO_BUILD_BUILD_DIR=$(CURDIR)/target

help: ## List the tasks
	@awk 'BEGIN { FS = ":.*## " } /^[a-z]+:.*## / { printf "  %-12s %s\n", $$1, $$2 }' $(MAKEFILE_LIST)

setup: ## Install the checking tools
	rustup component add clippy rustfmt rust-analyzer llvm-tools-preview
	cargo install --locked cargo-shear@1.14.1 cargo-deny@0.22.3 cargo-workspace-unused-pub@0.1.0 typos-cli@1.53.0 cargo-llvm-cov@0.9.4 cargo-mutants@27.1.0

check: fmt lint coverage docs deps unused duplicates typos ## Everything CI checks

fmt: ## Format check
	cargo fmt --all --check

lint: ## Clippy, warnings fail
	$(OWN_BUILD)/lint cargo clippy $(SCOPE) --all-targets --all-features --locked -- -D warnings

test: ## Tests, repository rules included
	cargo test $(SCOPE) --locked

# Each run counts only what the tests of the crates named reach: what the window or `mi` happen to run
# does not count for the rules. Floors are only raised: cover the code instead of lowering one.
COVER = $(OWN_BUILD)/llvm-cov-target cargo llvm-cov --locked
RULES_AND_DATA := -p morgan-issues-core -p morgan-issues-model -p morgan-issues-store
GIT_AND_SOCKET := -p morgan-issues-workspace -p morgan-ipc
# llvm-cov does not say which floor was missed: the table above its exit has the numbers, by line.
UNDER := Coverage failed. Test what the Lines column above shows as missed. Floors:

coverage: ## Tests, failing under the floors of covered lines
	$(COVER) --workspace --fail-under-lines 80
	$(COVER) $(RULES_AND_DATA) --fail-under-lines 95 --fail-under-file-lines 80 \
		|| { echo "$(UNDER) 95% together, 80% in each file (rules and data)"; exit 1; }
	$(COVER) $(GIT_AND_SOCKET) --fail-under-lines 88 --fail-under-file-lines 65 \
		|| { echo "$(UNDER) 88% together, 65% in each file (git and socket)"; exit 1; }

# The flows where a wrong rule loses work or lets the wrong one write. Mutation testing changes their
# code and fails when no test notices. It takes minutes, so it is not part of `check` nor of CI: run it
# after changing one of these files. Add a file here only when it holds such a flow.
CRITICAL := \
	$(addprefix issues/core/src/,rights.rs tokens.rs writes.rs moves.rs subtasks.rs whiteboards.rs whiteboard_items.rs) \
	$(addprefix issues/core/src/,archive.rs boards.rs columns.rs projects.rs workspaces.rs) \
	$(addprefix issues/workspace/src/,remove.rs state.rs files.rs) \
	$(addprefix issues/store/src/,schema.rs sqlite.rs)
CRITICAL_CRATES := morgan-issues-core morgan-issues-store morgan-issues-workspace
JOBS ?= 4

mutants: ## Do the tests of the critical flows notice a change in them? (minutes)
	@for f in $(CRITICAL); do test -f $$f || { echo "Makefile: CRITICAL names $$f, which is gone"; exit 1; }; done
	CARGO_BUILD_BUILD_DIR='{workspace-root}/target' cargo mutants $(CRITICAL_CRATES:%=-p %) \
		$(CRITICAL:%=-f %) $(CRITICAL_CRATES:%=--test-package %) -j $(JOBS) -o target/mutants

docs: ## Broken links in doc comments
	RUSTDOCFLAGS="-D warnings" cargo doc --workspace --no-deps --document-private-items --locked

deps: ## Unused dependencies and files, vulnerabilities, licences, sources
	cargo shear
	cargo deny check

unused: ## Public functions nothing uses
	tools/scripts/unused-pub.sh

duplicates: ## Copied code
	$(JSCPD)

typos: ## Spelling in code and docs
	typos

run: ## Open Morgan Issues (the app starts the daemon with the mi built beside it)
	cargo build -p morgan-issues-cli
	cargo run -p morgan-issues-app

install: ## Install the Morgan Issues app and the mi command for this user
	tools/scripts/install.sh install

uninstall: ## Remove the app and mi, keeping the data
	tools/scripts/install.sh uninstall

screenshot: ## Save a picture of the window to shots/
	tools/scripts/screenshot.sh $(NAME)

screens: ## Save the screens used to judge the interface to shots/$(NAME)
	tools/scripts/screens.sh $(NAME)
