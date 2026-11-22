// Any part of the UI can ask for Settings (a signed-out session sends its reader to Connections)
// without holding the settings machine: it raises this window event, and the machine's shortcut
// actor, which already listens on the window, opens the dialog.
export const OPEN_SETTINGS_EVENT = 'morgan:open-settings'

export const requestSettings = () => window.dispatchEvent(new Event(OPEN_SETTINGS_EVENT))
