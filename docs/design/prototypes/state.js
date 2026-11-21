const key = 'morgan.design.v1';

const seed = [
  { id: 'glossary', x: 80, y: 150, w: 250, h: 150 },
  { id: 'sap', x: 80, y: 340, w: 250, h: 150 },
  { id: 'posting', x: 380, y: 150, w: 290, h: 230 },
  { id: 'key', kind: 'postit', x: 720, y: 160, w: 180, h: 150, text: 'Idempotency key = source + event id + rule version?' },
  { id: 'question', item: 'reversals', kind: 'postit', x: 720, y: 420, w: 180, h: 150, text: 'Ask finance: are partial reversals allowed?' },
  { id: 'examples', x: 940, y: 120, w: 440, h: 520, expanded: true },
];
const seedEdges = [
  ['glossary', 'posting', 'terms'], ['sap', 'posting', 'depends on'],
  ['posting', 'key', ''], ['posting', 'question', ''], ['posting', 'examples', 'examples of'],
];

const fixtures = {
  boards: [
    { id: 'finance', title: 'Platform finance', tag: 'ledger', pinned: true },
    { id: 'ledger', title: 'Ledger design', tag: 'ledger/posting', pinned: true },
    { id: 'inc-482', title: 'INC-482 invoice duplicates', tag: 'billing/invoice' },
    { id: 'churn', title: 'Churn research', tag: 'research/churn' },
    { id: 'sprint', title: 'Sprint 47 review', tag: 'sprint' },
    { id: 'datalake', title: 'Datalake explorer spike', tag: 'research', archived: true },
  ],
  items: [
    { id: 'posting', title: 'Posting rules', kind: 'Document', tags: ['ledger/posting', 'billing/sap'], boards: ['finance', 'ledger'], edited: 'You · 4 min' },
    { id: 'glossary', title: 'Ledger glossary', kind: 'Document', tags: ['ledger/glossary'], boards: ['finance'], edited: 'You · 2 days', body: 'Terms used in ledger design and posting.' },
    { id: 'invoice', title: 'Invoice domain map', kind: 'Diagram', tags: ['billing/invoice'], boards: ['inc-482'], edited: 'You · yesterday', body: 'Invoice → billing event → journal entry.' },
    { id: 'reversals', title: 'Partial reversals: allowed?', kind: 'Note', tags: ['ledger/reversals'], boards: ['finance'], edited: 'You · 1 h', body: 'Ask finance whether a reversal can cover part of an entry.' },
    { id: 'churn-notes', title: 'Churn query notes', kind: 'Document', tags: ['research/churn'], boards: ['churn'], edited: 'You · 2 h', body: 'Group churn by customer segment and billing period.' },
    { id: 'sap', title: 'SAP integration notes', kind: 'Document', tags: ['billing/sap'], boards: ['finance'], edited: 'You · last week', body: 'Retry invoice events without posting duplicate entries.' },
    { id: 'invoice-reconciliation', title: 'Invoice reconciliation notes', kind: 'Document', tags: ['billing/invoice'], boards: [], edited: 'You · yesterday', body: 'Reconcile duplicate invoice events against the ledger.' },
    { id: 's-109', title: 'S-109 · SAP sync retry', kind: 'Session record', tags: ['billing/sap'], boards: [], edited: 'You · 2 days', body: 'Retry handling and claims from Session S-109.' },
  ],
  canvases: {},
  documents: {},
  tags: [],
  agentDemo: { run: 'running', command: 'running', messages: [] },
  commentDemo: {
    version: 0,
    threads: [],
    sessions: [
      { id: 'churn-review', name: 'Churn review', running: true, inbox: [] },
      { id: 'source-audit', name: 'Source audit', running: false, inbox: [] },
    ],
  },
  verified: false,
  settings: { grid: true, dataDir: '' },
};

function load() {
  try {
    const saved = JSON.parse(localStorage.getItem(key));
    return { ...structuredClone(fixtures), ...saved };
  } catch {
    return structuredClone(fixtures);
  }
}

export const state = load();
export const params = new URLSearchParams(location.search);
export const makeId = () => crypto.randomUUID();

export function save() {
  localStorage.setItem(key, JSON.stringify(state));
}

export function reset() {
  localStorage.removeItem(key);
  location.reload();
}

export function route(screen, values = {}) {
  const query = new URLSearchParams(values).toString();
  return `${screen}.dc.html${query ? `?${query}` : ''}`;
}

export function boardCanvas(id) {
  if (state.canvases[id]) return state.canvases[id];
  const seeded = id === 'finance';
  const canvas = {
    nodes: seeded ? structuredClone(seed) : [],
    edges: seeded ? structuredClone(seedEdges) : [],
  };
  for (const item of state.items.filter((record) => record.boards.includes(id))) {
    if (!canvas.nodes.some((node) => (node.item || node.id) === item.id)) addPlacement(canvas, item);
  }
  state.canvases[id] = canvas;
  return canvas;
}

export function addPlacement(canvas, item) {
  const index = canvas.nodes.length;
  const node = {
    id: makeId(), item: item.id, title: item.title,
    x: 80 + index % 4 * 320, y: 150 + Math.floor(index / 4) * 260,
    w: 290, h: 230,
  };
  canvas.nodes.push(node);
  return node;
}
