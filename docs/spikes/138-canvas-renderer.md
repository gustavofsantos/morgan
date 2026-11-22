# Spike #138: Canvas2D renderer with a DOM overlay, in the Tauri webview

Question source: [#138](https://github.com/gustavofsantos/morgan/issues/138). Plan:
[ideas/whiteboard.md](../ideas/whiteboard.md). The throwaway page was deleted; its key code is in the appendix.

## Answers

1. **2,000 items at 16 ms p95 in WebKitGTK?** Yes at device pixel ratio 1 for pan and zoom at 100% and 10% (17–19 ms p95 with
   label bitmaps) and for a 200-item drag (20 ms p95). It fails while zooming through the middle range (about 35%), where
   ~1,650 items with labels are in view: 45 ms median, 65 ms p95.
2. **20 live DOM components in the overlay while panning?** They cost a few ms at 100% (p95 25 ms with them, 20 ms
   without, both with `fillText` labels). Culled off screen and hidden below the level-of-detail threshold, they cost
   nothing at 10%.
3. **Level of detail?** Switch components to canvas previews below 50% zoom, and draw labels as text only above 50%
   (below that, a skeleton bar). One switch costs 3–7 ms of work on the frame it happens.
4. **Text?** `fillText` for every label costs ~5 ms per frame at 100%. A cached bitmap per label cuts the frame's work
   to 2–3 ms; building 1,200 bitmaps takes 71 ms (106 ms at DPR 2), so build them lazily, a few per frame.
5. **High DPI?** At DPR 2 on the software path (Xvfb), every gesture is 24–41 ms median even though the page's own work
   stays at 1–8 ms: the cost is presenting four times the pixels. Render at DPR 1 while the view moves and redraw sharp
   when it settles. GPU compositing (Xwayland, see telemetry.md) was not measured here.
6. **WebGL or a worker?** Not needed. The renderer's work is 1–8 ms per frame; what remains is presentation (DPR) and
   text, which a WebGL renderer would not remove in this webview. Stay on Canvas2D.

## Environment

Release Tauri build of `develop` (e198d22) whose page was the throwaway renderer (`frontendDist` pointed at it), WebKitGTK
2.52 on Linux, i5-1135G7, 1280 × 800 window on Xvfb, software rendering, `GDK_SCALE=2` for DPR 2. The page drove each
gesture itself, one camera step per animation frame, 120 frames × 3 runs per gesture, and reported through
`telemetry_log`. Load average 1.35–2.3 during the runs.

Scene: 1,200 rounded rectangles (160 × 90) with 1–3 word labels from the sample shop, 600 curved connectors, 20 DOM
components (a `contenteditable` paragraph each), a 512 px uniform grid for culling.

Headless Chromium and headless Playwright WebKit were also tried and are **not** representative: headless Chromium
rasterizes through SwiftShader (33–50 ms at 100% for 0.6 ms of work) and headless WebKit paced frames at ~70 ms even at
2 ms of work.

## Evidence (Tauri WebKitGTK; median / p95 frame interval in ms, share over 20 ms, page work median / p95)

DPR 1:

| Gesture | `fillText`, 20 components | `fillText`, no components | label bitmaps, 20 components | no labels, 20 components |
| --- | --- | --- | --- | --- |
| Pan 100% | 17 / 25, 11%, 8 / 11 | 17 / 20, 3%, 7 / 10 | 17 / 19, 1%, 2 / 4 | 17 / 18, 1%, 1 / 2 |
| Zoom 100% | 17 / 27, 18%, 7 / 11 | 17 / 19, 4%, 6 / 9 | 17 / 21, 6%, 2 / 3 | 17 / 18, 0%, 1 / 2 |
| Pan 10% | 17 / 18, 1%, 4 / 4 | 17 / 18, 0%, 4 / 6 | 17 / 19, 1%, 4 / 5 | 17 / 18, 1%, 4 / 5 |
| Zoom 10% | 17 / 18, 1%, 3 / 5 | 17 / 18, 1%, 3 / 4 | 17 / 18, 0%, 3 / 5 | 17 / 18, 0%, 4 / 6 |
| Zoom around 35% | 37 / 48, 100%, 13 / 17 | 36 / 47, 100%, 13 / 17 | 45 / 65, 100%, 5 / 7 | 25 / 32, 100%, 3 / 4 |
| Drag 200 at 100% | 19 / 21, 10%, 8 / 9 | 18 / 20, 5%, 8 / 9 | 18 / 20, 4%, 3 / 4 | 17 / 18, 0%, 2 / 3 |

DPR 2 (software): pan 100% 38–40 / 45–50; pan 10% 24 / 26–33; zoom 100% 39–41 / 45–50; drag 200 40–42 / 50–73;
zoom around 35% 49–68 / 63–88, in every text mode. Page work stayed 1–10 ms.

Today's DOM board on the 2,000-node fixture, for comparison (#140): pan at 10% 241–278 ms p95.

## Recommendation for the renderer (#151)

- Canvas2D, culled with the scene store's spatial index, redrawn only on scene or viewport change.
- Components stay DOM above 50% zoom, culled to the viewport (with a margin) and mounted per item; below 50% they draw
  as canvas previews. Connectors, selection, marquee and previews draw on the canvas.
- Text: label bitmaps cached per item and zoom bucket, built lazily; below 50% zoom, skeleton bars instead of glyphs.
  The mid-zoom band needs this to meet the budget.
- While the view moves, render at DPR 1 and redraw at full DPR once it has been still for ~150 ms.
- Re-measure on the GPU path (Xwayland) and on macOS (WKWebView) when the renderer lands.

## Appendix: the measured loop (abridged)

```js
function draw() {
  const ids = query(cam.x, cam.y, cam.x + W / cam.z, cam.y + H / cam.z) // uniform grid, 512 px cells
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, cv.width, cv.height)
  const s = cam.z * DPR; ctx.setTransform(s, 0, 0, s, -cam.x * s, -cam.y * s)
  ctx.beginPath()                                   // all connectors in one path
  for (const id of ids) if (id >= NS) { const k = id - NS
    ctx.moveTo(X[A[k]] + SW / 2, Y[A[k]] + SH / 2); ctx.quadraticCurveTo(CX[k], CY[k], X[B[k]] + SW / 2, Y[B[k]] + SH / 2) }
  ctx.strokeStyle = '#8a8f98'; ctx.lineWidth = 1.5; ctx.stroke()
  ctx.beginPath()                                   // all shapes in one path
  for (const id of ids) if (id < NS) ctx.roundRect(X[id], Y[id], SW, SH, 8)
  ctx.fillStyle = '#fff'; ctx.fill(); ctx.strokeStyle = '#5b6470'; ctx.stroke()
  if (cam.z >= LOD_TEXT) drawLabels(ids)            // fillText, or drawImage of a cached label bitmap
  if (cam.z < LOD_COMP) drawComps()                 // components as canvas previews
}
function overlayUpdate() {                          // DOM components, positioned each frame, culled
  for (const c of comps) {
    const sx = (c.x - cam.x) * cam.z, sy = (c.y - cam.y) * cam.z
    const vis = cam.z >= LOD_COMP && sx + 260 * cam.z > 0 && sy + 160 * cam.z > 0 && sx < W && sy < H
    if (vis) c.el.style.transform = `translate(${sx}px,${sy}px) scale(${cam.z})`
    c.el.hidden = !vis
  }
}
// Each gesture: one camera (or 200-item) step per requestAnimationFrame, frame intervals recorded, results sent with
// window.__TAURI_INTERNALS__.invoke('telemetry_log', { events: [{ name: 'spike138', fields }] }).
```
