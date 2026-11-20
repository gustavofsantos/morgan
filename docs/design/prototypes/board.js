import { $, $$, button, element, ask } from './dom.js';
import { boardCanvas, makeId, params, route, save, state } from './state.js';

const tools = { v: 'pointer', h: 'hand', d: 'doc', c: 'connect', n: 'postit' };
const svgNamespace = 'http://www.w3.org/2000/svg';

export function mount(board) {
  const boardId = params.get('board') || 'finance';
  const info = state.boards.find((entry) => entry.id === boardId) ?? state.boards[0];
  const canvas = boardCanvas(info.id);

  $('[data-board-title]', board).textContent = info.title;
  const world = $('[data-board-world]', board);
  const edges = $('[data-edges]', board);
  const zoom = $('[data-zoom]', board);
  const templates = new Map($$('[data-node]', board).map((node) => [node.dataset.node, node]));
  const focusIcon = $('a[aria-label="Open in focus"] svg', templates.get('posting'));
  const minimizeIcon = $('button[aria-label="Minimize"] svg', templates.get('examples'));
  const elements = new Map();
  for (const node of templates.values()) node.remove();
  const empty = element('p', 'Choose Document or Post-it, then click the board to add one.', { class: 'board-empty' });
  board.append(empty);

  let tool = 'pointer';
  let selected = null;
  let connectFrom = null;
  let gesture = null;
  let viewport = { x: 0, y: 0, scale: 1 };

  function updateViewport() {
    world.style.transform = `translate(${viewport.x}px, ${viewport.y}px) scale(${viewport.scale})`;
    board.style.backgroundSize = `${24 * viewport.scale}px ${24 * viewport.scale}px`;
    board.style.backgroundPosition = `${viewport.x}px ${viewport.y}px`;
    zoom.textContent = `${Math.round(viewport.scale * 100)}%`;
  }

  function drawEdges() {
    edges.replaceChildren();
    for (const [from, to, label] of canvas.edges) {
      const a = canvas.nodes.find((node) => node.id === from);
      const b = canvas.nodes.find((node) => node.id === to);
      if (!a || !b) continue;
      const ax = a.x + a.w / 2;
      const ay = a.y + a.h / 2;
      const bx = b.x + b.w / 2;
      const by = b.y + b.h / 2;
      const line = document.createElementNS(svgNamespace, 'line');
      for (const [name, value] of Object.entries({ x1: ax, y1: ay, x2: bx, y2: by })) {
        line.setAttribute(name, value);
      }
      line.setAttribute('stroke', selected === from || selected === to ? 'var(--accent)' : 'var(--connector)');
      line.setAttribute('stroke-width', '1.5');
      edges.append(line);
      if (label) {
        const text = document.createElementNS(svgNamespace, 'text');
        text.setAttribute('x', (ax + bx) / 2);
        text.setAttribute('y', (ay + by) / 2 - 6);
        text.setAttribute('text-anchor', 'middle');
        text.setAttribute('class', 'edge-label');
        text.textContent = label;
        edges.append(text);
      }
    }
  }

  function geometry(node, view) {
    Object.assign(view.style, { left: `${node.x}px`, top: `${node.y}px`, width: `${node.w}px`, height: `${node.h}px` });
  }

  function focusDoc(node) {
    if (node && node.kind !== 'postit') {
      location.href = route('FocusDoc', { item: node.item || node.id, board: info.id });
    }
  }

  function editable(node, view) {
    view.contentEditable = 'plaintext-only';
    view.setAttribute('role', 'textbox');
    view.setAttribute('aria-label', node.kind === 'postit' ? 'Post-it text' : 'Document text');
    view.textContent = node.text ?? '';
    view.addEventListener('input', () => {
      node.text = view.innerText;
      if (node.kind !== 'postit' || node.item) (state.documents[node.item || node.id] ??= {}).body = node.text;
      save();
    });
  }

  function drawNode(node) {
    const view = templates.get(node.id)?.cloneNode(true) ?? element('article', null, { class: 'created-node' });
    view.dataset.node = node.id;
    view.tabIndex = 0;
    if (node.kind === 'postit') {
      view.replaceChildren();
      view.dataset.postit = '';
      node.text = state.documents[node.item]?.body ?? node.text;
      const text = element('div', node.text || 'Double-click to edit', { class: 'postit-text' });
      view.append(text);
      if (node.expanded) editable(node, text);
    } else {
      const title = node.title || state.items.find((item) => item.id === (node.item || node.id))?.title || 'Reversal examples';
      const header = view.firstElementChild ?? element('header');
      if (!view.firstElementChild) {
        header.append(element('strong', title));
        view.append(header);
      }
      const existing = $('a, button', header);
      if (existing) existing.remove();
      const focus = button('', () => focusDoc(node), { class: 'node-focus', 'aria-label': 'Open in focus' });
      focus.append(focusIcon.cloneNode(true));
      header.append(focus);
      if (node.expanded) {
        const minimize = button('', () => toggle(node), { class: 'node-size', 'aria-label': 'Minimize' });
        minimize.append(minimizeIcon.cloneNode(true));
        header.append(minimize);
      }
      if (node.id === 'examples') {
        view.toggleAttribute('data-collapsed', !node.expanded);
        $$('p', view).forEach((paragraph, index) => {
          paragraph.contentEditable = 'plaintext-only';
          if (node.paragraphs?.[index] != null) paragraph.textContent = node.paragraphs[index];
          paragraph.addEventListener('input', () => {
            (node.paragraphs ??= [])[index] = paragraph.innerText;
            save();
          });
        });
      } else if (node.expanded) {
        while (view.children.length > 1) view.lastElementChild.remove();
        const text = element('div', null, { class: 'node-editor' });
        const doc = state.documents[node.item || node.id];
        node.text = doc?.body ?? (doc?.sections ? doc.sections.filter(Boolean).join('\n\n') : null) ??
          node.text ?? state.items.find((item) => item.id === (node.item || node.id))?.body ?? '';
        editable(node, text);
        view.append(text);
      } else if (!templates.has(node.id)) {
        view.append(element('p', node.text || state.documents[node.item || node.id]?.body || 'Double-click to edit'));
      }
    }
    const resize = element('button', null, { type: 'button', 'data-resize': '', 'aria-label': 'Resize node (arrow keys)' });
    resize.addEventListener('keydown', (event) => {
      const delta = { ArrowLeft: [-16, 0], ArrowRight: [16, 0], ArrowUp: [0, -16], ArrowDown: [0, 16] }[event.key];
      if (!delta) return;
      event.preventDefault();
      size(node, view, node.w + delta[0], node.h + delta[1]);
      save();
    });
    view.append(resize);
    geometry(node, view);
    view.toggleAttribute('data-selected', node.id === selected);
    elements.get(node.id)?.remove();
    elements.set(node.id, view);
    world.append(view);
    return view;
  }

  function size(node, view, width, height) {
    node.w = Math.max(120, width);
    node.h = Math.max(80, height);
    geometry(node, view);
    drawEdges();
  }

  function select(id) {
    elements.get(selected)?.removeAttribute('data-selected');
    selected = id;
    elements.get(selected)?.setAttribute('data-selected', '');
    drawEdges();
  }

  const toolButtons = $$('[role="toolbar"] button', board);
  Object.values(tools).forEach((name, index) => {
    toolButtons[index].dataset.toolButton = name;
    toolButtons[index].addEventListener('click', () => setTool(name));
  });

  function setTool(name) {
    tool = name;
    connectFrom = null;
    board.dataset.tool = tool;
    for (const button of toolButtons) button.setAttribute('aria-pressed', String(button.dataset.toolButton === tool));
  }

  function toggle(node) {
    node.expanded = !node.expanded;
    if (node.kind !== 'postit') {
      [node.w, node.h] = node.expanded ? [760, 600] : [290, 230];
    }
    const view = drawNode(node);
    (node.expanded && node.kind === 'postit' ? $('[contenteditable]', view) : view).focus();
    drawEdges();
    save();
  }

  function add(kind, x, y, title, tags = []) {
    const id = makeId();
    const node = { id, kind, x, y, w: kind === 'postit' ? 180 : 290, h: kind === 'postit' ? 150 : 230, title };
    if (kind === 'doc') state.items.unshift({ id, title, kind: 'Document', tags, boards: [info.id], edited: 'Just now' });
    canvas.nodes.push(node);
    empty.hidden = true;
    select(id);
    drawNode(node);
    setTool('pointer');
    toggle(node);
  }

  function artPoint(event) {
    const box = board.getBoundingClientRect();
    const scale = box.width / board.offsetWidth;
    return { x: (event.clientX - box.left) / scale, y: (event.clientY - box.top) / scale };
  }

  board.addEventListener('pointerdown', (event) => {
    if (gesture || event.button !== 0 || !event.isPrimary) return;
    if (event.target.closest('a, button:not([data-resize]), [contenteditable]')) return;
    const view = event.target.closest('[data-node]');
    const node = canvas.nodes.find((item) => item.id === view?.dataset.node);
    const point = artPoint(event);
    if (tool === 'hand') {
      gesture = { kind: 'pan', point, x: viewport.x, y: viewport.y, id: event.pointerId };
    } else if (tool === 'connect' && node) {
      if (connectFrom && connectFrom !== node.id) {
        if (!canvas.edges.some(([from, to]) => from === connectFrom && to === node.id)) {
          canvas.edges.push([connectFrom, node.id, '']);
          save();
        }
        setTool('pointer');
      } else connectFrom = node.id;
      select(node.id);
    } else if ((tool === 'doc' || tool === 'postit') && !node) {
      add(tool, (point.x - viewport.x) / viewport.scale, (point.y - viewport.y) / viewport.scale, 'Untitled document');
    } else if (tool === 'pointer') {
      select(node?.id ?? null);
      if (node) {
        view.focus({ preventScroll: true });
        gesture = { kind: event.target.closest('[data-resize]') ? 'resize' : 'move', point, x: node.x, y: node.y, w: node.w, h: node.h, node, view, id: event.pointerId };
      }
    }
  });

  board.addEventListener('pointermove', (event) => {
    if (!gesture || gesture.id !== event.pointerId) return;
    const { kind, point, x, y, w, h, node, view } = gesture;
    const current = artPoint(event);
    const dx = current.x - point.x;
    const dy = current.y - point.y;
    if (!gesture.moved && Math.hypot(dx, dy) < 3) return;
    if (!gesture.moved) board.setPointerCapture(event.pointerId);
    gesture.moved = true;
    if (kind === 'pan') {
      viewport.x = x + dx;
      viewport.y = y + dy;
      updateViewport();
    } else if (kind === 'resize') {
      size(node, view, w + dx / viewport.scale, h + dy / viewport.scale);
    } else {
      node.x = x + dx / viewport.scale;
      node.y = y + dy / viewport.scale;
      geometry(node, view);
      drawEdges();
    }
  });

  function endGesture(event) {
    if (gesture?.id !== event.pointerId) return;
    if (gesture.moved && gesture.kind !== 'pan') save();
    gesture = null;
  }

  window.addEventListener('pointerup', endGesture);
  window.addEventListener('pointercancel', endGesture);
  board.addEventListener('lostpointercapture', endGesture);
  board.addEventListener('dblclick', (event) => {
    const view = event.target.closest('[data-node]');
    if (!view || tool !== 'pointer' || event.target.closest('button, a, [contenteditable]')) return;
    toggle(canvas.nodes.find((node) => node.id === view.dataset.node));
  });

  board.addEventListener('wheel', (event) => {
    if (event.target.closest('[contenteditable], .node-editor')) return;
    event.preventDefault();
    const next = Math.min(2, Math.max(.2, viewport.scale * Math.exp(-event.deltaY * .002)));
    const point = artPoint(event);
    const ratio = next / viewport.scale;
    viewport = { x: point.x - (point.x - viewport.x) * ratio, y: point.y - (point.y - viewport.y) * ratio, scale: next };
    updateViewport();
  }, { passive: false });
  zoom.addEventListener('click', () => {
    viewport = { x: 0, y: 0, scale: 1 };
    updateViewport();
  });

  document.addEventListener('keydown', (event) => {
    if ($('dialog[open]') || event.ctrlKey || event.metaKey || event.altKey ||
        event.target.closest('input, textarea, select, button, a, [contenteditable]')) return;
    const nextTool = tools[event.key.toLowerCase()];
    if (nextTool) setTool(nextTool);
    if (event.key === 'Escape') {
      setTool('pointer');
      select(null);
    }
    const id = event.target.dataset.node || selected;
    const node = canvas.nodes.find((entry) => entry.id === id);
    if (!node) return;
    if (event.key === 'Enter') focusDoc(node);
    if (event.key === ' ') {
      event.preventDefault();
      toggle(node);
    }
    if (event.key === 'Delete') {
      canvas.nodes = canvas.nodes.filter((entry) => entry !== node);
      canvas.edges = canvas.edges.filter(([from, to]) => from !== node.id && to !== node.id);
      const item = state.items.find((entry) => entry.id === (node.item || node.id));
      if (item) item.boards = item.boards.filter((id) => id !== info.id);
      elements.get(node.id).remove();
      elements.delete(node.id);
      select(null);
      empty.hidden = canvas.nodes.length > 0;
      save();
    }
  });

  canvas.nodes.forEach(drawNode);
  empty.hidden = canvas.nodes.length > 0;
  setTool(tools[params.get('tool')] || 'pointer');
  const located = canvas.nodes.find((node) => node.id === params.get('node') || node.item === params.get('node'));
  select(located?.id);
  if (located && (located.x < 0 || located.y < 0 || located.x + located.w > board.offsetWidth || located.y + located.h > board.offsetHeight)) {
    viewport.x = (board.offsetWidth - located.w) / 2 - located.x;
    viewport.y = (board.offsetHeight - located.h) / 2 - located.y;
  }
  updateViewport();
  if (params.has('newDoc')) {
    ask('New document', [{ name: 'title', label: 'Title', value: params.get('newDoc') }], ({ title }) => {
      if (title.trim()) add('doc', 160, 150, title.trim(), params.has('tag') ? [params.get('tag')] : []);
    }, 'Create');
    history.replaceState(null, '', route('Main', { board: info.id }));
  }
}
