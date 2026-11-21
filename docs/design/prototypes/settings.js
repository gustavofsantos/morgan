import { $, $$ } from './dom.js';
import { params, route, save, state } from './state.js';

const defaultDir = '~/.local/share/morgan';
// Folders that already hold a store in the demo.
const existingStores = new Set([defaultDir, '~/Notes/morgan']);

export function mount(screen) {
  const close = $('a[aria-label="Close settings"]', screen);
  const from = params.get('from') || '';
  close.href = /^[A-Za-z]+\.dc\.html(?:\?|$)/.test(from) ? from : route('Main');

  const grid = $('[data-settings-grid]', screen);
  const dataDir = $('[data-settings-data-dir]', screen);
  const form = $('[data-settings-data-form]', screen);
  const useDefault = $('[data-settings-default]', screen);
  const apply = $('[data-settings-apply]', screen);
  const restart = $('[data-settings-restart]', screen);
  const error = $('[data-settings-error]', screen);
  const hint = $('[data-settings-data-hint]', screen);
  const saved = $('[data-settings-saved]', screen);
  const hintText = hint.textContent;
  let demo = 'normal';
  // The folder this "process" opened at launch; a change only applies after restart.
  const active = state.settings.dataDir || defaultDir;

  function render() {
    const invalid = demo === 'invalid';
    const env = demo === 'env';
    error.hidden = !invalid;
    grid.checked = invalid ? true : state.settings.grid;
    grid.disabled = invalid;
    dataDir.value = env ? '/srv/morgan-test' : invalid ? '' : state.settings.dataDir;
    for (const control of [dataDir, apply, useDefault]) control.disabled = invalid || env;
    useDefault.disabled ||= !state.settings.dataDir;
    hint.textContent = env ? 'Set by MORGAN_DATA_DIR for this launch. The environment wins over this file.' : hintText;
    const next = state.settings.dataDir || defaultDir;
    restart.hidden = invalid || env || next === active;
    $('[data-settings-next]', screen).textContent = next;
    $('[data-settings-active]', screen).textContent = active;
    $('[data-settings-next-store]', screen).textContent = existingStores.has(next)
      ? 'A store already exists there; Morgan will open it.'
      : 'No store there yet, so Morgan will start empty.';
    $$('[data-demo]', screen).forEach((button) => button.setAttribute('aria-pressed', String(button.dataset.demo === demo)));
  }

  function persist(change) {
    Object.assign(state.settings, change);
    save();
    saved.textContent = 'saved';
    render();
  }

  grid.addEventListener('change', () => persist({ grid: grid.checked }));
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const value = dataDir.value.trim();
    if (value && !value.startsWith('~/') && !value.startsWith('/')) {
      dataDir.setCustomValidity('Use an absolute path or one starting with ~/');
      dataDir.reportValidity();
      return;
    }
    dataDir.setCustomValidity('');
    persist({ dataDir: value === defaultDir ? '' : value });
  });
  dataDir.addEventListener('input', () => dataDir.setCustomValidity(''));
  useDefault.addEventListener('click', () => persist({ dataDir: '' }));
  $$('[data-demo]', screen).forEach((button) => button.addEventListener('click', () => {
    demo = button.dataset.demo;
    render();
  }));
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !$('[data-connection-welcome]', screen).open) location.href = close.href;
  });
  render();
  mountConnections(screen);
}

function mountConnections(screen) {
  const picker = $('[data-connection-demo]', screen);
  const action = $('[data-connection-action]', screen);
  const welcome = $('[data-connection-welcome]', screen);
  const views = {
    signedOut: ['Use your ChatGPT plan for eligible AI requests in Morgan.', 'Continue with ChatGPT'],
    waiting: ['Finish sign-in in your browser…', 'Continue with ChatGPT'],
    ready: ['person@example.com', 'Sign out'],
    welcome: ['person@example.com', 'Sign out'],
    disabled: ['Plan usage is disabled for this account.', 'Enable plan usage'],
    declined: ['ChatGPT authorization was declined.', 'Continue with ChatGPT'],
    revoked: ['Sign in again to reconnect your ChatGPT account.', 'Continue with ChatGPT'],
    limit: ['Usage limit reached.', 'Manage usage'],
    ineligible: ['This account can’t use its ChatGPT plan in Morgan.', 'Sign out'],
    unavailable: ['Couldn’t load the model list. Try again.', 'Retry'],
  };
  function draw() {
    const current = picker.value;
    const [label, button] = views[current];
    $('[data-connection-account]', screen).textContent = label;
    action.textContent = button;
    action.disabled = current === 'waiting';
    action.classList.toggle('settings-button--primary', button !== 'Sign out');
    const ready = current === 'ready' || current === 'welcome';
    $('[data-connection-plan]', screen).hidden = !ready;
    $('[data-connection-models]', screen).hidden = !ready;
    if (current === 'welcome' && !welcome.open) welcome.showModal();
    if (current !== 'welcome' && welcome.open) welcome.close();
  }
  picker.addEventListener('change', draw);
  function dismiss() { picker.value = 'ready'; draw(); }
  $('[data-connection-dismiss]', screen).addEventListener('click', dismiss);
  welcome.addEventListener('cancel', (event) => { event.preventDefault(); dismiss(); });
  action.addEventListener('click', () => {
    if (picker.value === 'limit') { window.open('https://chatgpt.com/settings/usage', '_blank', 'noopener,noreferrer'); return; }
    picker.value = ['ready', 'ineligible'].includes(picker.value) ? 'signedOut' : 'ready';
    draw();
  });
  draw();
}
