import { $, show } from './dom.js';
import { save, state } from './state.js';

const transcript = 'S-109 examined the SAP retry path, added an idempotency check and ran 212 passing tests. Ledger posting consumes the same events. Deployment impact was not checked.';

export function mount(screen) {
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
