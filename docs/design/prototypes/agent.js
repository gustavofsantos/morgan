import { $, $$, element } from './dom.js';
import { params, save, state } from './state.js';

const diffs = {
  posting: {
    hunk: '@@ −42,7 +42,9 @@',
    oldStart: 42,
    newStart: 42,
    lines: [
      ' pub fn post(event: Event) -> Result<()> {',
      '-    let entry = Entry::from(event);',
      '-    ledger.insert(entry)?;',
      '+    let key = event.source_id();',
      '+    if !ledger.contains(&key)? {',
      '+        ledger.insert(Entry::from(event))?;',
      '+    }',
      '     Ok(())',
      ' }',
      ' ',
      ' pub fn reverse(id: EntryId) -> Result<()> {',
    ],
  },
  test: {
    hunk: '@@ −18,2 +18,10 @@',
    oldStart: 18,
    newStart: 18,
    lines: [
      ' }',
      ' ',
      '+#[test]',
      '+fn replay_posts_once() {',
      '+    let event = sap_event("evt-42");',
      '+    post(event.clone()).unwrap();',
      '+    post(event).unwrap();',
      '+    assert_eq!(ledger.len(), 1);',
      '+}',
      '+',
    ],
  },
};

const statuses = { running: 'Running', done: 'Ready', stopped: 'Stopped' };
const commandStatuses = { running: 'Running', done: 'Exited 0', stopped: 'Interrupted' };
const terminalLines = [
  '$ cargo test -p ledger',
  '   Compiling ledger v0.1.0',
  '    Finished test profile',
  '     Running tests/retry.rs',
  '',
  'running 3 tests',
  'test posts_distinct_events ... ok',
  'test records_source_id ... ok',
  'test replay_posts_once ... ok',
  '',
  'test result: ok. 3 passed; 0 failed',
];

function renderDiff(file, screen) {
  const { hunk, lines, oldStart, newStart } = diffs[file];
  let oldLine = oldStart;
  let newLine = newStart;
  $('[data-diff-hunk]', screen).textContent = hunk;
  $('[data-diff-lines]', screen).replaceChildren(...lines.map((line) => {
    const sign = line[0];
    const kind = sign === '+' ? 'add' : sign === '-' ? 'remove' : 'context';
    const row = element('div', null, { class: 'agent-diff-line', 'data-kind': kind });
    row.append(
      element('span', kind === 'add' ? '' : oldLine++, { 'aria-hidden': 'true' }),
      element('span', kind === 'remove' ? '' : newLine++, { 'aria-hidden': 'true' }),
      element('span', sign === '-' ? '−' : sign, { class: 'agent-diff-sign' }),
      element('code', line.slice(1)),
    );
    return row;
  }));
  for (const button of $$('[data-file]', screen)) {
    button.setAttribute('aria-pressed', String(button.dataset.file === file));
  }
}

export function mount(screen) {
  const demo = state.agentDemo;
  const workspace = $('#agent-workspace', screen);
  const sphere = $('.session-node', screen);
  const heading = $('#agent-heading', screen);
  const transcript = $('.agent-transcript', screen);
  const followups = $('.agent-followups', screen);
  const form = $('.agent-composer', screen);
  const input = $('#agent-prompt', form);
  const stop = $('[data-stop]', form);
  const contextButton = $('[data-context-button]', form);
  const picker = $('#agent-context-picker', form);
  const contextChip = $('[data-context-chip]', form);
  const tabs = $$('[data-view]', screen);
  const events = $$('[data-inspect]', screen);
  let timer = 0;
  let terminalStep = 7;

  function setExpanded(open, keyboard = false) {
    if (keyboard && open) {
      workspace.style.transition = 'none';
      requestAnimationFrame(() => requestAnimationFrame(() => workspace.style.removeProperty('transition')));
    }
    renderExpanded(open);
    (open ? heading : sphere).focus();
  }

  function renderExpanded(open) {
    workspace.hidden = !open;
    screen.dataset.open = String(open);
    sphere.setAttribute('aria-expanded', String(open));
  }

  function setView(view) {
    for (const tab of tabs) {
      const active = tab.dataset.view === view;
      tab.setAttribute('aria-selected', String(active));
      tab.tabIndex = active ? 0 : -1;
      $('#' + tab.getAttribute('aria-controls'), screen).hidden = !active;
    }
    for (const event of events) {
      event.setAttribute('aria-current', String(event.dataset.inspect === view));
    }
  }

  function setPicker(open) {
    picker.hidden = !open;
    contextButton.setAttribute('aria-expanded', String(open));
    (open ? $('[data-context-option]', picker) : contextButton).focus();
  }

  function attachContext() {
    picker.hidden = true;
    contextButton.setAttribute('aria-expanded', 'false');
    contextChip.hidden = false;
    input.focus();
  }

  function renderTerminal() {
    const lines = terminalLines.slice(0, terminalStep);
    if (demo.command === 'done') lines.push(...terminalLines.slice(terminalStep));
    if (demo.command === 'stopped') lines.push('', '^C', 'Command interrupted');
    $('[data-terminal-output]', screen).textContent = lines.join('\n');
  }

  function render() {
    screen.dataset.run = demo.run;
    screen.dataset.command = demo.command;
    for (const label of $$('[data-run-label]', screen)) label.textContent = statuses[demo.run];
    $('[data-command-status]', screen).textContent = commandStatuses[demo.command];
    $('[data-command-summary]', screen).textContent = demo.command === 'done' ? '3 passed' : commandStatuses[demo.command];
    stop.hidden = demo.run !== 'running';
    $('[data-composer-status]', screen).textContent = demo.run === 'running'
      ? 'Follow-ups are queued while the agent runs.'
      : '⌘/Ctrl + Enter to send';
    followups.replaceChildren(...demo.messages.map(({ from, text, status, context }) => {
      const user = from === 'You';
      const article = element('article', null, { class: 'agent-message' + (user ? ' agent-message-user' : '') });
      const metadata = element('header');
      metadata.append(element('strong', from));
      if (status) metadata.append(element('span', status, { class: 'agent-queued' }));
      article.append(metadata, element('p', text));
      if (context) article.append(element('span', 'Context · SAP integration notes', { class: 'agent-sent-context' }));
      return article;
    }));
    renderTerminal();
  }

  function update() {
    save();
    render();
    if (!workspace.hidden) transcript.scrollTop = transcript.scrollHeight;
  }

  function answer(text) {
    demo.messages.push({ from: 'Ledger retry', text });
  }

  function startFollowup() {
    demo.run = 'running';
    timer = setTimeout(() => {
      const pending = demo.messages.filter((message) => message.status === 'Queued');
      for (const message of pending) delete message.status;
      demo.run = 'done';
      answer('Follow-up received. This prototype uses sample responses and tool output.');
      update();
    }, 2400);
  }

  function resumeDemo() {
    if (demo.run !== 'running') return;
    if (demo.command !== 'running') {
      startFollowup();
      return;
    }
    timer = setTimeout(() => {
      terminalStep = 8;
      renderTerminal();
      timer = setTimeout(() => {
        demo.command = 'done';
        demo.run = 'done';
        answer('The ledger suite passed all three tests, including replaying the same SAP event twice.');
        if (demo.messages.some((message) => message.status === 'Queued')) startFollowup();
        update();
      }, 11000);
    }, 13000);
  }

  sphere.addEventListener('click', (event) => setExpanded(workspace.hidden, event.detail === 0));
  $('[data-collapse]', screen).addEventListener('click', () => setExpanded(false));
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || workspace.hidden || event.isComposing || $('dialog[open]')) return;
    event.preventDefault();
    if (!picker.hidden) setPicker(false);
    else setExpanded(false);
  });

  for (const tab of tabs) {
    tab.addEventListener('click', () => setView(tab.dataset.view));
    tab.addEventListener('keydown', (event) => {
      const index = tabs.indexOf(tab);
      const destinations = {
        ArrowLeft: (index + tabs.length - 1) % tabs.length,
        ArrowRight: (index + 1) % tabs.length,
        Home: 0,
        End: tabs.length - 1,
      };
      const target = tabs[destinations[event.key]];
      if (!target) return;
      event.preventDefault();
      setView(target.dataset.view);
      target.focus();
    });
  }
  for (const event of events) {
    event.addEventListener('click', () => setView(event.dataset.inspect));
  }
  for (const button of $$('[data-file]', screen)) {
    button.addEventListener('click', () => renderDiff(button.dataset.file, screen));
  }

  contextButton.addEventListener('click', () => setPicker(picker.hidden));
  $('[data-context-option]', picker).addEventListener('click', attachContext);
  $('[data-attach]', screen).addEventListener('click', attachContext);
  contextChip.addEventListener('click', () => {
    contextChip.hidden = true;
    input.focus();
  });
  screen.addEventListener('click', (event) => {
    if (!picker.hidden && !picker.contains(event.target) && !contextButton.contains(event.target)) {
      picker.hidden = true;
      contextButton.setAttribute('aria-expanded', 'false');
    }
  });

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const text = input.value.trim();
    if (!text) return;
    const running = demo.run === 'running';
    demo.messages.push({ from: 'You', text, context: !contextChip.hidden, status: running ? 'Queued' : '' });
    input.value = '';
    contextChip.hidden = true;
    if (!running) startFollowup();
    update();
    input.focus();
  });
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.isComposing && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      form.requestSubmit();
    }
  });
  stop.addEventListener('click', () => {
    clearTimeout(timer);
    if (demo.command === 'running') demo.command = 'stopped';
    demo.run = 'stopped';
    for (const message of demo.messages) {
      if (message.status === 'Queued') message.status = 'Cancelled';
    }
    answer('Run stopped.');
    update();
    input.focus();
  });

  renderDiff('posting', screen);
  setView('changes');
  renderExpanded(params.get('view') !== 'canvas');
  render();
  resumeDemo();
}
