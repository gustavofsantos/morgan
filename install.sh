#!/bin/sh
# Installs the Morgan MCP server (`morgan mcp`) from this checkout and registers it with Claude Code.
#
#   ./install.sh
#   ./install.sh --dir /usr/local/bin --scope local --no-register
#
# Builds the headless `morgan` binary (no GUI libraries needed), puts it in --dir
# (default: ~/.local/bin), then runs `claude mcp add` so every Claude Code session can use it.
# Run it again to upgrade. There are no prebuilt releases yet, so it needs Rust (cargo).
set -eu

dir="${HOME}/.local/bin"
scope=user
register=yes

usage() {
	cat <<'EOF'
Usage: install.sh [--dir DIR] [--scope SCOPE] [--no-register]

  --dir DIR       where to put the morgan binary (default: ~/.local/bin)
  --scope SCOPE   Claude Code scope for the server: user, local or project (default: user)
  --no-register   only install the binary; do not run `claude mcp add`
EOF
}

fail() {
	echo "install.sh: $*" >&2
	exit 1
}

while [ $# -gt 0 ]; do
	case "$1" in
	--dir)
		[ $# -ge 2 ] || fail "--dir needs a directory"
		dir=$2
		shift 2
		;;
	--scope)
		[ $# -ge 2 ] || fail "--scope needs user, local or project"
		scope=$2
		shift 2
		;;
	--no-register)
		register=no
		shift
		;;
	-h | --help)
		usage
		exit 0
		;;
	*)
		usage >&2
		fail "unknown argument: $1"
		;;
	esac
done

case "$scope" in
user | local | project) ;;
*) fail "--scope must be user, local or project, not $scope" ;;
esac

root=$(cd "$(dirname "$0")" && pwd)
[ -f "$root/crates/morgan/Cargo.toml" ] || fail "run this script from a Morgan checkout"
command -v cargo >/dev/null 2>&1 || fail "cargo is required; install Rust from https://rustup.rs"

echo "Building morgan (MCP server only)" >&2
cargo build --manifest-path "$root/Cargo.toml" -p morgan --release --locked --no-default-features
built="${CARGO_TARGET_DIR:-$root/target}/release/morgan"
[ -x "$built" ] || fail "build finished but $built is missing"

mkdir -p "$dir" || fail "cannot create $dir; pick another with --dir"
# Copy next to the target, then rename, so a running `morgan mcp` is never
# overwritten halfway.
cp "$built" "$dir/.morgan.new" || fail "cannot write to $dir; pick another with --dir"
chmod 755 "$dir/.morgan.new"
mv -f "$dir/.morgan.new" "$dir/morgan"
echo "Installed $("$dir/morgan" --version) to $dir/morgan" >&2

if [ "$register" = yes ]; then
	if command -v claude >/dev/null 2>&1; then
		# Replace any earlier registration so the path is current. The absolute
		# path keeps it working when Claude Code's PATH lacks $dir.
		claude mcp remove --scope "$scope" morgan >/dev/null 2>&1 || true
		claude mcp add --scope "$scope" morgan -- "$dir/morgan" mcp >/dev/null ||
			fail "could not register with Claude Code; run: claude mcp add --scope $scope morgan -- $dir/morgan mcp"
		echo "Registered the morgan MCP server with Claude Code ($scope scope)" >&2
	else
		echo "Claude Code (claude) not found; register later with: claude mcp add --scope $scope morgan -- $dir/morgan mcp" >&2
	fi
fi

case ":$PATH:" in
*":$dir:"*) ;;
*) echo "Note: $dir is not on your PATH. Add it, for example: export PATH=\"$dir:\$PATH\"" >&2 ;;
esac
