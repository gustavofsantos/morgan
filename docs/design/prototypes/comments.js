import { $, $$, element } from './dom.js';
import { save, state } from './state.js';
import { threadPanel } from './threads.js';

const queryVersions = [
  { time: '09:40', rows: [['enterprise', 'Enterprise', 'Oct 2026', '8.4%'], ['mid-market', 'Mid-market', 'Oct 2026', '3.1%'], ['small', 'Small business', 'Oct 2026', '4.6%']] },
  { time: '09:45', rows: [['enterprise', 'Enterprise', 'Oct 2026', '5.6%'], ['mid-market', 'Mid-market', 'Oct 2026', '3.2%'], ['small', 'Small business', 'Oct 2026', '4.7%']] },
  { time: '09:50', rows: [['mid-market', 'Mid-market', 'Oct 2026', '3.2%'], ['small', 'Small business', 'Oct 2026', '4.7%']] },
];

const boardAnchors = {
  doc: { label: 'Churn query notes · whole document', location: 'Churn query notes', excerpt: 'The whole document, wherever it is placed.' },
  block: { label: 'Aggregation · document block', location: 'Churn query notes', excerpt: 'Group churn by customer segment and billing period. Use closed periods for comparisons.' },
  edge: { label: 'feeds · connection', location: 'Churn research board', excerpt: 'Churn query notes → Monthly churn.' },
};

function capturedContext(anchor, result) {
  if (boardAnchors[anchor]) return boardAnchors[anchor];
  const row = result.rows.find(([id]) => anchor === `row:${id}`);
  if (!row) return null;
  const [, segment, period, churn] = row;
  return {
    label: `${segment} · query row`,
    location: 'Monthly churn · Churn research board',
    excerpt: `${segment} · ${period} · ${churn} churn · result at ${result.time}`,
  };
}

export function mount(artboard) {
  const demo = state.commentDemo;
  const tool = $('[data-comment-tool]', artboard);
  const hint = $('[data-tool-hint]', artboard);
  const rows = $('[data-query-rows]', artboard);
  const queryTime = $('[data-query-time]', artboard);
  const result = () => queryVersions[demo.version];
  let returnAnchor;

  // Only the posted threads, sessions and query fixture live across reloads.
  const threads = threadPanel({
    panel: $('[data-panel]', artboard),
    status: $('[data-status]', artboard),
    title: 'Churn research',
    threads: () => demo.threads,
    resolve: (anchor) => capturedContext(anchor, result()),
    selecting: () => [element('p', 'Select a document, block, connection, or query row on the board.')],
    onChange: renderBoard,
  });

  function renderBoard() {
    const { view } = threads;
    const activeAnchor = view.thread?.anchor ?? view.anchor;
    const current = result();
    rows.replaceChildren(...current.rows.map(([id, segment, period, churn]) => {
      const anchor = `row:${id}`;
      const count = demo.threads.filter((thread) => thread.anchor === anchor).length;
      const row = element('button', null, { type: 'button', class: 'anchor-target query-row', 'data-anchor': anchor });
      row.append(element('strong', segment), element('span', period), element('span', churn), element('small', String(count)));
      return row;
    }));
    queryTime.textContent = `Results at ${current.time}`;
    for (const target of $$('[data-anchor]', artboard)) {
      target.setAttribute('aria-current', String(target.dataset.anchor === activeAnchor));
    }
    artboard.toggleAttribute('data-selecting', view.mode === 'selecting');
    tool.setAttribute('aria-pressed', String(view.mode === 'selecting'));
    hint.textContent = view.mode === 'selecting' ? 'Select a document, block, connection, or query row.' : 'Choose Comment to place a thread.';
  }

  function toggleTool() {
    returnAnchor = undefined;
    threads.show({ mode: threads.view.mode === 'selecting' ? 'idle' : 'selecting' });
    if (threads.view.mode === 'selecting') $('[data-anchor]', artboard).focus();
  }

  tool.addEventListener('click', toggleTool);
  $('[data-refresh]', artboard).addEventListener('click', () => {
    const panel = $('[data-panel]', artboard);
    const draft = $('[name="body"]', panel)?.value;
    const recipient = $('[name="recipient"]', panel)?.value;
    demo.version = (demo.version + 1) % queryVersions.length;
    save();
    if (threads.view.mode === 'composing') {
      renderBoard();
    } else {
      threads.render();
      renderBoard();
      if (threads.view.mode === 'thread') {
        $('[name="body"]', panel).value = draft;
        $('[name="recipient"]', panel).value = recipient;
      }
    }
    $('[data-status]', artboard).textContent = `Query refreshed · ${result().time}`;
  });
  artboard.addEventListener('click', (event) => {
    const target = event.target.closest('[data-anchor]');
    if (!target) return;
    const anchor = target.dataset.anchor;
    if (threads.view.mode !== 'selecting') {
      const thread = demo.threads.find((entry) => entry.anchor === anchor);
      if (thread) threads.open(thread);
      return;
    }
    const context = capturedContext(anchor, result());
    if (!context) return;
    returnAnchor = anchor;
    threads.compose(anchor, context);
  });
  document.addEventListener('keydown', (event) => {
    if (event.defaultPrevented || $('dialog[open]') || event.ctrlKey || event.metaKey || event.altKey) return;
    const { view } = threads;
    if (event.key === 'Escape' && view.mode !== 'idle') {
      event.preventDefault();
      if (view.mode === 'session') {
        threads.open(view.thread);
      } else {
        threads.show({ mode: 'idle' });
        const target = $$('[data-anchor]', artboard).find((entry) => entry.dataset.anchor === returnAnchor);
        (target ?? tool).focus();
      }
    }
    if (event.key.toLowerCase() === 'm' && !event.repeat && !event.target.closest('input, textarea, select, [contenteditable]')) {
      event.preventDefault();
      toggleTool();
    }
  });

  threads.show({ mode: 'idle' });
}
