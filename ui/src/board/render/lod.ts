// Level of detail (spike #138): below this zoom the board draws its components as canvas previews and
// mounts none of them in the DOM; at or above it, the components near the viewport are live DOM.
export const OVERVIEW_SCALE = 0.5

/** Whether the view is zoomed out far enough to draw every component as a canvas preview. */
export const isOverview = (scale: number) => scale < OVERVIEW_SCALE

/** How long the view must be still before the canvas redraws at the full device pixel ratio. */
export const SETTLE_MS = 150
