# Revert one agent turn without losing later human edits

## Question

Given the doc heads before and after an agent turn, can Morgan undo that turn on a doc and on a board while keeping everything a person or another peer wrote since?

## Answer

Yes, per change rather than per heads range. Diff each of the agent's own changes against its own `deps` and restore every key that nobody has written since. Diffing `heads_before..heads_after` as one range is not enough, because a person's concurrent edit that merged in before `heads_after` lands inside that range and would be reverted too.

## Evidence

A throwaway test on raw Automerge 0.12 (deleted; the algorithm is below) used a board-and-doc shaped doc: blocks with `order` and `text`, nodes, connections.

- The agent edits block text, moves a block (`order`), inserts a block, moves a node, adds a node and a connection, in four commits. A person edits another block's text and moves another node concurrently with the turn, and edits a third block after it. Revert restored the agent-touched state and kept all three human edits.
- Agent-created entries (block, node, connection) are archived with `archived_at`, never deleted, which matches the no-hard-delete rule.
- Conflict case: a person edits the same block text after the agent. Revert skips that block, reports it, and still reverts the rest.
- `doc.save()` then `load()` (what compaction does) keeps change messages, actors and history, so the per-turn change lookup and `diff(before, after)` still work on the snapshot.
- Cost on a 500-row doc, 20 agent edits: 96 ms in a release build (565 ms in debug). One revert commit follows.

## Algorithm

1. Find the turn's changes: those whose message is `session:<id> turn:<n>` (or whose actor is the session actor).
2. For each change `c`, `diff(c.deps, [c.hash])` is exactly its effect. Per touched target (a map key, or a text object) keep the first `deps` seen (before) and the last hash (agent's value).
3. A target inside an object the agent created is covered by archiving that object.
4. Otherwise compare the current value with the agent's value (`get_at` at the last hash). Equal: restore the before value (`put`, `delete` for a key the agent added, `update_text` for text). Different: someone wrote after the agent, so skip and report a conflict.
5. Commit the restoring edits as one change with message `revert session:<id> turn:<n>`. The revert is a normal edit, visible and undoable like any other.

## What revert does on conflict

Skip the target and report it (block or node id, field). It never overwrites the later edit. Text conflicts are coarse: any edit to the same block's text after the agent skips that whole block. Finer merging (inverting only the agent's splices) is possible but not needed yet.

## What to store per turn

- Per touched doc: `heads_before` and `heads_after` (usually one 32-byte hash each, 64 hex characters). They are for the UI (the Changes tab, showing a turn's diff) and for finding the turn's changes quickly.
- The revert itself needs only the change messages, so the session and turn must be in every agent change message (#63). The list of change hashes is derivable and need not be stored.
- Restoring an object an agent overwrote or removed with a nested object is not supported. Agent tools only archive, so this should not arise.
