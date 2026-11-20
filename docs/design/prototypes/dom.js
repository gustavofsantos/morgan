export const $ = (selector, parent = document) => parent.querySelector(selector);
export const $$ = (selector, parent = document) => [...parent.querySelectorAll(selector)];

export function element(tag, text, attributes = {}) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  return node;
}

export function button(text, action, attributes) {
  const node = element('button', text, { type: 'button', ...attributes });
  node.addEventListener('click', action);
  return node;
}

// Fields describe an input or a select; the caller owns the resulting state change.
export function ask(title, fields, apply, submit = 'Apply') {
  const dialog = element('dialog');
  const form = element('form', null, { method: 'dialog' });
  const heading = element('h2', title, { id: 'prototype-dialog-title' });
  dialog.setAttribute('aria-labelledby', heading.id);
  form.append(heading);
  for (const { name, label, value = '', options, required = true } of fields) {
    const field = options ? element('select') : element('input');
    field.name = name;
    field.required = required;
    for (const [value, text] of options ?? []) field.add(new Option(text, value));
    field.value = value;
    form.append(element('label', label, { for: `field-${name}` }), field);
    field.id = `field-${name}`;
  }
  const actions = element('menu');
  actions.append(
    element('button', 'Cancel', { value: 'cancel', formnovalidate: '' }),
    element('button', submit, { value: 'apply' }),
  );
  form.append(actions);
  form.addEventListener('submit', (event) => {
    if (event.submitter.value !== 'apply') return;
    const data = Object.fromEntries(new FormData(form));
    apply(data);
  });
  dialog.addEventListener('close', () => dialog.remove(), { once: true });
  dialog.append(form);
  document.body.append(dialog);
  dialog.showModal();
}

export function show(title, text) {
  const dialog = element('dialog');
  const heading = element('h2', title, { id: 'prototype-info-title' });
  dialog.setAttribute('aria-labelledby', heading.id);
  dialog.append(heading, element('p', text), button('Close', () => dialog.close()));
  dialog.addEventListener('close', () => dialog.remove(), { once: true });
  document.body.append(dialog);
  dialog.showModal();
}
