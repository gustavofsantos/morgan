-- Morgan simples, schema 5. Records are the current state, kept as ops are appended; the op log is
-- the history Undo reads. Nothing is deleted: items carry archivedAt.
CREATE TABLE changes (
    workspace  TEXT NOT NULL,
    id         TEXT NOT NULL,
    author     TEXT NOT NULL, -- JSON of Author
    connection TEXT,
    started_at INTEGER NOT NULL,
    reverts    TEXT,
    work       TEXT, -- the write token's work id, for an agent's change
    PRIMARY KEY (workspace, id)
);

CREATE TABLE ops (
    seq       INTEGER PRIMARY KEY AUTOINCREMENT,
    workspace TEXT NOT NULL,
    change_id TEXT NOT NULL,
    kind      TEXT NOT NULL,
    item_id   TEXT NOT NULL,
    board_id  TEXT NOT NULL,
    field     TEXT NOT NULL, -- empty when the op creates the record
    prev      TEXT NOT NULL, -- JSON
    value     TEXT NOT NULL, -- JSON
    at        INTEGER NOT NULL
);
CREATE INDEX ops_by_change ON ops (workspace, change_id, seq);
CREATE INDEX ops_by_field ON ops (workspace, kind, item_id, field, seq);

CREATE TABLE records (
    workspace  TEXT NOT NULL,
    kind       TEXT NOT NULL,
    id         TEXT NOT NULL,
    board_id   TEXT NOT NULL,
    data       TEXT NOT NULL, -- JSON of Board, Note, Line or Diagram
    created    INTEGER NOT NULL,
    -- The diagram a note is a member of, read from its data: members of one diagram are found by it.
    diagram_id TEXT GENERATED ALWAYS AS (json_extract(data, '$.diagram')) VIRTUAL,
    PRIMARY KEY (workspace, kind, id)
);
CREATE INDEX records_by_board ON records (workspace, kind, board_id, created);
CREATE INDEX records_by_diagram ON records (workspace, kind, diagram_id, created);

CREATE TABLE recents (
    workspace TEXT NOT NULL,
    board_id  TEXT NOT NULL,
    opened_at INTEGER NOT NULL,
    PRIMARY KEY (workspace, board_id)
);

CREATE TABLE settings (
    workspace TEXT NOT NULL,
    key       TEXT NOT NULL,
    value     TEXT NOT NULL,
    PRIMARY KEY (workspace, key)
);
