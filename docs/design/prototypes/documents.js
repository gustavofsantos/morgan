import { $, $$, element } from './dom.js';
import { boardCanvas, params, route, save, state } from './state.js';

function edit(view, label, update, value) {
  view.contentEditable = 'plaintext-only';
  view.setAttribute('role', 'textbox');
  view.setAttribute('aria-label', label);
  view.setAttribute('aria-multiline', 'true');
  if (value != null) view.textContent = value;
  view.addEventListener('input', () => { update(view.innerText); save(); });
}

function sections(view, doc) {
  $$('p', view).forEach((paragraph, index) => {
    edit(paragraph, paragraph.previousElementSibling?.textContent || `Paragraph ${index + 1}`, (value) => {
      (doc.sections ??= [])[index] = value;
    }, doc.sections?.[index]);
  });
}

function comments(doc, list, input, submit) {
  const render = () => {
    list.replaceChildren(...(doc.comments ?? []).map((text) => element('li', text)));
    list.hidden = !list.children.length;
  };
  function add() {
    if (!input.value.trim()) return;
    (doc.comments ??= []).push(input.value.trim());
    input.value = '';
    save();
    render();
  }
  list.setAttribute('aria-live', 'polite');
  input.addEventListener('keydown', (event) => { if (event.key === 'Enter') add(); });
  submit.addEventListener('click', add);
  render();
}

function mountFocus(screen) {
  const id = params.get('item') || 'posting';
  const boardId = params.get('board') || 'finance';
  const item = state.items.find((entry) => entry.id === id);
  const board = state.boards.find((entry) => entry.id === boardId);
  const node = boardCanvas(boardId).nodes.find((entry) => (entry.item || entry.id) === id);
  const doc = state.documents[id] ??= {};
  const panel = $('[data-focus-panel]', screen);
  const heading = $('h1', panel);
  const body = heading.parentElement;
  const template = $('section[aria-label="Connections"]', panel);
  body.style.overflowY = 'auto';
  const title = item?.title || node?.title || (id === 'examples' ? 'Reversal examples' : heading.textContent);
  heading.textContent = title;
  panel.setAttribute('aria-label', `${title}, in focus`);
  $('[data-board-title]', screen).textContent = board?.title || 'Platform finance';
  $('[data-focus-title]', screen).textContent = title;
  $('[data-file]', panel).textContent = `${title.toLowerCase().replaceAll(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}.md · saved`;
  const tags = $('[data-doc-tags]', panel);
  if (tags && item) tags.replaceChildren(...item.tags.map((tag) => element('span', `#${tag}`, { class: 'tag-pill' })));

  if (id === 'posting' && doc.body == null) {
    sections(body, doc);
  } else {
    for (const child of [...body.children]) if (child !== heading && child !== tags) child.remove();
    const editor = element('div', null, { 'data-doc-editor': '', class: 'doc-editor' });
    edit(editor, 'Document text', (body) => { doc.body = body; }, doc.body ?? item?.body ?? node?.text ?? '');
    body.append(editor);
  }

  const list = element('ul', null, { class: 'demo-comments' });
  const input = element('input', null, { id: 'focus-comment', placeholder: 'Write a comment…' });
  const form = element('div', null, { class: 'focus-comments' });
  const submit = element('button', 'Comment', { type: 'button' });
  form.append(element('label', 'Add a comment', { for: input.id }), input, submit);
  body.insertBefore(list, template.parentElement === body ? template : null);
  body.insertBefore(form, template.parentElement === body ? template : null);
  comments(doc, list, input, submit);

  const close = $('[aria-label="Close focus"]', panel);
  const from = params.get('from');
  close.href = /^Knowledge\.dc\.html(?:\?|$)/.test(from ?? '') ? from : route('Main', { board: boardId });
  $('[aria-label="Locate on canvas"]', panel).href = route('Main', { board: boardId, node: node?.id ?? id });
  for (const link of $$('[data-locate]', panel)) link.href = route('Main', { board: boardId, node: link.dataset.locate });
  const maximize = $('[aria-label="Full screen"]', panel);
  maximize.addEventListener('click', () => {
    const full = panel.toggleAttribute('data-fullscreen');
    maximize.setAttribute('aria-pressed', String(full));
    maximize.setAttribute('aria-label', full ? 'Exit full screen' : 'Full screen');
  });
  const toolKeys = ['v', 'h', 'd', 'c', 'n'];
  $$('[role="toolbar"] button', screen).forEach((control, index) => {
    control.addEventListener('click', () => { location.href = route('Main', { board: boardId, tool: toolKeys[index] }); });
  });
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || $('dialog[open]')) return;
    if (panel.hasAttribute('data-fullscreen')) maximize.click();
    else location.href = close.href;
  });
}

function mountSizes(screen) {
  const preview = $('[data-minimized]', screen);
  const expanded = $('article', screen);
  const doc = state.documents.posting ??= {};
  const input = $('#cmt', screen);
  const submit = $('button', input.parentElement);
  const list = element('ul', null, { class: 'demo-comments' });
  input.parentElement.before(list);
  comments(doc, list, input, submit);
  sections(expanded, doc);

  const minimize = $('[aria-label="Minimize"]', expanded);
  const defaults = { width: expanded.style.width, height: expanded.style.height };
  function toggle(node) {
    const collapse = node === expanded && !expanded.hasAttribute('data-sample-collapsed');
    expanded.toggleAttribute('data-sample-collapsed', collapse);
    expanded.toggleAttribute('data-selected', !collapse);
    preview.toggleAttribute('data-selected', collapse);
    expanded.style.width = collapse ? '290px' : defaults.width;
    expanded.style.height = collapse ? '230px' : defaults.height;
    minimize.setAttribute('aria-label', collapse ? 'Expand live document' : 'Minimize');
    (collapse ? preview : expanded).focus();
  }

  for (const node of [preview, expanded]) {
    node.dataset.node = '';
    node.tabIndex = 0;
    node.addEventListener('dblclick', (event) => {
      if (!event.target.closest('button, input, [contenteditable]')) toggle(node);
    });
    node.addEventListener('keydown', (event) => {
      if (event.target === node && event.key === ' ') {
        event.preventDefault();
        toggle(node);
      }
    });
    const resize = element('button', null, { type: 'button', 'data-resize': '', 'aria-label': 'Resize node (arrow keys)' });
    node.append(resize);
    const size = (w, h) => {
      node.style.width = `${Math.max(210, w)}px`;
      node.style.height = `${Math.max(100, h)}px`;
    };
    resize.addEventListener('keydown', (event) => {
      const deltas = { ArrowUp: [0, -16], ArrowDown: [0, 16], ArrowLeft: [-16, 0], ArrowRight: [16, 0] };
      const delta = deltas[event.key];
      if (!delta) return;
      event.preventDefault();
      size(node.offsetWidth + delta[0], node.offsetHeight + delta[1]);
    });
    resize.addEventListener('pointerdown', (event) => {
      if (!event.isPrimary || event.button !== 0) return;
      const width = node.offsetWidth;
      const height = node.offsetHeight;
      const scale = node.getBoundingClientRect().width / width;
      const controller = new AbortController();
      resize.setPointerCapture(event.pointerId);
      resize.addEventListener('pointermove', (move) => {
        if (move.pointerId !== event.pointerId) return;
        size(width + (move.clientX - event.clientX) / scale, height + (move.clientY - event.clientY) / scale);
      }, { signal: controller.signal });
      resize.addEventListener('lostpointercapture', () => controller.abort(), { once: true });
    });
  }
  $('[aria-label="Expand"]', preview).addEventListener('click', () => toggle(preview));
  minimize.addEventListener('click', () => toggle(expanded));
}

export function mount(screen) {
  if ($('[data-focus-panel]', screen)) mountFocus(screen);
  else mountSizes(screen);
}
