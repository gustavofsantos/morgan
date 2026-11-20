import { $, button, element } from './dom.js';
import { makeId, save, state } from './state.js';

export const seedThreads = () => [
  {
    id: 'seed-reversals', anchor: { kind: 'block', document: 'posting', block: 2 }, label: '3. Reversals · block',
    comments: [{ id: 'seed-reversals-1', body: 'Needs finance sign-off before we ship this.', context: { label: '3. Reversals · block', location: 'Posting rules', excerpt: 'A reversal posts a new opposite entry linked by reverses_entry_id. The original stays immutable.' } }],
  },
  {
    id: 'seed-rule-version', anchor: { kind: 'text', document: 'posting', block: 3, quote: 'posting rule version' }, label: '“posting rule version” · text',
    comments: [{ id: 'seed-rule-version-1', body: 'Does a rule version bump re-key events that already posted?', context: { label: '“posting rule version” · text', location: '4. Idempotency keys · Posting rules', excerpt: '“posting rule version”' } }],
  },
];

// The range of the first occurrence of `quote` in the text nodes under `root`.
export function quoteRange(root, quote) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, (node) => (node.parentElement.closest('.comment-marker') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT));
  const nodes = [];
  let text = '';
  while (walker.nextNode()) {
    nodes.push([walker.currentNode, text.length]);
    text += walker.currentNode.data;
  }
  const start = text.indexOf(quote);
  if (start < 0) return null;
  const end = start + quote.length;
  const at = (offset) => {
    const [node, from] = nodes.findLast(([, from]) => from <= offset);
    return [node, offset - from];
  };
  const range = document.createRange();
  range.setStart(...at(start));
  range.setEnd(...at(end));
  return range;
}

export const sameAnchor = (a, b) => a && b && a.kind === b.kind && a.block === b.block && a.quote === b.quote && a.document === b.document;

// Document threads live on the document, so every board and focus share them.
export function docThreads(id) {
  const doc = state.documents[id] ??= {};
  doc.threads ??= id === 'posting' ? seedThreads() : [];
  for (const thread of doc.threads) thread.anchor.document ??= id;
  return doc.threads;
}

const roles = { reviewer: 'Data Reviewer', researcher: 'Research Scout' };

function deliver(recipient, message) {
  if (!recipient) return null;
  const demo = state.commentDemo;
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

function contextDetails(context, label, open = false) {
  const details = element('details', null, { class: 'comment-context' });
  details.open = open;
  details.append(element('summary', label), element('p', context.excerpt), element('small', context.location));
  return details;
}

// The Comments panel of the Comment tool: idle list, selecting, composing, thread and session.
// The surface owns its targets: `resolve(anchor)` returns the live context, or null once the
// target is gone, and `onChange(view)` repaints the targets after every transition.
export function threadPanel({ panel, status, title, threads, add = (thread) => threads().unshift(thread), resolve, selecting, onChange, onClose }) {
  let view = { mode: 'idle' };

  function show(next) {
    view = next;
    render();
    onChange(view);
  }

  function open(thread) {
    show({ mode: 'thread', thread });
    $('[data-thread-heading]', panel).focus();
  }

  function compose(anchor, context) {
    show({ mode: 'composing', anchor, context });
    $('[name="body"]', panel).focus();
  }

  function openSession(sessionId, thread) {
    const session = state.commentDemo.sessions.find((entry) => entry.id === sessionId);
    show({ mode: 'session', session, thread });
    $('[data-session-heading]', panel).focus();
  }

  function composer(context, thread) {
    const form = element('form', null, { class: 'comment-composer' });
    const body = element('textarea', null, { id: 'comment-body', name: 'body', required: '', placeholder: 'Write a comment…' });
    const recipient = element('select', null, { name: 'recipient', 'aria-label': 'Mention an agent' });
    const actions = element('div', null, { class: 'comment-actions' });
    actions.append(recipient, element('button', 'Post comment', { type: 'submit', class: 'primary' }));
    form.append(element('label', thread ? 'Reply' : 'Comment', { for: body.id }), body, actions);
    recipient.add(new Option('@ Mention an agent', ''));
    for (const session of state.commentDemo.sessions) {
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
      if (!thread) add(destination);
      destination.comments.push(message);
      message.delivery = deliver(recipient.value, message);
      save();
      open(destination);
      status.textContent = message.delivery?.status ?? 'Comment saved';
    });
    return form;
  }

  function render() {
    panel.replaceChildren();
    status.textContent = title;
    if (view.mode === 'session') {
      const { session, thread } = view;
      status.textContent = session.running ? 'Running · simulated' : 'Stopped · simulated';
      panel.append(
        button('Back to thread', () => open(thread)),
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
      const live = resolve(thread.anchor);
      panel.append(
        element('h3', thread.label, { tabindex: '-1', 'data-thread-heading': '' }),
        element('small', live ? `Current target · ${live.excerpt}` : 'Target missing · showing the context when posted', live ? {} : { class: 'comment-missing' }),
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
      panel.append(messages, composer(live ?? thread.comments[0].context, thread), button('All threads', () => show({ mode: 'idle' })));
      return;
    }

    if (view.mode === 'selecting') {
      status.textContent = 'Selecting a target';
      panel.append(...selecting());
    } else if (threads().length === 0) {
      panel.append(element('p', 'No threads yet.'));
    }

    if (threads().length) {
      const list = element('div', null, { class: 'comment-thread-list', 'aria-label': 'Threads' });
      for (const thread of threads()) {
        const live = resolve(thread.anchor);
        list.append(button(`${thread.label}${live ? '' : ' · missing'} · ${thread.comments[0].body.slice(0, 72)}`, () => open(thread)));
      }
      panel.append(list);
    }
    if (onClose) panel.append(button('Close comments', onClose));
  }

  return { get view() { return view; }, show, open, compose, render };
}
