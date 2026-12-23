# morgan-issues-workspace

Runs git and a project's scripts for the workspaces `core` allows. The rules stay in `core`.

- Nothing that is not committed and pushed is ever deleted: `remove` refuses, and there is no force.
- A creation that fails undoes what it made.
- Git never prompts (`GIT_TERMINAL_PROMPT=0`): the daemon has no terminal.
- Tests in `issues/workspace/tests/` use real git over repositories in a temporary folder.
