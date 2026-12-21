/**
 * The id of the layer on the wall where a taskboard draws what opens over it (the task page, its menus).
 * The wall is a fixed element, so anything drawn outside it, on the page itself, would cover even the
 * toast and ⌘K; inside the wall, this layer sits over the top bar and the menu and under those.
 */
export const LAYER = 'layers'
