import { $, button, element, ask } from './prototypes/dom.js';
import { reset, route } from './prototypes/state.js';

const artboard = $('#artboard');
artboard.style.width = `${artboard.dataset.width}px`;
artboard.style.height = `${artboard.dataset.height}px`;
const page = location.pathname.split('/').pop() || 'Main.dc.html';
const stages = {
  'Main.dc.html': () => import('./prototypes/board.js'),
  'Home.dc.html': () => import('./prototypes/home.js'),
  'Knowledge.dc.html': () => import('./prototypes/knowledge.js'),
  'Launcher.dc.html': () => import('./prototypes/launcher.js'),
  'FocusDoc.dc.html': () => import('./prototypes/documents.js'),
  'NodeSizes.dc.html': () => import('./prototypes/documents.js'),
  'Session.dc.html': () => import('./prototypes/agent.js'),
  'CommentTool.dc.html': () => import('./prototypes/comments.js'),
  'Record.dc.html': () => import('./prototypes/session.js'),
  'Settings.dc.html': () => import('./prototypes/settings.js'),
};

const bar = element('nav', null, { class: 'preview-bar', 'aria-label': 'Design preview' });
const picker = element('select', null, { 'aria-label': 'Artboard' });
const viewport = element('div', null, { class: 'preview-viewport' });
const sizing = element('select', null, { 'aria-label': 'Preview scale' });
sizing.add(new Option('Fit to window', 'fit'));
sizing.add(new Option('Actual size', 'actual'));
sizing.value = sessionStorage.getItem('morgan.design.scale') ?? 'fit';
bar.append(
  element('strong', 'Morgan design'),
  picker,
  sizing,
  button('Reset demo', () => ask('Reset all demo data?', [], reset, 'Reset')),
);
artboard.before(bar, viewport);
viewport.append(artboard);
// State frames (`[data-state-frames]`) sit under the artboard, stacked, at the artboard's scale.
const stateFrames = document.querySelector('[data-state-frames]');
if (stateFrames) {
  viewport.classList.add('preview-viewport--stacked');
  viewport.append(stateFrames);
}

function fit() {
  const width = viewport.clientWidth - 24;
  const height = viewport.clientHeight - 24;
  const scale = Math.max(.01, Math.min(1, width / artboard.dataset.width, height / artboard.dataset.height));
  artboard.style.zoom = sizing.value === 'actual' ? '1' : String(scale);
  if (stateFrames) stateFrames.style.zoom = artboard.style.zoom;
}

new ResizeObserver(fit).observe(viewport);
sizing.addEventListener('change', () => {
  sessionStorage.setItem('morgan.design.scale', sizing.value);
  fit();
});
fit();

function launcherUrl() {
  return route('Launcher', { from: page + location.search });
}

const launcher = $('[aria-label="Open launcher"]', artboard);
if (launcher) launcher.href = launcherUrl();
document.addEventListener('keydown', (event) => {
  if ((event.ctrlKey || event.metaKey) && event.key === ',' && page !== 'Settings.dc.html') {
    event.preventDefault();
    location.href = route('Settings', { from: page + location.search });
    return;
  }
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k' && page !== 'Launcher.dc.html') {
    event.preventDefault();
    location.href = launcherUrl();
  }
});

const canvas = await fetch('./canvas.json').then((response) => {
  if (!response.ok) throw new Error('Could not load canvas.json');
  return response.json();
});
for (const [file, board] of Object.entries(canvas.boards)) {
  picker.add(new Option(board.title, file));
}
picker.value = page;
picker.addEventListener('change', () => { location.href = picker.value; });

try {
  const prototype = await stages[page]?.();
  prototype?.mount(artboard);
} catch (error) {
  bar.append(element('span', `Prototype could not start: ${error.message}`, { role: 'alert' }));
  throw error;
}
