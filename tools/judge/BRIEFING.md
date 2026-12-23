# Judging the Morgan Issues interface

You judge screenshots of a desktop issue tracker (Morgan Issues). You did not make any of them and
you do not know which set is newer. Judge only what you see. Do not read source code or git history,
and open only the files listed in your task.

## What you get

- Folders `A/` and `B/`: the same screens over the same data, drawn by two versions of the app.
  `board`, `list`, `issue` and `empty` (a board with no issues), at widths 1200 and 1920.
- `canvas/`: the design the owner approved for the board, list and issue, at width 1280. It is the
  reference for intent. Its data and its sample columns differ; do not judge data. The app is
  deliberately drawn at a larger scale than the canvas.

## What "professional and polished" means here

Score each version from 0 to 10 on each criterion, looking at all screens:

1. **Alignment**: edges and baselines line up; optical centring; nothing sits a few pixels off.
2. **Rhythm**: spacing comes from a consistent scale; related things are close, groups are apart.
3. **Hierarchy**: the eye finds the title, the state and the next action in that order.
4. **Consistency**: the same thing looks the same everywhere (heights, radii, icon sizes, type).
5. **Legibility**: text and icons have enough size and contrast; nothing is clipped or broken.
6. **Use of space**: narrow and wide windows both look intended.
7. **Fidelity**: the app keeps what the canvas intends.

10 is what a careful product team such as Linear or Apple would ship. 7 is solid with visible
rough edges. Do not inflate. Use one decimal.

## Decisions of the owner: never ask to undo them

- The scale is larger than the canvas.
- Board columns are wide, and the board scrolls sideways when they do not fit.
- The side of the issue is plain rows, without boxes, as in Grok Build.
- Colour only where it carries meaning. The font is Manrope, the icons are Phosphor.
- The interface is in English.
- The window has no top bar; its controls sit in the sidebar. The traffic lights of macOS do not
  appear in these Linux screenshots.
- Features in the canvas that the app lacks (such as "Needs me" or "Automations" in the sidebar)
  are not polish. Ignore them.

## Answer

Answer with this and nothing else:

```
A: alignment x, rhythm x, hierarchy x, consistency x, legibility x, space x, fidelity x, mean x
B: alignment x, rhythm x, hierarchy x, consistency x, legibility x, space x, fidelity x, mean x
WINNER: A | B | TIE
DIFFERENCES: what differs between A and B, and for each whether it helps or hurts
REGRESSIONS: anything the winner does worse than the other, or "none"
WEAKEST: the three worst problems left in the winner, worst first. For each: screen, where,
what is wrong, and what good looks like.
```
