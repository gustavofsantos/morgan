import { $, $$, ask, element, show } from './dom.js';
import { save, state } from './state.js';

const transcript = 'S-109 examined the SAP retry path, added an idempotency check and ran 212 passing tests. Ledger posting consumes the same events. Deployment impact was not checked.';

function record(screen) {
  const verify = $('[data-action="verify"]', screen);
  const badge = $('[data-unverified]', screen);
  function render() {
    badge.textContent = state.verified ? 'reviewed · no transcript evidence' : 'unverified';
    verify.textContent = state.verified ? 'Review claims' : 'Verify claims';
  }
  $('[data-action="transcript"]', screen).addEventListener('click', () => show('Sample transcript · S-109', transcript));
  verify.addEventListener('click', () => {
    state.verified = true;
    save();
    render();
    show('Claim review', 'The sample transcript backs the intent and ledger risk claims. It contains no evidence about production impact.');
  });
  render();
}

function session(screen) {
  const demo = state.session;
  const output = $('[data-transcript]', screen);
  const messages = element('div', null, { class: 'demo-messages', 'aria-live': 'polite' });
  output.append(messages);
  const status = $('[data-session-status]', screen);
  const input = $('#steer', screen);
  const send = $('[aria-label="Send"]', screen);
  const action = (name) => $(`[data-action="${name}"]`, screen);
  const conflict = $('[data-conflict]', screen);
  const context = $('[data-context-target]', screen);

  function render() {
    messages.replaceChildren(...demo.messages.map((text) => element('p', text)));
    output.scrollTop = demo.messages.length ? output.scrollHeight : 0;
    status.textContent = demo.closed ? 'closed' : 'running';
    input.disabled = send.disabled = Boolean(demo.closed);
    action('model').textContent = `model: ${demo.model} ▾`;
    action('close').textContent = demo.closed ? 'Reopen session' : 'Close session';
    action('merge').disabled = Boolean(demo.closed);
    conflict.hidden = Boolean(demo.resolved);
    if (demo.resolved) {
      conflict.previousElementSibling.textContent = 'A reversal posts a new opposite entry linked by reverses_entry_id. The original stays immutable. Reversal is idempotent on the source event id.';
    }
    if (demo.context) context.textContent = `Added to context: ${demo.context}`;
  }

  function update() { save(); render(); }
  function submit() {
    if (!input.value.trim() || demo.closed) return;
    demo.messages.push(`You · ${input.value.trim()}`, 'Session A · Instruction queued for the next tool boundary.');
    input.value = '';
    update();
  }

  send.addEventListener('click', submit);
  input.addEventListener('keydown', (event) => { if (event.key === 'Enter' && !event.isComposing) submit(); });
  action('close').addEventListener('click', () => { demo.closed = !demo.closed; update(); });
  action('model').addEventListener('click', () => {
    ask('Session model', [{ name: 'model', label: 'Model', value: demo.model, options: [['Claude', 'Claude'], ['GPT', 'GPT']] }], ({ model }) => {
      demo.model = model;
      update();
    });
  });
  action('compare').addEventListener('click', () => show('Compare proposed changes', 'Session A adds reverses_entry_id to link the original. Session B replaces the idempotency sentence with a source-event check.'));
  action('keep').addEventListener('click', () => { demo.resolved = true; update(); });
  action('merge').addEventListener('click', () => { demo.messages.push('You · Asked Session A to merge the two patches.'); update(); });
  action('thread').addEventListener('click', () => show('Session B', 'Reviewing the idempotency check in §4. A second delivery of the same event must leave the ledger unchanged.'));
  for (const item of $$('[draggable="true"]', screen)) {
    item.addEventListener('dragstart', (event) => event.dataTransfer.setData('text/plain', item.textContent.trim()));
  }
  context.addEventListener('dragover', (event) => event.preventDefault());
  context.addEventListener('drop', (event) => {
    event.preventDefault();
    const text = event.dataTransfer.getData('text/plain');
    if (!text) return;
    demo.context = text;
    update();
  });
  render();
}

export function mount(screen) {
  if ($('[data-action="verify"]', screen)) record(screen);
  else session(screen);
}
