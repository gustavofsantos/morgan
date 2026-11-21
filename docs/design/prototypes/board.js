import { $, $$, button, element, ask } from './dom.js';
import { boardCanvas, makeId, params, route, save, state } from './state.js';
import { docThreads, quoteRange, threadPanel } from './threads.js';

const tools = { v: 'pointer', h: 'hand', d: 'doc', c: 'connect', n: 'postit', m: 'comment' };
const svgNamespace = 'http://www.w3.org/2000/svg';

export function mount(board) {
  const boardId = params.get('board') || 'finance';
  const info = state.boards.find((entry) => entry.id === boardId) ?? state.boards[0];
  const canvas = boardCanvas(info.id);

  $('[data-board-title]', board).textContent = info.title;
  if (!state.settings.grid) board.style.backgroundImage = 'none';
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
  let commentPanel = null;
  let commentsOpen = false;
  let activeEdge = null;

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
      const commented = activeEdge?.from === from && activeEdge?.to === to;
      line.setAttribute('stroke', commented || selected === from || selected === to ? 'var(--accent)' : 'var(--connector)');
      line.setAttribute('stroke-width', commented ? '2.5' : '1.5');
      const hit = line.cloneNode();
      hit.setAttribute('class', 'edge-hit');
      Object.assign(hit.dataset, { edgeHit: '', from, to });
      edges.append(line, hit);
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

  function docTitle(node) {
    return node.title || state.items.find((item) => item.id === (node.item || node.id))?.title || 'Reversal examples';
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
      const title = docTitle(node);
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
    paintComments();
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
    board.toggleAttribute('data-selecting', tool === 'comment');
    for (const button of toolButtons) button.setAttribute('aria-pressed', String(button.dataset.toolButton === tool));
    if (commentPanel && (tool === 'comment') !== (commentPanel.view.mode === 'selecting')) {
      commentPanel.show({ mode: tool === 'comment' ? 'selecting' : 'idle' });
    }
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
    if (event.target.closest('a, button:not([data-resize]), [contenteditable], .comment-sidebar')) return;
    const view = event.target.closest('[data-node]');
    const node = canvas.nodes.find((item) => item.id === view?.dataset.node);
    const point = artPoint(event);
    if (tool === 'hand' || (tool === 'comment' && !node)) {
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
    if (event.target.closest('[contenteditable], .node-editor, .comment-sidebar')) return;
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

  // Comment tool: whole documents, blocks and text in expanded nodes, post-its and connections.
  // Document threads live on the document (shared with focus); the rest live on this board.
  const sidebar = $('[data-board-comments]', board);
  const commentCount = $('[data-comment-count]', board);
  const isDoc = (node) => node.kind !== 'postit';
  const docId = (node) => node.item || node.id;
  const boardThreads = () => (canvas.threads ??= []);
  const docIds = () => [...new Set(canvas.nodes.filter(isDoc).map(docId))];
  const allThreads = () => [...boardThreads(), ...docIds().flatMap(docThreads)];
  let revealed = null;
  const short = (quote) => (quote.length > 40 ? `${quote.slice(0, 40)}…` : quote);

  // Blocks of an expanded document node: its sections, or its single editor as block 0.
  function blocksOf(node) {
    const view = elements.get(node.id);
    if (!view || !node.expanded || !isDoc(node)) return [];
    const paragraphs = $$('p[contenteditable]', view);
    if (paragraphs.length) return paragraphs.map((text) => ({ block: text.parentElement, text }));
    return $$('.node-editor', view).map((text) => ({ text }));
  }

  function resolveComment(anchor) {
    const nodeName = (id) => {
      const node = canvas.nodes.find((entry) => entry.id === id);
      return node && isDoc(node) ? docTitle(node) : 'Post-it';
    };
    if (anchor.kind === 'edge') {
      const edge = canvas.edges.find(([from, to]) => from === anchor.from && to === anchor.to);
      return edge && { label: `${edge[2] || 'connection'} · connection`, location: info.title, excerpt: `${nodeName(edge[0])} → ${nodeName(edge[1])}` };
    }
    if (anchor.kind === 'node') {
      const node = canvas.nodes.find((entry) => entry.id === anchor.node);
      return node && { label: 'Post-it · note', location: info.title, excerpt: node.text || 'Empty post-it' };
    }
    const node = canvas.nodes.find((entry) => isDoc(entry) && docId(entry) === anchor.document);
    if (!node) return null;
    const title = docTitle(node);
    if (anchor.kind === 'doc') return { label: `${title} · whole document`, location: title, excerpt: 'The whole document, on every board it is placed.' };
    const target = blocksOf(node)[anchor.block];
    const blockName = $('h2', target?.block ?? board)?.textContent;
    const label = anchor.kind === 'text' ? `“${short(anchor.quote)}” · text` : `${target?.block ? blockName : `Block ${anchor.block + 1}`} · block`;
    // Not rendered here (minimized node): the thread still lives in the document.
    if (!target) return { label, location: `${title} · open the document to see it`, excerpt: anchor.quote ? `“${anchor.quote}”` : `Block ${anchor.block + 1} of ${title}` };
    if (anchor.kind === 'text' && !quoteRange(target.text, anchor.quote)) return null;
    return { label, location: target.block ? `${blockName} · ${title}` : title, excerpt: anchor.quote ? `“${anchor.quote}”` : target.text.innerText.trim() };
  }

  // What a click (or the current selection) in the board points at.
  function anchorAt(element) {
    const hit = element.closest('[data-edge-hit]');
    if (hit) return { kind: 'edge', from: hit.dataset.from, to: hit.dataset.to };
    const node = canvas.nodes.find((entry) => entry.id === element.closest('[data-node]')?.dataset.node);
    if (!node) return null;
    if (!isDoc(node)) return { kind: 'node', node: node.id };
    const document = docId(node);
    const blocks = blocksOf(node);
    const block = blocks.findIndex((entry) => (entry.block ?? entry.text).contains(element));
    if (block < 0) return { kind: 'doc', document };
    const quote = getSelection().toString().trim();
    if (quote && quoteRange(blocks[block].text, quote)) return { kind: 'text', document, block, quote };
    return blocks[block].block ? { kind: 'block', document, block } : { kind: 'doc', document };
  }

  function composeComment(anchor) {
    const context = anchor && resolveComment(anchor);
    if (context) commentPanel.compose(anchor, context);
  }

  function paintComments() {
    if (!commentPanel) return;
    const { view } = commentPanel;
    const active = view.thread?.anchor ?? view.anchor;
    board.toggleAttribute('data-comments-open', commentsOpen);
    sidebar.hidden = !commentsOpen;
    commentCount.setAttribute('aria-pressed', String(commentsOpen));
    const total = allThreads().length;
    $('span', commentCount).textContent = total ? `Comments · ${total}` : 'Comments';
    const quotes = [];
    const current = [];
    for (const node of canvas.nodes) {
      const nodeView = elements.get(node.id);
      if (!nodeView) continue;
      const owned = isDoc(node)
        ? docThreads(docId(node))
        : boardThreads().filter((thread) => thread.anchor.kind === 'node' && thread.anchor.node === node.id);
      const isActive = isDoc(node)
        ? active?.kind === 'doc' && active.document === docId(node)
        : active?.kind === 'node' && active.node === node.id;
      nodeView.toggleAttribute('data-comment-active', Boolean(isActive));
      $$('.comment-marker', nodeView).forEach((marker) => marker.remove());
      const footer = $$('span', nodeView).find((span) => /comment/.test(span.textContent) && !span.children.length);
      if (footer) footer.textContent = `· ${owned.length} comment${owned.length === 1 ? '' : 's'}`;
      if (owned.length) {
        const badge = button(String(owned.length), () => commentPanel.open(owned[0]), {
          class: 'comment-marker node-comments',
          'aria-label': `${owned.length} comment thread${owned.length > 1 ? 's' : ''} on ${isDoc(node) ? docTitle(node) : 'post-it'}`,
          'aria-pressed': String(owned.includes(view.thread)),
        });
        nodeView.append(badge);
      }
      blocksOf(node).forEach(({ block, text }, index) => {
        const onBlock = owned.filter((thread) => thread.anchor.kind !== 'doc' && thread.anchor.block === index);
        for (const thread of onBlock.filter((entry) => entry.anchor.kind === 'text')) {
          const range = quoteRange(text, thread.anchor.quote);
          if (range) (thread.anchor === active ? current : quotes).push(range);
        }
        if (!block) return;
        block.setAttribute('data-comment-block', '');
        block.setAttribute('aria-current', String(active?.kind === 'block' && active.document === docId(node) && active.block === index));
        block.toggleAttribute('data-has-thread', onBlock.length > 0);
        if (!onBlock.length) return;
        block.append(button(String(onBlock.length), () => commentPanel.open(onBlock[0]), {
          class: 'comment-marker', 'aria-label': `${onBlock.length} comment thread${onBlock.length > 1 ? 's' : ''} on ${$('h2', block)?.textContent}`,
          'aria-pressed': String(onBlock.includes(view.thread)),
        }));
      });
    }
    if ('highlights' in CSS) {
      CSS.highlights.set('comment-quote', new Highlight(...quotes));
      CSS.highlights.set('comment-quote-active', new Highlight(...current));
    }
    const edge = active?.kind === 'edge' ? active : null;
    if (edge !== activeEdge) {
      activeEdge = edge;
      drawEdges();
    }
    if (commentsOpen && active && active !== revealed) reveal(active);
    revealed = active;
  }

  // Pan just enough that the target of the open thread is not under the panel.
  function reveal(anchor) {
    const id = anchor.kind === 'edge' ? anchor.to : anchor.node;
    const node = canvas.nodes.find((entry) => (anchor.document ? isDoc(entry) && docId(entry) === anchor.document : entry.id === id));
    if (!node) return;
    const left = viewport.x + node.x * viewport.scale;
    const overflow = left + node.w * viewport.scale - (board.offsetWidth - sidebar.offsetWidth - 24);
    if (overflow <= 0) return;
    viewport.x -= Math.min(overflow, left - 24);
    updateViewport();
  }

  commentPanel = threadPanel({
    panel: $('[data-panel]', sidebar),
    status: $('[data-status]', sidebar),
    title: info.title,
    threads: allThreads,
    add: (thread) => (thread.anchor.document ? docThreads(thread.anchor.document) : boardThreads()).unshift(thread),
    resolve: resolveComment,
    selecting: () => [element('p', 'Click a document for the whole document, a block or selected text in an expanded document, a post-it, or a connection.')],
    onChange: (view) => {
      if (view.mode !== 'idle') commentsOpen = true;
      if ((view.mode === 'selecting') !== (tool === 'comment')) setTool(view.mode === 'selecting' ? 'comment' : 'pointer');
      paintComments();
    },
    onClose: () => {
      commentsOpen = false;
      commentPanel.show({ mode: 'idle' });
      commentCount.focus();
    },
  });

  commentCount.addEventListener('click', () => {
    commentsOpen = !commentsOpen;
    commentPanel.show({ mode: 'idle' });
  });
  board.addEventListener('mouseup', (event) => {
    if (tool !== 'comment' || event.button !== 0 || event.target.closest('a, button, .comment-sidebar')) return;
    composeComment(anchorAt(event.target));
  });
  board.addEventListener('input', paintComments);
  // Capture, so one Escape steps the comment panel back before the board resets its tool.
  document.addEventListener('keydown', (event) => {
    if ($('dialog[open]')) return;
    if ((event.metaKey || event.ctrlKey) && event.altKey && event.code === 'KeyM') {
      event.preventDefault();
      const selection = getSelection();
      const from = selection.rangeCount && !selection.isCollapsed ? selection.anchorNode.parentElement : null;
      const anchor = from && anchorAt(from);
      if (anchor) composeComment(anchor);
      else setTool(tool === 'comment' ? 'pointer' : 'comment');
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const typing = event.target.closest('input, textarea, select, [contenteditable]');
    if (event.key.toLowerCase() === 'm' && !typing) {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!event.repeat) setTool(tool === 'comment' ? 'pointer' : 'comment');
      return;
    }
    if (event.key !== 'Escape') return;
    const { view } = commentPanel;
    if (view.mode === 'session') commentPanel.open(view.thread);
    else if (view.mode === 'selecting') setTool('pointer');
    else if (view.mode !== 'idle') commentPanel.show({ mode: 'idle' });
    else if (commentsOpen) {
      commentsOpen = false;
      commentPanel.show({ mode: 'idle' });
    } else return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true);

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
