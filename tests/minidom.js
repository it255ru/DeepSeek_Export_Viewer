'use strict';

// Минимальная DOM-заглушка для прогона логики data.html в Node без браузера.
// Поддерживает только то, что реально использует приложение:
// createElement, getElementById, appendChild/insertBefore/removeChild,
// className/classList, textContent, innerHTML, addEventListener, querySelectorAll('.class').

function parseAttrs(str) {
  const attrs = {};
  const re = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s>]+))?/g;
  let m;
  while ((m = re.exec(str)) !== null) {
    let value = m[2] || '';
    if (value && (value[0] === '"' || value[0] === "'")) {
      value = value.slice(1, -1);
    }
    attrs[m[1]] = value;
  }
  return attrs;
}

class El {
  constructor(tag, attrs) {
    this.tagName = String(tag).toUpperCase();
    this.attrs = attrs || {};
    this.children = [];
    this.parentNode = null;
    this.style = {};
    this.listeners = {};
    this.disabled = false;
    this.value = '';
    this.files = [];
    this._text = '';
    this._html = null;
  }

  get id() { return this.attrs.id || ''; }
  set id(v) { this.attrs.id = String(v); }

  get className() { return this.attrs['class'] || ''; }
  set className(v) { this.attrs['class'] = String(v); }

  get classList() {
    const self = this;
    const list = () => (self.attrs['class'] || '').split(/\s+/).filter(Boolean);
    return {
      add(c) {
        const l = list();
        if (l.indexOf(c) === -1) l.push(c);
        self.attrs['class'] = l.join(' ');
      },
      remove(c) {
        self.attrs['class'] = list().filter(x => x !== c).join(' ');
      },
      contains(c) { return list().indexOf(c) !== -1; },
      toggle(c) {
        if (this.contains(c)) this.remove(c); else this.add(c);
      }
    };
  }

  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) {
    return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null;
  }

  appendChild(child) {
    child.parentNode = this;
    this.children.push(child);
    return child;
  }

  insertBefore(child, ref) {
    child.parentNode = this;
    const i = this.children.indexOf(ref);
    if (i === -1) this.children.push(child); else this.children.splice(i, 0, child);
    return child;
  }

  removeChild(child) {
    const i = this.children.indexOf(child);
    if (i !== -1) {
      this.children.splice(i, 1);
      child.parentNode = null;
    }
    return child;
  }

  remove() { if (this.parentNode) this.parentNode.removeChild(this); }

  get firstChild() { return this.children[0] || null; }

  get previousElementSibling() {
    if (!this.parentNode) return null;
    const sibs = this.parentNode.children;
    const i = sibs.indexOf(this);
    return i > 0 ? sibs[i - 1] : null;
  }

  get textContent() {
    if (this.children.length) return this.children.map(c => c.textContent).join('');
    return this._text;
  }

  // Как в браузере: null -> '', undefined -> 'undefined'
  set textContent(v) {
    this.children = [];
    this._text = v === null ? '' : String(v);
    this._html = null;
  }

  get innerHTML() {
    if (this._html !== null) return this._html;
    return this._text;
  }

  set innerHTML(v) {
    this._html = String(v);
    this._text = '';
    this.children = [];
  }

  addEventListener(type, fn) {
    (this.listeners[type] = this.listeners[type] || []).push(fn);
  }

  dispatch(type, event) {
    const ev = event || {
      target: this,
      currentTarget: this,
      stopPropagation() {}
    };
    (this.listeners[type] || []).forEach(fn => fn(ev));
  }

  click() { this.dispatch('click'); }

  contains(node) {
    if (node === this) return true;
    return this.children.some(c => c.contains(node));
  }

  matches(selector) {
    if (selector.charAt(0) === '.') return this.classList.contains(selector.slice(1));
    if (selector.charAt(0) === '#') return this.id === selector.slice(1);
    return this.tagName === selector.toUpperCase();
  }

  querySelectorAll(selector) {
    const out = [];
    if (selector.indexOf(' ') !== -1 || selector.indexOf(',') !== -1) return out;
    const walk = (node) => {
      node.children.forEach(c => {
        if (c.matches(selector)) out.push(c);
        walk(c);
      });
    };
    walk(this);
    return out;
  }

  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
}

function createMiniDom(html) {
  const registry = new Map();

  // Регистрируем все элементы с id из <body> (плоский реестр — этого достаточно
  // для getElementById). Инлайн-скрипт лежит в <head> и в реестр не попадает.
  const bodyStart = html.indexOf('<body');
  const bodyHtml = bodyStart === -1 ? html : html.slice(bodyStart);
  const tagRe = /<([a-zA-Z][a-zA-Z0-9]*)\b([^>]*)>/g;
  let m;
  while ((m = tagRe.exec(bodyHtml)) !== null) {
    const attrs = parseAttrs(m[2]);
    if (attrs.id) registry.set(attrs.id, new El(m[1], attrs));
  }

  const document = {
    body: new El('body'),
    head: new El('head'),
    documentElement: new El('html'),
    createElement(tag) { return new El(tag); },
    getElementById(id) { return registry.get(id) || null; },
    querySelectorAll() { return []; },
    querySelector() { return null; },
    addEventListener() {}
  };

  const window = {
    onload: null,
    scrollY: 0,
    scrollTo() {},
    addEventListener() {},
    location: { href: 'file:///data.html' }
  };

  const storage = new Map();
  const localStorage = {
    getItem(k) { return storage.has(String(k)) ? storage.get(String(k)) : null; },
    setItem(k, v) { storage.set(String(k), String(v)); },
    removeItem(k) { storage.delete(String(k)); }
  };

  return {
    document,
    window,
    localStorage,
    registry,
    byId(id) { return registry.get(id) || null; }
  };
}

module.exports = { createMiniDom, El };
