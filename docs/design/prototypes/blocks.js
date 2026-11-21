import { $, $$, element } from './dom.js';

// Block editing for the document prototype: Enter splits a block, Backspace folds it back, markdown
// triggers convert it, and `/` opens the block menu (basic blocks plus Morgan's own custom blocks).
// Every block is one `[data-comment-block]` holding one editable element, so the Comment tool anchors
// to new blocks the same way. The menu is built here; the Comment tool hears `blockschange`.

export const KINDS = {
  text: { label: 'Text', group: 'Basic', glyph: 'T', hint: '' },
  heading: { label: 'Heading', group: 'Basic', glyph: 'H', hint: '#' },
  bullet: { label: 'Bulleted list', group: 'Basic', glyph: '•', hint: '-' },
  check: { label: 'Checklist', group: 'Basic', glyph: '☐', hint: '[]' },
  quote: { label: 'Quote', group: 'Basic', glyph: '“', hint: '>' },
  code: { label: 'Code', group: 'Basic', glyph: '</>', hint: '```' },
  callout: { label: 'Callout', group: 'Custom', glyph: '!', hint: '' },
  question: { label: 'Open question', group: 'Custom', glyph: '?', hint: '' },
  decision: { label: 'Decision', group: 'Custom', glyph: '✓', hint: '' },
  agent: { label: 'Agent note', group: 'Custom', glyph: '@', hint: '@agent' },
};
const LABELS = { text: 'Paragraph', heading: 'Heading', bullet: 'List item', check: 'Checklist item', quote: 'Quote', code: 'Code', callout: 'Callout', question: 'Open question', decision: 'Decision', agent: 'Agent note' };
const TRIGGERS = { '# ': 'heading', '- ': 'bullet', '[] ': 'check', '> ': 'quote', '```': 'code' };
const PLACEHOLDERS = { text: 'Type / for blocks', heading: 'Heading', bullet: 'List item', check: 'To do', quote: 'Quote', code: 'Code', callout: 'Callout', question: 'What is still open?', decision: 'What was decided?', agent: 'What did the agent do?' };

const textOf = (block) => $('[contenteditable]', block);
const blocksOf = (body) => $$('[data-comment-block]', body);

function editable(tag, kind, text) {
  const node = element(tag, null, { contenteditable: 'plaintext-only', role: 'textbox', 'aria-multiline': 'true', 'aria-label': LABELS[kind], 'data-placeholder': PLACEHOLDERS[kind] });
  node.textContent = text;
  return node;
}

export function buildBlock(kind, { text = '', checked = false } = {}) {
  const block = element('div', null, { 'data-comment-block': '', 'data-kind': kind, class: 'doc-block' });
  const body = () => editable(kind === 'heading' ? 'h2' : kind === 'quote' ? 'blockquote' : kind === 'code' ? 'pre' : 'p', kind, text);
  if (kind === 'bullet') block.append(element('span', null, { class: 'doc-mark-bullet', 'aria-hidden': 'true' }), body());
  else if (kind === 'check') {
    const box = element('button', null, { type: 'button', class: 'doc-check', role: 'checkbox', 'aria-checked': String(checked), 'aria-label': 'Done' });
    box.addEventListener('click', () => {
      const next = box.getAttribute('aria-checked') !== 'true';
      box.setAttribute('aria-checked', String(next));
      block.toggleAttribute('data-checked', next);
    });
    block.toggleAttribute('data-checked', checked);
    block.append(box, body());
  } else if (kind === 'callout' || kind === 'question') {
    block.append(element('span', KINDS[kind].glyph, { class: 'doc-glyph', 'aria-hidden': 'true', 'data-meta': '' }), body());
  } else if (kind === 'decision') {
    const head = element('div', null, { class: 'doc-card-head' });
    head.append(element('strong', 'Decision', { 'data-meta': '' }));
    block.append(head, body());
  } else if (kind === 'agent') {
    const head = element('div', null, { class: 'doc-card-head' });
    head.append(element('span', null, { class: 'doc-orb', 'aria-hidden': 'true' }), element('strong', 'Ledger retry', { 'data-meta': '' }), element('small', 'agent', { 'data-meta': '' }));
    block.append(head, body());
  } else block.append(body());
  return block;
}

// The posting-rules example: what a doc looks like after real editing.
export function seedBlocks(body) {
  const anchor = $('.doc-connections', body);
  const seeds = [
    buildBlock('heading', { text: '5. Checks before posting' }),
    buildBlock('check', { text: 'Debit and credit lines sum to zero', checked: true }),
    buildBlock('check', { text: 'The source event id has not posted before', checked: true }),
    buildBlock('check', { text: 'A reversal links reverses_entry_id' }),
    buildBlock('code', { text: 'INSERT INTO ledger_entries (event_id, account, amount)\nVALUES ($1, $2, $3)\nON CONFLICT (event_id) DO NOTHING;' }),
    buildBlock('decision', { text: 'Key = source + event id + rule version.' }),
    buildBlock('agent', { text: 'Replaying evt-42 left the ledger unchanged. I added replay_posts_once.' }),
    buildBlock('text'),
  ];
  anchor.before(...seeds);
}

function caretOffset(node) {
  const selection = getSelection();
  if (!selection.rangeCount) return 0;
  const range = document.createRange();
  range.selectNodeContents(node);
  range.setEnd(selection.anchorNode, selection.anchorOffset);
  return range.toString().length;
}

function focusAt(node, atStart = false) {
  node.focus();
  const range = document.createRange();
  range.selectNodeContents(node);
  range.collapse(atStart);
  getSelection().removeAllRanges();
  getSelection().addRange(range);
}

export function mountBlocks(panel, body) {
  const menu = element('div', null, { class: 'slash-menu', role: 'listbox', id: 'slash-menu', 'aria-label': 'Insert a block', hidden: '' });
  panel.append(menu);
  const live = element('span', null, { class: 'doc-sr-only', role: 'status' });
  panel.append(live);
  let source = null;
  let active = 0;
  let items = [];

  // Run a structural edit; the Comment tool re-reads the block list and re-anchors its threads.
  function change(edit) {
    const before = blocksOf(body);
    const replaced = new Map();
    edit(replaced);
    body.dispatchEvent(new CustomEvent('blockschange', { detail: { before, replaced } }));
  }
  const insertAfter = (block, kind, options) => {
    const next = buildBlock(kind, options);
    change(() => block.after(next));
    focusAt(textOf(next), true);
  };
  const convert = (block, kind, options) => {
    const next = buildBlock(kind, options);
    change((replaced) => { replaced.set(block, next); block.replaceWith(next); });
    focusAt(textOf(next), true);
    live.textContent = `${KINDS[kind].label} block`;
  };

  function closeMenu() {
    menu.hidden = true;
    if (source) textOf(source)?.removeAttribute('aria-activedescendant');
    source = null;
  }

  function renderMenu(query) {
    const needle = query.toLowerCase();
    items = Object.entries(KINDS).filter(([key, kind]) => !needle || kind.label.toLowerCase().includes(needle) || key.includes(needle));
    active = Math.min(active, Math.max(items.length - 1, 0));
    menu.replaceChildren();
    if (!items.length) menu.append(element('div', 'No block matches', { class: 'slash-empty' }));
    let group = '';
    items.forEach(([key, kind], index) => {
      if (kind.group !== group) {
        group = kind.group;
        menu.append(element('div', group, { class: 'slash-group', role: 'presentation' }));
      }
      const row = element('div', null, { class: 'slash-row', role: 'option', id: `slash-${key}`, 'aria-selected': String(index === active) });
      row.append(element('span', kind.glyph, { class: 'slash-glyph', 'aria-hidden': 'true' }), element('span', kind.label), element('kbd', kind.hint));
      row.addEventListener('pointerdown', (event) => { event.preventDefault(); pick(key); });
      menu.append(row);
    });
    menu.append(element('div', '↑↓ move · Enter insert · Esc close', { class: 'slash-foot' }));
    const row = items[active] && $(`#slash-${items[active][0]}`, menu);
    if (row && source) textOf(source).setAttribute('aria-activedescendant', row.id);
    row?.scrollIntoView({ block: 'nearest' });
  }

  function openMenu(block, query) {
    source = block;
    menu.hidden = false;
    renderMenu(query);
    const line = textOf(block).getBoundingClientRect();
    const frame = panel.getBoundingClientRect();
    const scale = frame.width / panel.offsetWidth;
    const below = (line.bottom - frame.top) / scale + 6;
    const room = panel.offsetHeight - below;
    menu.style.left = `${Math.max(8, Math.min((line.left - frame.left) / scale, panel.offsetWidth - menu.offsetWidth - 8))}px`;
    menu.style.top = room > menu.offsetHeight + 8 ? `${below}px` : `${(line.top - frame.top) / scale - menu.offsetHeight - 6}px`;
  }

  function pick(kind) {
    const block = source;
    closeMenu();
    textOf(block).textContent = '';
    if (block.dataset.kind === 'text') convert(block, kind);
    else insertAfter(block, kind);
  }

  body.addEventListener('input', (event) => {
    const node = event.target.closest?.('[contenteditable]');
    const block = node?.closest('[data-comment-block]');
    if (!block) return;
    const kind = block.dataset.kind;
    const text = node.textContent;
    if (kind === 'text' && TRIGGERS[text]) return convert(block, TRIGGERS[text]);
    const slash = /^\/(\w*)$/.exec(text);
    if (slash && (!kind || kind === 'text')) {
      active = 0;
      openMenu(block, slash[1]);
    } else if (source) closeMenu();
  });

  body.addEventListener('keydown', (event) => {
    const node = event.target.closest?.('[contenteditable]');
    const block = node?.closest('[data-comment-block]');
    if (!block || event.isComposing) return;
    if (!menu.hidden) {
      const move = { ArrowDown: 1, ArrowUp: -1 }[event.key];
      if (move) {
        event.preventDefault();
        active = (active + move + items.length) % items.length;
        renderMenu(/^\/(\w*)$/.exec(node.textContent)?.[1] ?? '');
      } else if ((event.key === 'Enter' || event.key === 'Tab') && items.length) {
        event.preventDefault();
        pick(items[active][0]);
      } else if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        closeMenu();
      }
      return;
    }
    const kind = block.dataset.kind;
    if (!kind) return;
    const empty = node.textContent === '';
    if (event.key === 'Enter' && !event.shiftKey && !event.altKey) {
      if (kind === 'code' && !(event.metaKey || event.ctrlKey)) return;
      event.preventDefault();
      if (empty && (kind === 'bullet' || kind === 'check')) return convert(block, 'text');
      const continues = kind === 'bullet' || kind === 'check' ? kind : 'text';
      const at = kind === 'code' ? node.textContent.length : caretOffset(node);
      const rest = node.textContent.slice(at);
      if (rest) node.textContent = node.textContent.slice(0, at);
      insertAfter(block, continues, { text: rest });
    } else if (event.key === 'Backspace' && !event.metaKey && !event.ctrlKey) {
      const selection = getSelection();
      if (!selection.isCollapsed || caretOffset(node) !== 0) return;
      if (kind !== 'text') {
        event.preventDefault();
        convert(block, 'text', { text: node.textContent });
      } else if (empty && block.previousElementSibling?.matches('[data-comment-block]')) {
        event.preventDefault();
        const previous = block.previousElementSibling;
        change((replaced) => { replaced.set(block, null); block.remove(); });
        focusAt(textOf(previous));
      }
    }
  });

  body.addEventListener('focusout', () => setTimeout(() => { if (source && !body.contains(document.activeElement)) closeMenu(); }));
}
