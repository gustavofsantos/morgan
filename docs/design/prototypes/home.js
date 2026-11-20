import { $, $$, ask, button, element } from './dom.js';
import { boardCanvas, makeId, params, route, save, state } from './state.js';
import { matchesTag, tagTree, tagsIn } from './tags.js';

export function mount(screen) {
  const cards = $('[data-cards]', screen);
  const newCard = $('[data-create-board]', cards);
  const sourceCards = [...cards.children].filter((child) => child !== newCard);
  const thumbnails = new Map();
  ['finance', 'ledger', 'inc-482', 'churn', 'sprint', 'datalake'].forEach((id, index) => {
    const thumbnail = sourceCards[index].firstElementChild;
    for (const child of thumbnail.children) {
      if (child.tagName === 'BUTTON' || child.textContent === 'Pinned') child.hidden = true;
    }
    thumbnails.set(id, thumbnail);
  });
  const nav = $('[aria-label="Organize"]', screen);
  const navLinks = $$('a', nav);
  const tree = $('[aria-label="Tags"]', nav);
  tree.removeAttribute('role');
  const expanded = new Set(['ledger']);
  const modes = ['All whiteboards', 'Pinned', 'Archived'];
  const sorts = $$('[aria-label="Sort"] button', screen);
  let filter = 'All whiteboards';
  let sort = 'Recent';

  function create(title = '') {
    ask('New whiteboard', [{ name: 'title', label: 'Name', value: title }], ({ title }) => {
      if (!title.trim()) return;
      const id = makeId();
      state.boards.unshift({ id, title: title.trim() });
      save();
      location.href = route('Main', { board: id });
    }, 'Create');
  }

  function menu(info) {
    const details = element('details', null, { class: 'card-menu' });
    const trigger = element('summary', '⋯', { 'aria-label': `Options for ${info.title}` });
    const items = element('div', null, { class: 'card-actions' });
    function commit() {
      save();
      render();
    }
    const commands = {
      Rename: () => ask('Rename whiteboard', [{ name: 'title', label: 'Name', value: info.title }], ({ title }) => {
        if (!title.trim()) return;
        info.title = title.trim();
        commit();
      }),
      'Edit tags': () => ask('Edit whiteboard tag', [{ name: 'tag', label: 'Tag path', value: info.tag, required: false }], ({ tag }) => {
        info.tag = tagsIn(tag)[0] ?? '';
        commit();
      }),
      [info.pinned ? 'Unpin' : 'Pin']: () => { info.pinned = !info.pinned; commit(); },
      Duplicate: () => {
        const copy = { ...info, id: makeId(), title: `${info.title} copy`, pinned: false };
        state.boards.unshift(copy);
        state.canvases[copy.id] = structuredClone(boardCanvas(info.id));
        for (const item of state.items.filter((entry) => entry.boards.includes(info.id))) item.boards.push(copy.id);
        commit();
      },
      [info.archived ? 'Restore' : 'Archive']: () => { info.archived = !info.archived; commit(); },
    };
    for (const [label, action] of Object.entries(commands)) {
      items.append(button(label, () => { details.open = false; action(); }));
    }
    details.append(trigger, items);
    return details;
  }

  function render() {
    const active = state.boards.filter((info) => !info.archived);
    const lists = {
      'All whiteboards': active,
      Pinned: active.filter((info) => info.pinned),
      Archived: state.boards.filter((info) => info.archived),
    };
    for (const [index, link] of navLinks.entries()) {
      const mode = modes[index];
      link.lastElementChild.textContent = lists[mode].length;
      if (filter === mode) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
      link.style.background = filter === mode ? 'var(--nav-active)' : 'transparent';
    }
    tagTree(tree, active.map((info) => info.tag ? [info.tag] : []), filter, choose, expanded);
    $('h1', screen).textContent = modes.includes(filter) ? filter : `#${filter}`;
    for (const control of sorts) {
      const pressed = control.textContent.trim() === sort;
      control.setAttribute('aria-pressed', String(pressed));
      control.style.color = pressed ? 'var(--fg)' : 'var(--fg-body)';
      control.style.background = 'transparent';
    }
    const visible = [...(lists[filter] ?? active.filter((info) => matchesTag(info.tag, filter)))];
    if (sort === 'Name') visible.sort((a, b) => a.title.localeCompare(b.title));
    cards.replaceChildren();
    if (!visible.length) cards.append(element('p', 'No whiteboards in this view.'));
    for (const info of visible) {
      const card = element('article', null, { class: 'home-card' });
      const link = element('a', null, { href: route('Main', { board: info.id }) });
      const thumb = thumbnails.get(info.id)?.cloneNode(true) ?? element('div', null, { class: 'board-thumb' });
      if (info.pinned) thumb.append(element('span', 'Pinned', { class: 'pin-label' }));
      const caption = element('div', null, { class: 'card-caption' });
      caption.append(element('strong', info.title), element('span', [info.tag && `#${info.tag}`, `${boardCanvas(info.id).nodes.length} nodes`].filter(Boolean).join(' · ')));
      link.append(thumb, caption);
      card.append(link, menu(info));
      cards.append(card);
    }
    cards.append(newCard);
  }

  function choose(value) { filter = value; render(); }
  navLinks.forEach((link, index) => link.addEventListener('click', (event) => {
    event.preventDefault();
    choose(modes[index]);
  }));
  sorts.forEach((control) => control.addEventListener('click', () => { sort = control.textContent.trim(); render(); }));
  $$('[data-create-board]', screen).forEach((control) => control.addEventListener('click', () => create()));
  screen.addEventListener('click', (event) => {
    for (const details of $$('details[open]', cards)) {
      if (!details.contains(event.target)) details.open = false;
    }
  });
  screen.addEventListener('keydown', (event) => {
    const details = event.target.closest('details[open]');
    if (event.key === 'Escape' && details) {
      details.open = false;
      details.firstElementChild.focus();
    }
  });
  render();
  if (params.has('newBoard')) {
    create(params.get('newBoard'));
    history.replaceState(null, '', route('Home'));
  }
}
