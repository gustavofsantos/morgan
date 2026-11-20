import { $, $$, ask, element } from './dom.js';
import { addPlacement, boardCanvas, makeId, params, route, save, state } from './state.js';
import { matchesTag, tagsIn, tagTree } from './tags.js';

export function mount(screen) {
  const template = $('#knowledge-row', screen);
  const rows = template.parentElement;
  const preview = $('[aria-label="Preview"]', screen);
  const outline = $('[data-outline]', preview);
  const sample = [...outline.children].map((section) => section.cloneNode(true));
  const tags = $('[data-preview-tags]', preview);
  const addTag = $('[data-add-tag]', tags);
  const nav = $('[aria-label="Filters"]', screen);
  const tree = $('[aria-label="Tags"]', nav);
  tree.removeAttribute('role');
  const filters = $$('[data-filter]', nav);
  const expanded = new Set(['ledger', 'billing']);
  const initialTag = params.get('tag');
  if (initialTag) initialTag.split('/').slice(0, -1).forEach((_, i, parts) => expanded.add(parts.slice(0, i + 1).join('/')));
  let filter = initialTag || 'all';
  let selected = params.get('item') || 'posting';

  function renderPreview(item) {
    preview.hidden = !item;
    if (!item) return;
    $('[data-preview-kind]', preview).textContent = item.kind;
    $('[data-preview-version]', preview).textContent = item.id === 'posting' ? 'v43' : '';
    $('h2', preview).textContent = item.title;
    if (item.id === 'posting' && !state.documents.posting?.body) {
      outline.replaceChildren(...sample.map((node, index) => {
        const copy = node.cloneNode(true);
        if (state.documents.posting?.sections?.[index] != null) {
          copy.lastElementChild.textContent = state.documents.posting.sections[index];
        }
        return copy;
      }));
    } else {
      outline.textContent = state.documents[item.id]?.body ?? item.body ?? 'Empty document';
    }
    tags.replaceChildren(...item.tags.map((tag) => element('span', `#${tag}`, { class: 'tag-pill' })), addTag);
    const placements = state.boards.filter((board) => item.boards.includes(board.id));
    const placement = $('[data-placement]', preview);
    placement.replaceChildren(placements.length ? 'On boards: ' : 'Not on any board');
    placements.forEach((board, index) => {
      const node = boardCanvas(board.id).nodes.find((node) => (node.item || node.id) === item.id);
      if (index) placement.append(', ');
      placement.append(element('a', board.title, { href: route('Main', { board: board.id, node: node?.id ?? item.id }) }));
    });
    $('[data-place]', preview).disabled = !state.boards.some((board) => !board.archived && !item.boards.includes(board.id));
    const open = $('a[href^="FocusDoc"], a[href^="Record"]', preview);
    open.href = item.kind === 'Session record' ? route('Record') : route('FocusDoc', { item: item.id, from: location.pathname.split('/').pop() + location.search });
    open.textContent = item.kind === 'Session record' ? 'Open record' : 'Open and edit';
  }

  function render() {
    const visible = state.items.filter((item) => filter === 'all' || item.kind === filter ||
      (filter === 'unplaced' ? !item.boards.length : item.tags.some((tag) => matchesTag(tag, filter))));
    if (!visible.some((item) => item.id === selected)) selected = visible[0]?.id;
    for (const control of filters) control.setAttribute('aria-pressed', String(control.dataset.filter === filter));
    $('[data-filter="all"] span', nav).textContent = state.items.length;
    tagTree(tree, [...state.items.map((item) => item.tags), ...state.tags.map((tag) => [tag])], filter, choose, expanded);
    rows.replaceChildren();
    for (const item of visible) {
      const row = template.content.firstElementChild.cloneNode(true);
      row.dataset.item = item.id;
      row.setAttribute('aria-pressed', String(item.id === selected));
      $('[data-title]', row).textContent = item.title;
      $('[data-kind-icon]', row).setAttribute('aria-label', item.kind);
      $$('[data-kind]', row).forEach((icon) => { icon.hidden = icon.dataset.kind !== item.kind; icon.style.display = icon.hidden ? 'none' : ''; });
      $('[data-edited]', row).textContent = item.edited;
      $('[data-tags]', row).append(...item.tags.map((tag) => element('span', `#${tag}`, { class: 'tag-pill' })));
      row.addEventListener('click', () => {
        selected = item.id;
        for (const sibling of rows.children) sibling.setAttribute('aria-pressed', String(sibling === row));
        renderPreview(item);
      });
      rows.append(row);
    }
    if (!visible.length) rows.append(element('p', 'No matching items.'));
    renderPreview(visible.find((item) => item.id === selected));
  }

  function choose(value) { filter = value; render(); }
  function addTagPath(apply) {
    ask('Add tag', [{ name: 'tag', label: 'Tag path' }], ({ tag }) => {
      const [path] = tagsIn(tag);
      if (!path) return;
      apply(path);
      save();
      render();
    }, 'Add');
  }
  filters.forEach((control) => control.addEventListener('click', () => choose(control.dataset.filter)));
  $('[aria-label="New tag"]', nav).addEventListener('click', () => addTagPath((tag) => {
    if (!state.tags.includes(tag)) state.tags.push(tag);
  }));
  addTag.addEventListener('click', () => addTagPath((tag) => {
    const item = state.items.find((entry) => entry.id === selected);
    if (!item.tags.includes(tag)) item.tags.push(tag);
  }));
  $('[data-create-note]', screen).addEventListener('click', () => {
    ask('New note', [{ name: 'title', label: 'Title' }], ({ title }) => {
      if (!title.trim()) return;
      const id = makeId();
      state.items.unshift({ id, title: title.trim(), kind: 'Note', tags: [], boards: [], edited: 'Just now' });
      save();
      location.href = route('FocusDoc', { item: id, from: route('Knowledge', { item: id }) });
    }, 'Create');
  });
  $('[data-place]', preview).addEventListener('click', () => {
    const item = state.items.find((entry) => entry.id === selected);
    const available = state.boards.filter((board) => !board.archived && !item.boards.includes(board.id));
    ask('Place on a board', [{ name: 'board', label: 'Whiteboard', value: available[0]?.id, options: available.map((board) => [board.id, board.title]) }], ({ board }) => {
      const canvas = boardCanvas(board);
      item.boards.push(board);
      addPlacement(canvas, item);
      save();
      renderPreview(item);
    }, 'Place');
  });
  render();
}
