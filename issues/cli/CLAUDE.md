# morgan-issues-cli (`mi`)

The interface agents use.

- `--help` is the documentation agents read: it lives in the doc comments of `issues/cli/src/args.rs`.
- `mi` never writes as the owner. A write without `--token` is refused.
- Output is short text; `--json` gives the reply as it is. A refusal starts with `✗` and exits 1.
- Tests in `issues/cli/tests/mi_tests.rs` run the real binary and daemon.
