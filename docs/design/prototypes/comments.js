import { $, $$, button, element } from './dom.js';
import { makeId, save, state } from './state.js';

const queryVersions = [
  { time: '09:40', rows: [['enterprise', 'Enterprise', 'Oct 2026', '8.4%'], ['mid-market', 'Mid-market', 'Oct 2026', '3.1%'], ['small', 'Small business', 'Oct 2026', '4.6%']] },
  { time: '09:45', rows: [['enterprise', 'Enterprise', 'Oct 2026', '5.6%'], ['mid-market', 'Mid-market', 'Oct 2026', '3.2%'], ['small', 'Small business', 'Oct 2026', '4.7%']] },
  { time: '09:50', rows: [['mid-market', 'Mid-market', 'Oct 2026', '3.2%'], ['small', 'Small business', 'Oct 2026', '4.7%']] },
];

const boardAnchors = {
  card: { label: 'Churn query notes · card', location: 'Churn research board', excerpt: 'Document placement on Churn research.' },
  block: { label: 'Aggregation · document block', location: 'Churn query notes', excerpt: 'Group churn by customer segment and billing period. Use closed periods for comparisons.' },
  edge: { label: 'feeds · connection', location: 'Churn research board', excerpt: 'Churn query notes → Monthly churn.' },
};

const roles = { reviewer: 'Data Reviewer', researcher: 'Research Scout' };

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

function deliver(recipient, demo, message) {
  if (!recipient) return null;
  const [kind, id] = recipient.split(':');
  let session = demo.sessions.find((entry) => entry.id === id);
  let action = 'Delivered to';
  if (kind === 'role') {
    session = { id: makeId(), name: roles[id], running: true, inbox: [] };
    demo.sessions.push(session);
    action = 'Started';
  } else if (!session.running) {
    session.running = true;
    action = 'Resumed';
  }
  session.inbox.push({ body: message.body, context: message.context, threadId: message.threadId });
  return { sessionId: session.id, status: `${action} ${session.name}` };
}

export function mount(artboard) {
  const demo = state.commentDemo;
  const tool = $('[data-comment-tool]', artboard);
  const hint = $('[data-tool-hint]', artboard);
  const panel = $('[data-panel]', artboard);
  const status = $('[data-status]', artboard);
  const rows = $('[data-query-rows]', artboard);
  const queryTime = $('[data-query-time]', artboard);
  const result = () => queryVersions[demo.version];

  // Only the posted threads, sessions and query fixture live across reloads.
  let view = { mode: 'idle' };
  let returnAnchor;

  function contextDetails(context, label, open = false) {
    const details = element('details', null, { class: 'comment-context' });
    details.open = open;
    details.append(element('summary', label), element('p', context.excerpt), element('small', context.location));
    return details;
  }

  function renderBoard() {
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
    hint.textContent = view.mode === 'selecting' ? 'Select a card, block, connection, or query row.' : 'Choose Comment to place a thread.';
  }

  function openThread(thread) {
    view = { mode: 'thread', thread };
    render();
    $('[data-thread-heading]', panel).focus();
  }

  function openSession(sessionId, thread) {
    const session = demo.sessions.find((entry) => entry.id === sessionId);
    view = { mode: 'session', session, thread };
    render();
    $('[data-session-heading]', panel).focus();
  }

  function composer(context, thread) {
    const form = $('#comment-composer').content.firstElementChild.cloneNode(true);
    const body = form.elements.namedItem('body');
    const recipient = form.elements.namedItem('recipient');
    recipient.add(new Option('@ Mention an agent', ''));
    for (const session of demo.sessions) {
      recipient.add(new Option(`${session.name} · ${session.running ? 'running' : 'stopped'} session`, `session:${session.id}`));
    }
    for (const [id, name] of Object.entries(roles)) {
      recipient.add(new Option(`${name} · start from role`, `role:${id}`));
    }
    body.addEventListener('input', () => {
      body.setCustomValidity('');
      if (/(^|\s)@$/.test(body.value)) recipient.focus();
    });
    recipient.addEventListener('change', () => {
      if (recipient.value) body.value = body.value.replace(/(^|\s)@$/, '$1');
      body.focus();
    });
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const text = body.value.trim();
      if (!text) {
        body.setCustomValidity('Write a comment before posting.');
        body.reportValidity();
        return;
      }
      const destination = thread ?? { id: makeId(), anchor: view.anchor, label: context.label, comments: [] };
      const message = { id: makeId(), threadId: destination.id, body: text, context };
      if (!thread) demo.threads.unshift(destination);
      destination.comments.push(message);
      save();
      message.delivery = deliver(recipient.value, demo, message);
      save();
      openThread(destination);
      status.textContent = message.delivery?.status ?? 'Comment saved';
    });
    return form;
  }

  function renderPanel() {
    panel.replaceChildren();
    status.textContent = 'Churn research';
    if (view.mode === 'session') {
      const { session, thread } = view;
      status.textContent = session.running ? 'Running · simulated' : 'Stopped · simulated';
      panel.append(
        button('Back to thread', () => openThread(thread)),
        element('h3', session.name, { tabindex: '-1', 'data-session-heading': '' }),
        button(session.running ? 'Stop session' : 'Resume session', () => {
          session.running = !session.running;
          save();
          openSession(session.id, thread);
        }),
      );
      for (const item of session.inbox) {
        const message = element('article', null, { class: 'comment-message' });
        message.append(element('strong', 'Comment from you'), element('p', item.body));
        if (item.context) message.append(contextDetails(item.context, 'Context received'));
        panel.append(message);
      }
      return;
    }

    if (view.mode === 'composing') {
      status.textContent = view.context.label;
      panel.append(contextDetails(view.context, 'Context to attach', true), composer(view.context));
      return;
    }

    if (view.mode === 'thread') {
      const { thread } = view;
      const live = capturedContext(thread.anchor, result());
      panel.append(
        element('h3', thread.label, { tabindex: '-1', 'data-thread-heading': '' }),
        element('small', live ? `Current target · ${live.excerpt}` : 'Target missing from the current query result', live ? {} : { class: 'comment-missing' }),
      );
      const messages = element('div', null, { class: 'comment-messages' });
      for (const entry of thread.comments) {
        const message = element('article', null, { class: 'comment-message' });
        message.append(element('strong', 'You'), element('p', entry.body));
        if (entry.context) message.append(contextDetails(entry.context, 'Context when posted', !live));
        if (entry.delivery) {
          const delivery = element('div', null, { class: 'comment-delivery' });
          delivery.append(element('small', entry.delivery.status), button('Open session', () => openSession(entry.delivery.sessionId, thread)));
          message.append(delivery);
        }
        messages.append(message);
      }
      panel.append(messages, composer(live, thread), button('All threads', () => {
        view = { mode: 'idle' };
        render();
        tool.focus();
      }));
      return;
    }

    if (view.mode === 'selecting') {
      status.textContent = 'Selecting a target';
      panel.append(element('p', 'Select a card, document block, connection, or query row on the board.'));
    } else if (demo.threads.length === 0) {
      panel.append(element('p', 'No threads on this board yet.'));
    }

    if (demo.threads.length) {
      const threads = element('div', null, { class: 'comment-thread-list', 'aria-label': 'Threads' });
      for (const thread of demo.threads) {
      const summary = thread.comments[0].body.slice(0, 72);
      threads.append(button(`${thread.label} · ${summary}`, () => openThread(thread)));
      }
      panel.append(threads);
    }
  }

  function render() {
    renderBoard();
    renderPanel();
  }

  function toggleTool() {
    returnAnchor = undefined;
    view = { mode: view.mode === 'selecting' ? 'idle' : 'selecting' };
    render();
    if (view.mode === 'selecting') $('[data-anchor]', artboard).focus();
  }

  tool.addEventListener('click', toggleTool);
  $('[data-refresh]', artboard).addEventListener('click', () => {
    const draft = $('[name="body"]', panel)?.value;
    const recipient = $('[name="recipient"]', panel)?.value;
    demo.version = (demo.version + 1) % queryVersions.length;
    save();
    if (view.mode === 'composing') {
      renderBoard();
    } else {
      render();
      if (view.mode === 'thread') {
        $('[name="body"]', panel).value = draft;
        $('[name="recipient"]', panel).value = recipient;
      }
    }
    status.textContent = `Query refreshed · ${result().time}`;
  });
  artboard.addEventListener('click', (event) => {
    const target = event.target.closest('[data-anchor]');
    if (!target) return;
    const anchor = target.dataset.anchor;
    if (view.mode !== 'selecting') {
      const thread = demo.threads.find((entry) => entry.anchor === anchor);
      if (thread) openThread(thread);
      return;
    }
    const context = capturedContext(anchor, result());
    if (!context) return;
    returnAnchor = anchor;
    view = { mode: 'composing', anchor, context };
    render();
    $('[name="body"]', panel).focus();
  });
  document.addEventListener('keydown', (event) => {
    if (event.defaultPrevented || $('dialog[open]') || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === 'Escape' && view.mode !== 'idle') {
      event.preventDefault();
      if (view.mode === 'session') {
        openThread(view.thread);
      } else {
        view = { mode: 'idle' };
        render();
        const target = $$('[data-anchor]', artboard).find((entry) => entry.dataset.anchor === returnAnchor);
        (target ?? tool).focus();
      }
    }
    if (event.key.toLowerCase() === 'm' && !event.repeat && !event.target.closest('input, textarea, select, [contenteditable]')) {
      event.preventDefault();
      toggleTool();
    }
  });

  render();
}
