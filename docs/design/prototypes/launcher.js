import { $, element } from './dom.js';
import { boardCanvas, params, route, state } from './state.js';

export function mount(screen) {
  const query = $('#q', screen);
  const list = $('[data-launcher-list]', screen);
  const close = $('a[href="Main.dc.html"]', screen);
  const from = params.get('from') || '';
  close.href = /^(Main|Home|Knowledge|FocusDoc|NodeSizes|Session|Record)\.dc\.html(?:\?|$)/.test(from) ? from : route('Main');
  if (from) query.value = '';
  const boardId = new URL(close.href).searchParams.get('board') || 'finance';
  const items = state.items.map((item) => {
    const focus = item.kind === 'Session record' ? route('Record') : route('FocusDoc', { item: item.id, board: item.boards[0] || 'finance' });
    const board = item.boards[0];
    const node = board && boardCanvas(board).nodes.find((entry) => (entry.item || entry.id) === item.id);
    const jump = board ? route('Main', { board, node: node?.id ?? item.id }) : focus;
    return { title: item.title, meta: item.tags.map((tag) => `#${tag}`).join(' '), kind: item.kind, search: item.body, href: jump, focus };
  });
  const boards = state.boards.filter((board) => !board.archived).map((board) => ({
    title: board.title, meta: board.tag ? `#${board.tag}` : '', kind: 'Whiteboard', href: route('Main', { board: board.id }),
  }));
  const postits = state.boards.filter((board) => !board.archived).flatMap(({ id: board }) => boardCanvas(board).nodes
    .filter((node) => node.kind === 'postit' && node.text)
    .map((node) => ({ title: node.text, kind: 'Post-it', href: route('Main', { board, node: node.id }) })));
  const tags = [...new Set([...state.items.flatMap((item) => item.tags), ...state.tags])].map((tag) => ({
    title: `#${tag}`, kind: 'Tag', href: route('Knowledge', { tag }),
  }));
  let rows = [];
  let index = 0;

  function highlight() {
    rows.forEach((row, position) => row.setAttribute('aria-selected', String(position === index)));
    if (rows[index]) {
      query.setAttribute('aria-activedescendant', rows[index].id);
      rows[index].scrollIntoView({ block: 'nearest' });
    } else {
      query.removeAttribute('aria-activedescendant');
    }
  }

  function render() {
    const text = query.value.trim();
    const term = text.replace(/^[>#]\s*/, '').toLowerCase();
    const commands = [
      { title: 'New document', href: route('Main', { board: boardId, newDoc: /^[>#]/.test(text) ? '' : text, ...(text.startsWith('#') && term ? { tag: term } : {}) }) },
      { title: 'New whiteboard', href: route('Home', { newBoard: text.startsWith('>') ? '' : text }) },
      { title: 'Open Knowledge', href: route('Knowledge', text.startsWith('#') && term ? { tag: term } : {}) },
      { title: 'Open session', href: route('Session') },
    ];
    const matches = text.startsWith('>') ? [] : [...(text.startsWith('#') ? tags : [...items, ...boards, ...postits, ...tags])]
      .filter((item) => [item.title, item.meta, item.search].join(' ').toLowerCase().includes(term))
      .slice(0, 7);
    const actions = commands.filter((command) => !text.startsWith('>') || command.title.toLowerCase().includes(term));
    list.replaceChildren();
    rows = [];
    index = 0;

    function group(title, entries) {
      if (!entries.length) return;
      list.append(element('div', title, { class: 'launcher-heading', role: 'presentation' }));
      for (const item of entries) {
        const row = element('div', null, { id: `result-${rows.length}`, role: 'option', 'data-result': '', class: 'launcher-row' });
        row.append(element('span', item.title), element('span', item.meta, { class: 'launcher-meta' }), element('span', item.kind, { class: 'launcher-kind' }));
        row.dataset.href = item.href;
        if (item.focus) row.dataset.focus = item.focus;
        row.addEventListener('pointerdown', (event) => event.preventDefault());
        row.addEventListener('click', () => { location.href = item.href; });
        rows.push(row);
        list.append(row);
      }
    }
    group('Find', matches);
    group('Commands', actions);
    if (!rows.length) list.append(element('p', 'No matching commands.'));
    highlight();
  }

  query.addEventListener('input', render);
  query.addEventListener('keydown', (event) => {
    if (!rows.length) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      index = (index + (event.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length;
      highlight();
    }
    if (event.key === 'Enter' && !event.isComposing) {
      const { href, focus } = rows[index].dataset;
      location.href = (event.metaKey || event.ctrlKey) && focus ? focus : href;
    }
  });
  document.addEventListener('keydown', (event) => { if (event.key === 'Escape' && !$('dialog[open]')) location.href = close.href; });
  render();
  query.focus({ preventScroll: true });
}
