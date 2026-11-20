import { button, element } from './dom.js';

export function matchesTag(tag, filter) {
  return tag === filter || tag?.startsWith(`${filter}/`);
}

export function tagsIn(value) {
  return value.split(',').map((tag) => tag.trim().replace(/^#/, '')).filter(Boolean);
}

export function tagTree(root, records, current, choose, expanded) {
  const counts = new Map();
  for (const tags of records) {
    const paths = new Set();
    for (const tag of tags) {
      const parts = tag.split('/');
      parts.forEach((_, i) => paths.add(parts.slice(0, i + 1).join('/')));
    }
    for (const tag of paths) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  }
  root.replaceChildren();
  for (const [tag, count] of [...counts].sort(([a], [b]) => a.localeCompare(b))) {
    const parts = tag.split('/');
    const ancestors = parts.slice(0, -1);
    if (ancestors.some((_, i) => !expanded.has(ancestors.slice(0, i + 1).join('/')))) continue;
    const row = element('div', null, { class: 'tag-row' });
    row.style.paddingLeft = `${8 + (parts.length - 1) * 16}px`;
    const branch = [...counts.keys()].some((item) => item.startsWith(`${tag}/`));
    const open = expanded.has(tag);
    if (branch) {
      row.append(button(open ? '⌄' : '›', () => {
        if (open) expanded.delete(tag);
        else expanded.add(tag);
        const next = tagTree(root, records, current, choose, expanded);
        next.get(tag)?.focus();
      }, { 'aria-label': `${open ? 'Collapse' : 'Expand'} ${tag}`, 'aria-expanded': String(open), 'data-tag-branch': tag }));
    }
    const filter = button(`#${parts.at(-1)}`, () => choose(tag), {
      'aria-pressed': String(current === tag), 'data-filter': tag,
    });
    row.append(filter, element('span', count));
    root.append(row);
  }
  return new Map([...root.querySelectorAll('[data-tag-branch]')].map((entry) => [entry.dataset.tagBranch, entry]));
}
