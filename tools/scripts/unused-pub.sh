#!/bin/sh
# Fails on a `pub` function nothing else uses. The compiler cannot see it: in a workspace, `pub` in a
# library counts as used. Needs `cargo-workspace-unused-pub` and the `rust-analyzer` component.
# Test files are left out of the report: the test runner is their only caller.
cd "$(dirname "$0")/../.." || exit 2
report=$(cargo workspace-unused-pub 2>&1)
status=$?
rm -f index.scip
if [ "$status" -ne 0 ] && ! echo "$report" | grep -q "possibly unused"; then
  echo "$report"
  exit "$status"
fi
unused=$(echo "$report" | awk '
  /\.rs$/ { file = $0; next }
  /^[0-9]+ / && file !~ /(^|\/)tests\// { print file ":" $0 }
')
if [ -n "$unused" ]; then
  echo "Unused public functions (remove them or make them private):"
  echo "$unused"
  exit 1
fi
