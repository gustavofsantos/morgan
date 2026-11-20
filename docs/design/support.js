// Local stand-in for the canvas tool's runtime, so artboards render under `pnpm design`.
// Supports what the artboards use: `class Component extends DCLogic` with renderVals(),
// `data-props` defaults, {{dotted.path}} holes in text and attributes, <sc-for list as>, <sc-if value>.
// Local only: never publish this file to the canvas artifact (the canvas serves its own support.js).
(function () {
  'use strict';

  window.DCLogic = class DCLogic {
    constructor(props) {
      this.props = props || {};
      this.state = {};
    }
    renderVals() {
      return {};
    }
  };

  const HOLE = /\{\{([^}]+)\}\}/g;

  function lookup(scope, path) {
    return path.trim().split('.').reduce((obj, key) => (obj == null ? undefined : obj[key]), scope);
  }

  function fill(text, scope) {
    return text.replace(HOLE, (_, path) => {
      const value = lookup(scope, path);
      return value == null ? '' : String(value);
    });
  }

  function holePath(text) {
    const match = /^\s*\{\{([^}]+)\}\}\s*$/.exec(text || '');
    return match ? match[1] : null;
  }

  function renderChildren(node, scope) {
    const out = [];
    for (const child of node.childNodes) out.push(...render(child, scope));
    return out;
  }

  function render(node, scope) {
    if (node.nodeType === Node.TEXT_NODE) return [document.createTextNode(fill(node.nodeValue, scope))];
    if (node.nodeType !== Node.ELEMENT_NODE) return [];

    const tag = node.localName;
    if (tag === 'sc-for') {
      const path = holePath(node.getAttribute('list'));
      const list = (path && lookup(scope, path)) || [];
      const name = node.getAttribute('as') || 'item';
      const out = [];
      list.forEach((item, index) => {
        const itemScope = Object.assign(Object.create(scope), { [name]: item, index });
        out.push(...renderChildren(node, itemScope));
      });
      return out;
    }
    if (tag === 'sc-if') {
      const path = holePath(node.getAttribute('value'));
      return path && lookup(scope, path) ? renderChildren(node, scope) : [];
    }

    const copy = node.cloneNode(false);
    for (const attr of node.attributes) {
      if (attr.value.includes('{{')) copy.setAttribute(attr.name, fill(attr.value, scope));
    }
    for (const child of renderChildren(node, scope)) copy.appendChild(child);
    return [copy];
  }

  function defaultProps(script) {
    const props = {};
    try {
      const declared = JSON.parse(script.getAttribute('data-props') || '{}');
      for (const [key, spec] of Object.entries(declared)) {
        if (!key.startsWith('$') && spec && 'default' in spec) props[key] = spec.default;
      }
    } catch (error) {
      console.warn('[design] bad data-props', error);
    }
    return props;
  }

  function mount() {
    const root = document.querySelector('x-dc');
    const script = document.querySelector('script[data-dc-script]');
    if (!root) return;
    let vals = {};
    if (script) {
      try {
        const Component = new Function(script.textContent + '\nreturn Component;')();
        vals = new Component(defaultProps(script)).renderVals() || {};
      } catch (error) {
        console.warn('[design] component script failed', error);
      }
    }
    const rendered = renderChildren(root, vals);
    root.replaceChildren(...rendered);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount);
  else mount();
})();
