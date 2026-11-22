# Spike #139: board text drawn on canvas, ProseMirror overlay while editing

Question source: [#139](https://github.com/gustavofsantos/morgan/issues/139). Plan: [ideas/whiteboard.md](../ideas/whiteboard.md).
Throwaway code (`ui/spike139/`) was deleted before this commit; the measurements below were taken from it.

## Answers

1. **Position match:** Yes, within about 1 px. Across 136 words on lines whose wrap matched the DOM, the worst x offset is 1.0 px (Chromium) and 2.3 px (WebKit); the worst baseline offset is 0.24 px (Chromium) and 0.13 px (WebKit). Zoom 200% and DPR 2 change nothing (the measurement is in layout units).
2. **Line breaking:** Mostly yes for Latin text and emoji, with one class of difference. `Intl.Segmenter` has no line granularity, so breaks after `$`, and after an opening quote `“`, do not match the browser (4 of 21 lines differ). Hyphen breaks, emoji and long unbroken words match.
3. **Double-click to caret:** Median 2.8 ms (sync) and 8.4 ms to the next frame in Chromium; WebKit 4.0 ms and 8.0 ms. p95 to next frame is 13.7 to 16.1 ms: the 16 ms target is met at median everywhere and at p95 in 5 of 6 configurations (Chromium DPR 2 prewarm reached 16.1 ms), measured under load from a parallel build, so the margin is thin.
4. **Storage:** Store rich text as one JSON `runs` field on the record. Two writers on one text item still lose one edit (last-writer-wins on the whole field); an Automerge text per item would merge them but puts Automerge back on the board path. Recommendation below.
5. **Schema reuse:** Partly. `ui/src/doc/schema.ts` can be reused as the node/mark spec, but it has no size, colour, strikethrough or alignment marks; the spike added `size`, `color` and a paragraph `align` attribute to test them. The Automerge binding (`binding.ts`, `editorView.ts`) must not be reused for board text.

## Environment

- Repo worktree at `develop` `5e73a80` (fast-forwarded from `b861be2`; the op log contract and `docs/ideas/whiteboard.md` exist only there).
- Chromium 159.0.8154.6 (Playwright 1.65.1, headless). WebKit from the Playwright cache (`webkit-2388`), headless, no Xvfb.
- Font: `Inter Variable` (fontsource), font string `400 14px 'Inter Variable', Inter, system-ui, sans-serif`, line-height 1.65, `white-space: pre-wrap`, `overflow-wrap: anywhere` (from `ui/src/board/board.css`).
- Machine load during timing (1/5/15 min, from `os.loadavg`): 5.6 / 9.0 / 5.3 at the start of the Chromium runs and 6.0 / 9.0 / 5.4 at the start of the WebKit runs. Another build was running (a `morgan_core` cargo test process at 200% CPU at one point).
- Canvas box: 240 px wide, 14 px base, sample doc of 21 lines, 166 words in Chromium and 164 in WebKit (the difference was not investigated).

## Q1: layout offsets

Method: each word is measured with `Range.getClientRects()` on the PM text node. DOM baseline = rect top + the canvas `fontBoundingBoxAscent` for that run. Canvas x is the glyph origin. Offsets are canvas minus DOM, in CSS px at layout scale. Lines are "matched" when every word of a canvas line lands on one DOM line and that DOM line holds only those words.

| Browser | Zoom / DPR | Matched words | Worst x (word) | Mean abs x | Worst y (word) | Mean abs y |
|---|---|---|---|---|---|---|
| Chromium | 100% / 1 | 136 | 1.000 (`.`) | 0.007 | 0.244 (`Two`) | 0.118 |
| Chromium | 200% / 1, 100% / 2, 200% / 2 | 136 | same as above | same | same | same |
| WebKit | 100% / 1 | 136 | 2.339 (`s`) | 0.720 | 0.125 (`Trailing`) | 0.066 |
| WebKit | 200% / 1, 100% / 2, 200% / 2 | 136 | same as above | same | same | same |

All words (including mismatched lines): Chromium worst x 221 px (`“`, a line-start mismatch), WebKit 223 px; these are wrap differences, not positioning.

The x drift in WebKit grows along a line (about 0.5 to 1 px by the end of a 240 px line). In Chromium the 1.0 px step is at `Friday.`: the word segmenter splits `.` from `Friday`, so kerning between `y` and `.` is lost. Not tested: whether measuring each line prefix (`measureText(prefix)`) removes this.

Zoom: `transform: scale(z)` on the container plus a canvas backing store of `z * DPR`. Values are identical at all four combinations because the DOM rects are divided by z. The zoom transform was not checked visually (no zoomed screenshot was taken).

## Q2: line breaking

| Case | Chromium | WebKit | Canvas (word segmenter + greedy) |
|---|---|---|---|
| `$60` after `$` at line end | `$60` moves to next line | same | `$` stays on line, `60` moves (break inside UAX #14 PR x NU) |
| `“quotes”` | `“` moves with `quotes` | same | `“` stays on previous line |
| Hyphens (`Well-known`, `co-op`, `Supercal…-antidis…`) | match | match | match |
| Emoji (`Launch 🚀 ready ✅`) | match | match | match |
| Unbreakable word wider than 240 px (no hyphen) | breaks by grapheme, fills current line | breaks by grapheme, offsets up to 2.3 px | grapheme split matches in Chromium (0.000 px) |
| `100%`, `3.5 cm`, `Lumen&Co.` | match | match | match |

The four mismatched words in both browsers are `$`, `60`, `“` and `quotes`. The sample has no break inside `100%` or `e.g.`, so those were not exercised.

Snapshot in the overlay screenshot: the `$60` line and the `“quotes` line show ghosting. Emoji `✅` and `⌘` render as tofu in this environment (no fallback font installed); both DOM and canvas show it.

## Q3: double-click to caret

Method: `dblclick` on the canvas word `Summer`; t0 = `event.timeStamp`; the handler mounts an `EditorView` with the caret selection, calls `focus()`; t1 = `performance.now()` after the synchronous work; "frame" = `performance.now()` inside the next `requestAnimationFrame`. 20 timed runs after one warm-up. "Mount" builds the view on double-click; "prewarm" keeps a hidden view mounted and only sets the selection and focus.

| Browser | DPR | Mode | sync median | sync p95 | to next frame median | p95 | max | focus + caret |
|---|---|---|---|---|---|---|---|---|
| Chromium | 1 | mount | 2.80 ms | 6.10 ms | 8.40 ms | 13.70 ms | 15.30 ms | 20/20 |
| Chromium | 1 | prewarm | 1.30 ms | 3.10 ms | 5.50 ms | 15.50 ms | 15.70 ms | 20/20 |
| Chromium | 2 | mount | 3.80 ms | 6.40 ms | 6.90 ms | 13.70 ms | 14.00 ms | 20/20 |
| Chromium | 2 | prewarm | 1.10 ms | 2.10 ms | 7.60 ms | 16.10 ms | 18.10 ms | 20/20 |
| WebKit | 1 | mount | 4.00 ms | 7.00 ms | 8.00 ms | 16.00 ms | 16.00 ms | 20/20 |
| WebKit | 1 | prewarm | 2.00 ms | 3.00 ms | 6.00 ms | 14.00 ms | 15.00 ms | 20/20 |

Target (next frame, 16 ms): met at median in all rows. At p95 it is met in 5 of 6 rows; Chromium DPR 2 prewarm reached 16.10 ms at p95 and WebKit mount 16.00 ms. Numbers are from a loaded machine (load 5 to 6 at the start of each batch).

## Q4: storage

The contract in `docs/data-model.md` ("Board op log", origin/develop) makes each field last-writer-wins and stores `prev` per op. Two options for a `text` or `shape` record:

- **Runs JSON on the record** (one field, e.g. `runs`: array of `{text, marks}` plus block attrs). Each edit writes the whole value; `prev` is the whole previous value, so undo and Revert turn are exact. Two writers on the same text item: the later op replaces the earlier whole value (the same loss as `title` today).
- **Automerge text per item**: character-level merges, but a second CRDT on the board path, which the plan removes.

**Recommendation:** store `runs` as one JSON field on the record (new fields are allowed by the contract; no meaning changes). Accept whole-value last-writer-wins for concurrent edits to one text item, since board text is short and agents write through the same core. Revisit only if concurrent human-plus-agent edits to one item become common.

## Q5: schema reuse

`ui/src/doc/schema.ts` defines:

- Marks: `bold`, `italic`, `inline_code`, `link`. No size, colour, strikethrough or alignment.
- Block nodes: `paragraph` (no alignment), `heading` (levels 1–3), `list_item` (`bullet` / `ordered` / `check` as an attribute, not a mark), `code`, `quote`, `callout`, `question`, `decision`, `agent_note`, `table` (atomic), each with a block `id` attribute for the Automerge block map.

Reuse decision: keep the node and mark specs; add `size`, `color` marks and an `align` attribute for #157 (the spike did this in a copy, not in `ui/src/doc/`). Do not reuse `binding.ts`, `editorView.ts` or the doc commands as-is: they write through `BoardReplicas`. Not tested: the doc keymaps (`commands.ts`) inside the overlay.

Bold: the doc CSS has no weight rule for `strong`, so the browser renders 700. Design says Inter 400/500/600 only. The canvas used 700 to match the DOM; #157 should pick one weight and set it in both places.

## Recommendation for #155 and #157

- Canvas text: use the word-segmenter greedy layout, plus a small rule table for the two observed mismatches (no break after `$` before a digit; no break after an opening quote `“`). Other break classes were not tested. Measure per line prefix if the 1 px kerning step matters (not tested).
- Storage: `runs` JSON field on the record (see Q4).
- Keep the position match budget at about 1 px x and 0.25 px y in Chromium and WebKit.

## Screenshots

- View mode (canvas): [chromium-view.png](139/chromium-view.png)
- Edit mode (ProseMirror): [chromium-edit.png](139/chromium-edit.png)
- Overlay, difference blend (Chromium): [chromium-overlay.png](139/chromium-overlay.png)
- Overlay, difference blend (WebKit, DPR 2): [webkit-overlay.png](139/webkit-overlay.png)

## Appendix: layout code (throwaway `ui/spike139/layout.ts`, condensed)

```ts
const wordSeg = new Intl.Segmenter('en', { granularity: 'word' })
// Greedy line breaking. Break opportunities: after every word-segmenter segment.
// Whitespace hangs at the line end. A word wider than the line is split by grapheme.
export function breakRows(toks: Tok[], avail: number, split: (t: Tok) => Tok[]): Tok[][] {
  const rows: Tok[][] = []
  let row: Tok[] = [], w = 0, ws = 0
  const flush = () => { rows.push(row); row = []; w = 0; ws = 0 }
  const place = (t: Tok) => {
    if (w > 0 && w + ws + t.w > avail) flush()
    row.push(t); w += ws + t.w; ws = 0
  }
  for (const t of toks) {
    if (t.ws) { row.push(t); ws += t.w; continue }
    if (t.w <= avail) { place(t); continue }
    for (const piece of split(t)) place(piece)
  }
  if (row.length) rows.push(row)
  return rows
}

// Line box: strut and every inline box contribute above/below (CSS inline layout).
function box(tok: { A: number; D: number; size: number; lh: number | null }) {
  if (tok.lh == null) return { above: tok.A, below: tok.D }
  const half = (tok.lh * tok.size - (tok.A + tok.D)) / 2
  return { above: tok.A + half, below: tok.D + half }
}

// Per row (inside layout()): alignment offset, then line metrics.
let cum = 0, content = 0
for (const t of row) { t.x = cum; cum += t.w; if (!t.ws) content = cum }
const offsetX = align === 'center' ? (avail - content) / 2 : align === 'right' ? avail - content : 0
const sHalf = (strut.lh * strut.size - (strut.A + strut.D)) / 2
let above = strut.A + sHalf
let below = strut.D + sHalf
for (const t of row) {
  t.x += offsetX
  t.gx = indent + t.x + (t.code ? CODE_PAD : 0)
  const b = box(t)
  above = Math.max(above, b.above)
  below = Math.max(below, b.below)
}
lines.push({ top: y, baseline: y + above, above, below, indent, toks: row, marker })
y += above + below

// Draw: one fillText per token at its glyph origin, on the line's baseline.
ctx.font = t.font
ctx.fillStyle = t.color ?? INK
ctx.fillText(t.text, t.gx, line.baseline)
```
