# Morgan V4

Local apps for thinking and working with AI agents. It is a monorepo in Rust with GPUI;
Morgan 0.3.x is at tag `v0.3.1`. The first app is Morgan Issues: an issue tracker with a window for you and the
`mi` command for agents.

## Try it (Linux and macOS)

Needs Rust stable. On Debian or Ubuntu, first:

```sh
sudo apt install build-essential git pkg-config libxkbcommon-dev libxkbcommon-x11-dev libwayland-dev libfontconfig-dev \
  libfreetype-dev libx11-xcb-dev libxcb1-dev libvulkan1
```

On macOS, install the Xcode command line tools (`xcode-select --install`). Then:

```sh
make run
```

The first build takes a few minutes. The window has:

- Boards in the sidebar, each as columns or as a list.
- An issue's page, with its description, comments, column and priority.
- New issue from the sidebar or with Cmd+N (Ctrl+N on Linux).
- Relations between issues, with types you add and remove.
- Projects, with a name and a color, on any board.
- Move an issue to another board, read a column's rules, and copy an issue's link for an agent.
- Subtasks, and archiving or deleting an issue.
- Filter by column, priority and project, and search issues, whiteboards and automations (Cmd+K, Ctrl+K on Linux).
- Board settings, in the "⋯" menu: columns and their rules. The backlog and the done column can be
  renamed, not removed.
- A project's repositories and workspaces: a folder with a checkout of each, made for an issue or by
  name, started and stopped with your own commands. Where code is kept is in Settings.
- Back and forward, and a sidebar and an issue's properties you can put away.

## Install

```sh
make install
```

It installs for your user: on macOS, `Morgan Issues.app` in `/Applications`; on Linux, an entry in your
applications menu. Both put `mi` on your command line. Run it again to update. `make uninstall` removes
the app and keeps your issues.

With [mise](https://mise.jdx.dev), which also brings Rust, from a clone of this branch:

```sh
mise trust && mise run install
```

With Homebrew, on macOS. The repository is private, so git needs access to it (`gh auth setup-git`):

```sh
brew install --HEAD gustavofsantos/tap/morgan-issues
ln -sfn "$(brew --prefix)/opt/morgan-issues/Morgan Issues.app" "/Applications/Morgan Issues.app"
brew upgrade --fetch-HEAD morgan-issues   # to update
```

## `mi`, for agents

```sh
mi --help   # installed by `make install`
mi board show tasks
mi relation list
mi project list
mi whiteboard list
mi automation list
```

An automation is a YAML file, `automations/<id>.yaml` in the data folder. `mi automation --help` shows
what goes in one, `mi automation check <file>` says what is wrong with it and `mi automation plan <id>`
what it would do. The window builds, edits and deletes one too, and writes the same file; it asks before the first
save that would remove comments from it. Only the owner runs one, or turns it on to start by itself, which it does while
Morgan is running; one whose file changes afterwards is off until turned on again.

Reading is free. To write, an agent asks for a token under a name, passes it on each write and gives
it back:

```sh
mi token request --name "arrow-fixer" tasks
mi issue create --token <token> --title "Fix the arrows"
mi issue move MOR-1 needs-me --token <token> --comment "Which arrows?" \
  --answer "All of them" --answer "Only the curved ones"   # buttons for you in the app
mi issue edit MOR-1 --priority high --token <token>
mi issue relate MOR-2 depends-on MOR-1 --token <token>
mi token release <token>
```

An agent that asked something waits for your reply, which needs no token:

```sh
mi issue comment MOR-1 "Keep old addresses?" --answer "Keep" --token <token>   # ✓ Comment c14 added
mi issue wait MOR-1 --after c14 --timeout 10m   # your click or comment; exits 2 if none came
```

An agent gets a folder to work in, with a branch of each repository of the issue's project:

```sh
mi workspace new --issue MOR-1 --token <token>   # prints the folder and the branches
mi workspace up mor-1 --token <token>            # the project's own start command
mi workspace show mor-1                          # what is not committed or pushed yet
mi workspace remove mor-1 --token <token>        # refused while anything would be lost
```

The daemon starts by itself. Data lives in `~/.local/share/morgan-issues` on Linux and
`~/Library/Application Support/Morgan Issues` on macOS; `MORGAN_ISSUES_HOME` changes it.
