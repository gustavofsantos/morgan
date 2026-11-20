import { $, $$, button, element } from './dom.js';
import { boardCanvas, params, route, save, state } from './state.js';
import { docThreads, quoteRange, sameAnchor, threadPanel } from './threads.js';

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

// Comment tool inside the focused document: the whole document, a block, or a text selection.
function documentComments(screen, panel, body, id, title) {
  const blocks = $$('[data-comment-block]', body);
  const tool = $('[data-comment-tool]', screen);
  const count = $('[data-comment-count]', panel);
  const sidebar = $('[data-focus-comments]', screen);
  const docTarget = $('[data-comment-doc]', panel);
  const bubble = element('button', null, { type: 'button', class: 'comment-bubble', hidden: '' });
  bubble.append(element('span', 'Comment'), element('kbd', '⌘⌥M'));
  panel.append(bubble);
  const threadsOf = () => docThreads(id);
  let panelOpen = false;

  const blockName = (index) => $('h2', blocks[index])?.textContent || 'Document text';
  const text = (index) => $('[contenteditable]', blocks[index]);
  const blockText = (index) => text(index).innerText.trim();

  function resolve(anchor) {
    if (anchor.kind === 'doc') return { label: `${title} · whole document`, location: title, excerpt: 'The whole document, on every board it is placed.' };
    if (!blocks[anchor.block]) return null;
    if (anchor.kind === 'block') return { label: `${blockName(anchor.block)} · block`, location: title, excerpt: blockText(anchor.block) };
    if (!quoteRange(text(anchor.block), anchor.quote)) return null;
    const short = anchor.quote.length > 40 ? `${anchor.quote.slice(0, 40)}…` : anchor.quote;
    return { label: `“${short}” · text`, location: `${blockName(anchor.block)} · ${title}`, excerpt: `“${anchor.quote}”` };
  }

  // What the current selection or caret points at, if it sits inside one block.
  function selectionAnchor() {
    const selection = getSelection();
    if (!selection.rangeCount) return null;
    const range = selection.getRangeAt(0);
    const block = blocks.findIndex((entry) => entry.contains(range.commonAncestorContainer));
    if (block < 0) return null;
    const quote = selection.toString().trim();
    return quote && quoteRange(text(block), quote) ? { kind: 'text', block, quote } : { kind: 'block', block };
  }

  function compose(anchor) {
    const context = resolve(anchor);
    if (!context) return;
    bubble.hidden = true;
    threads.compose({ ...anchor, document: id }, context);
  }

  function renderDocument() {
    const { view } = threads;
    const active = view.thread?.anchor ?? view.anchor;
    screen.toggleAttribute('data-doc-comments', panelOpen);
    sidebar.hidden = !panelOpen;
    screen.toggleAttribute('data-selecting', view.mode === 'selecting');
    tool.setAttribute('aria-pressed', String(view.mode === 'selecting'));
    tool.style.background = view.mode === 'selecting' ? 'var(--accent-tint)' : 'transparent';
    count.setAttribute('aria-pressed', String(panelOpen));
    $('span', count).textContent = threadsOf().length ? `Comments · ${threadsOf().length}` : 'Comments';
    docTarget.setAttribute('aria-current', String(active?.kind === 'doc'));

    $$('.comment-marker', body).forEach((marker) => marker.remove());
    blocks.forEach((block, index) => {
      const onBlock = threadsOf().filter((thread) => thread.anchor.block === index);
      block.setAttribute('aria-current', String(active?.kind === 'block' && active.block === index));
      block.toggleAttribute('data-has-thread', onBlock.length > 0);
      if (!onBlock.length) return;
      const marker = element('button', String(onBlock.length), {
        type: 'button', class: 'comment-marker', contenteditable: 'false',
        'aria-label': `${onBlock.length} comment thread${onBlock.length > 1 ? 's' : ''} on ${blockName(index)}`,
        'aria-pressed': String(onBlock.includes(view.thread)),
      });
      marker.addEventListener('click', () => threads.open(onBlock[0]));
      block.append(marker);
    });

    if (!('highlights' in CSS)) return;
    const quotes = threadsOf().filter((thread) => thread.anchor.kind === 'text' && !sameAnchor(thread.anchor, active)).map((thread) => thread.anchor);
    const ranges = (anchors) => anchors.map((anchor) => blocks[anchor.block] && quoteRange(text(anchor.block), anchor.quote)).filter(Boolean);
    CSS.highlights.set('comment-quote', new Highlight(...ranges(quotes)));
    CSS.highlights.set('comment-quote-active', new Highlight(...ranges(active?.kind === 'text' ? [active] : [])));
  }

  const threads = threadPanel({
    panel: $('[data-panel]', sidebar),
    status: $('[data-status]', sidebar),
    title,
    threads: threadsOf,
    resolve,
    selecting: () => [
      element('p', 'Click the title for the whole document, click a block, or select text.'),
      button('Comment on the whole document', () => compose({ kind: 'doc' })),
    ],
    onChange: (view) => {
      if (view.mode !== 'idle') panelOpen = true;
      renderDocument();
    },
    onClose: () => {
      panelOpen = false;
      threads.show({ mode: 'idle' });
      count.focus();
    },
  });

  function toggleTool() {
    threads.show({ mode: threads.view.mode === 'selecting' ? 'idle' : 'selecting' });
  }

  tool.addEventListener('click', toggleTool);
  count.addEventListener('click', () => {
    panelOpen = !panelOpen;
    threads.show({ mode: 'idle' });
  });
  bubble.addEventListener('pointerdown', (event) => event.preventDefault());
  bubble.addEventListener('click', () => compose(selectionAnchor()));
  body.addEventListener('input', renderDocument);
  body.addEventListener('mouseup', (event) => {
    if (threads.view.mode !== 'selecting' || event.target.closest('.comment-marker')) return;
    if (event.target.closest('[data-comment-doc]')) compose({ kind: 'doc' });
    else if (event.target.closest('[data-comment-block]')) compose(selectionAnchor());
  });
  document.addEventListener('selectionchange', () => {
    const anchor = threads.view.mode === 'selecting' ? null : selectionAnchor();
    bubble.hidden = anchor?.kind !== 'text';
    if (bubble.hidden) return;
    const box = getSelection().getRangeAt(0).getBoundingClientRect();
    const frame = panel.getBoundingClientRect();
    const scale = frame.width / panel.offsetWidth;
    bubble.style.left = `${Math.max(8, (box.left - frame.left) / scale)}px`;
    bubble.style.top = `${(box.top - frame.top) / scale - 40}px`;
  });
  document.addEventListener('keydown', (event) => {
    if ($('dialog[open]')) return;
    if ((event.metaKey || event.ctrlKey) && event.altKey && event.code === 'KeyM') {
      event.preventDefault();
      const anchor = selectionAnchor();
      if (anchor) compose(anchor);
      else toggleTool();
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === 'Escape') {
      const { view } = threads;
      if (view.mode === 'session') threads.open(view.thread);
      else if (view.mode !== 'idle') threads.show({ mode: 'idle' });
      else if (panelOpen) {
        panelOpen = false;
        threads.show({ mode: 'idle' });
      } else return;
      event.stopImmediatePropagation();
      return;
    }
    if (event.key.toLowerCase() === 'm' && !event.repeat && !event.target.closest('input, textarea, select, [contenteditable]')) {
      event.preventDefault();
      toggleTool();
    }
  });

  threads.show({ mode: 'idle' });
}

// Live word count in the footer, refreshed once typing settles.
function wordCount(panel, body) {
  const counter = $('[data-word-count]', panel);
  let timer = 0;
  const words = () => {
    const text = $$('[data-comment-block]', body).map((block) => {
      const copy = block.cloneNode(true);
      $$('.comment-marker', copy).forEach((marker) => marker.remove());
      return copy.textContent;
    }).join(' ');
    const count = text.split(/\s+/).filter(Boolean).length;
    counter.textContent = `${count} ${count === 1 ? 'word' : 'words'}`;
  };
  return { words, dirty() { clearTimeout(timer); timer = setTimeout(words, 300); } };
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
  body.style.overflowY = 'auto';
  const title = item?.title || node?.title || (id === 'examples' ? 'Reversal examples' : heading.textContent);
  heading.textContent = title;
  panel.setAttribute('aria-label', `${title}, in focus`);
  $('[data-board-title]', screen).textContent = board?.title || 'Platform finance';
  $('[data-focus-title]', screen).textContent = title;
  $('[data-file]', panel).textContent = `${title.toLowerCase().replaceAll(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}.md`;
  heading.tabIndex = -1;
  const tags = $('[data-doc-tags]', panel);
  if (tags && item) tags.replaceChildren(...item.tags.map((tag) => element('span', `#${tag}`, { class: 'tag-pill' })));

  if (id === 'posting' && doc.body == null) {
    sections(body, doc);
  } else {
    for (const child of [...body.children]) if (child !== heading && child !== tags) child.remove();
    const editor = element('div', null, { 'data-doc-editor': '', class: 'doc-editor' });
    edit(editor, 'Document text', (body) => { doc.body = body; }, doc.body ?? item?.body ?? node?.text ?? '');
    const block = element('div', null, { 'data-comment-block': '' });
    block.append(editor);
    body.append(block);
  }
  documentComments(screen, panel, body, id, title);
  const count = wordCount(panel, body);
  body.addEventListener('input', count.dirty);
  count.words();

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
  $$('[role="toolbar"] button:not([data-comment-tool])', screen).forEach((control, index) => {
    control.addEventListener('click', () => { location.href = route('Main', { board: boardId, tool: toolKeys[index] }); });
  });
  // Escape steps out of the text first, like the agent workspace returning focus to its heading.
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || $('dialog[open]') || !event.target.closest?.('[contenteditable]')) return;
    event.stopImmediatePropagation();
    heading.focus();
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
