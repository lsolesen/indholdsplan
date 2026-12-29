/**
 * Letvægts, afhængighedsfri DOM-harness til Vitest (`tests/helpers/dom-harness.js`).
 * Gør det muligt at montere og afprøve samtlige UI-visninger (`src/ui/*.js`), faneblade,
 * modaler og printvinduer i Node under `npm test` helt uden eksterne browser-pakker.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HARNESS_DIR = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(HARNESS_DIR, '../../public');

function resolveLocalPublicAssetPath(input) {
  const raw = typeof input === 'string' ? input : String(input?.url || '');
  if (!raw) return null;
  let cleanPath = raw.split('?')[0].split('#')[0];
  if (/^https?:\/\//i.test(cleanPath)) {
    try {
      cleanPath = new URL(cleanPath).pathname;
    } catch {
      return null;
    }
  }
  const rel = cleanPath.replace(/^(?:\.\/|\/)+/, '');
  if (!rel) return null;
  const candidate = path.resolve(PUBLIC_DIR, rel);
  if (
    candidate.startsWith(PUBLIC_DIR + path.sep) &&
    fs.existsSync(candidate) &&
    fs.statSync(candidate).isFile()
  ) {
    return candidate;
  }
  return null;
}

async function localPublicFetch(input) {
  const filePath = resolveLocalPublicAssetPath(input);
  if (!filePath) {
    return {
      ok: false,
      status: 404,
      text: async () => '',
      json: async () => ({})
    };
  }
  const rawText = fs.readFileSync(filePath, 'utf8');
  return {
    ok: true,
    status: 200,
    text: async () => rawText,
    json: async () => JSON.parse(rawText)
  };
}

const VOID_TAGS = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'param',
  'source',
  'track',
  'wbr'
]);

function toCamelDatasetKey(kebab) {
  return kebab.replace(/-([a-z0-9])/gi, (_, ch) => ch.toUpperCase());
}

function unescapeAttr(val) {
  return String(val || '')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

class MiniClassList {
  constructor(owner) {
    this._owner = owner;
    this._set = new Set();
  }

  _syncFromAttr(clsStr) {
    this._set = new Set(
      String(clsStr || '')
        .split(/\s+/)
        .filter(Boolean)
    );
  }

  _writeBack() {
    this._owner._attrs.set('class', [...this._set].join(' '));
  }

  add(...tokens) {
    for (const t of tokens) {
      if (t) this._set.add(t);
    }
    this._writeBack();
  }

  remove(...tokens) {
    for (const t of tokens) {
      this._set.delete(t);
    }
    this._writeBack();
  }

  contains(token) {
    return this._set.has(token);
  }

  toggle(token, force) {
    const shouldHave = force !== undefined ? Boolean(force) : !this._set.has(token);
    if (shouldHave) this._set.add(token);
    else this._set.delete(token);
    this._writeBack();
    return shouldHave;
  }
}

class MiniEvent {
  constructor(type, init = {}) {
    this.type = type;
    this.bubbles = Boolean(init.bubbles);
    this.cancelable = Boolean(init.cancelable);
    this.detail = init.detail ?? null;
    this.key = init.key || '';
    this.altKey = Boolean(init.altKey);
    this.ctrlKey = Boolean(init.ctrlKey);
    this.metaKey = Boolean(init.metaKey);
    this.shiftKey = Boolean(init.shiftKey);
    this.defaultPrevented = false;
    this.propagationStopped = false;
    this.target = null;
    this.currentTarget = null;
  }

  preventDefault() {
    this.defaultPrevented = true;
  }

  stopPropagation() {
    this.propagationStopped = true;
  }
}

class MiniCustomEvent extends MiniEvent {}

function matchesSimpleSelector(el, sel) {
  const trimmed = sel.trim();
  if (!trimmed || trimmed === '*') return true;

  // Ignorér pseudo-selektorer som :checked / :not(.hidden) ved at tjekke dem eksplicit
  if (trimmed.includes(':not(')) {
    const notMatch = trimmed.match(/^(.*?):not\(([^)]+)\)(.*)$/);
    if (notMatch) {
      const basePart = `${notMatch[1]}${notMatch[3]}`.trim();
      return (!basePart || matchesSimpleSelector(el, basePart)) && !matchesSimpleSelector(el, notMatch[2]);
    }
  }

  let working = trimmed;
  let requireChecked = false;
  if (working.includes(':checked')) {
    requireChecked = true;
    working = working.replace(/:checked/g, '');
  }
  if (requireChecked && !el.checked) return false;

  // Tjek attribut-selektorer `[attr]` eller `[attr="val"]`
  for (const am of working.matchAll(/\[([a-zA-Z0-9_:-]+)(?:=['"]?([^'"\]]*)['"]?)?\]/g)) {
    const attrName = am[1].toLowerCase();
    const expectedVal = am[2];
    const hasAttr = el.hasAttribute(attrName);
    if (!hasAttr) return false;
    if (expectedVal !== undefined && String(el.getAttribute(attrName)) !== expectedVal) {
      return false;
    }
  }
  working = working.replace(/\[[^\]]+\]/g, '');

  // Tjek #id
  for (const im of working.matchAll(/#([a-zA-Z0-9_-]+|\\.)+/g)) {
    const cleanId = im[0].slice(1).replace(/\\/g, '');
    if (el.id !== cleanId) return false;
  }
  working = working.replace(/#(?:[a-zA-Z0-9_-]+|\\.)+/g, '');

  // Tjek .class
  for (const cm of working.matchAll(/\.([a-zA-Z0-9_-]+)/g)) {
    if (!el.classList.contains(cm[1])) return false;
  }
  working = working.replace(/\.[a-zA-Z0-9_-]+/g, '').trim();

  // Tjek tagName
  if (working && el.tagName.toLowerCase() !== working.toLowerCase()) {
    return false;
  }
  return true;
}

function matchesSelectorChain(el, fullSelector) {
  const groups = String(fullSelector || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  for (const grp of groups) {
    const parts = grp.split(/\s+/).filter(Boolean);
    if (parts.length === 0) continue;
    if (!matchesSimpleSelector(el, parts[parts.length - 1])) continue;
    if (parts.length === 1) return true;

    let cur = el.parentElement;
    let pIdx = parts.length - 2;
    while (cur && pIdx >= 0) {
      if (matchesSimpleSelector(cur, parts[pIdx])) {
        pIdx -= 1;
      }
      cur = cur.parentElement;
    }
    if (pIdx < 0) return true;
  }
  return false;
}

class MiniElement {
  constructor(tagName = 'DIV') {
    this.nodeType = 1;
    this.tagName = String(tagName || 'DIV').toUpperCase();
    this._attrs = new Map();
    this.dataset = {};
    this.style = { setProperty() {}, removeProperty() {} };
    this.classList = new MiniClassList(this);
    this.children = [];
    this._childNodes = [];
    this.parentElement = null;
    this._listeners = new Map();
    this._innerHTML = '';
    this._hasExplicitInnerHTML = false;
    this._htmlDirty = false;
    this._textContent = '';
    this.value = '';
    this.checked = false;
    this.disabled = false;
    this.open = false;
    this.type = this.tagName === 'INPUT' ? 'text' : '';
    this.name = '';
    this.files = [];
    this.selectionStart = 0;
    this.selectionEnd = 0;
    this.scrollTop = 0;
    this.scrollLeft = 0;
    this.isContentEditable = false;
  }

  get id() {
    return this._attrs.get('id') || '';
  }

  set id(val) {
    this.setAttribute('id', String(val || ''));
  }

  get className() {
    return this._attrs.get('class') || '';
  }

  set className(val) {
    this.setAttribute('class', String(val || ''));
  }

  setAttribute(name, val) {
    const low = String(name).toLowerCase();
    const strVal = String(val ?? '');
    this._attrs.set(low, strVal);
    if (low === 'class') {
      this.classList._syncFromAttr(strVal);
    } else if (low === 'value') {
      this.value = strVal;
    } else if (low === 'checked') {
      this.checked = true;
    } else if (low === 'disabled') {
      this.disabled = true;
    } else if (low === 'open') {
      this.open = true;
    } else if (low === 'type') {
      this.type = strVal;
    } else if (low === 'name') {
      this.name = strVal;
    } else if (low === 'contenteditable') {
      this.isContentEditable = strVal === 'true' || strVal === '';
    } else if (low.startsWith('data-')) {
      this.dataset[toCamelDatasetKey(low.slice(5))] = strVal;
    }
  }

  getAttribute(name) {
    const low = String(name).toLowerCase();
    return this._attrs.has(low) ? this._attrs.get(low) : null;
  }

  hasAttribute(name) {
    return this._attrs.has(String(name).toLowerCase());
  }

  removeAttribute(name) {
    const low = String(name).toLowerCase();
    this._attrs.delete(low);
    if (low === 'checked') this.checked = false;
    if (low === 'disabled') this.disabled = false;
    if (low === 'open') this.open = false;
  }

  _markAncestorsHtmlDirty() {
    let p = this.parentElement;
    while (p) {
      p._htmlDirty = true;
      p = p.parentElement;
    }
  }

  appendChild(child) {
    if (!child) return child;
    if (child.parentElement) {
      child.parentElement.children = child.parentElement.children.filter((c) => c !== child);
      child.parentElement._childNodes = child.parentElement._childNodes.filter((n) => n !== child);
    }
    child.parentElement = this;
    this.children.push(child);
    this._childNodes.push(child);
    return child;
  }

  remove() {
    if (this.parentElement) {
      const p = this.parentElement;
      p.children = p.children.filter((c) => c !== this);
      p._childNodes = p._childNodes.filter((n) => n !== this);
      p._htmlDirty = true;
      p._markAncestorsHtmlDirty();
      this.parentElement = null;
    }
  }

  contains(target) {
    let cur = target;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentElement;
    }
    return false;
  }

  get textContent() {
    if (this.children.length === 0) return this._textContent;
    return this._textContent + this.children.map((c) => c.textContent).join('');
  }

  set textContent(val) {
    this.children = [];
    this._childNodes = [];
    this._innerHTML = '';
    this._hasExplicitInnerHTML = false;
    this._htmlDirty = false;
    this._textContent = String(val ?? '');
    if (this._textContent) this._childNodes.push({ nodeType: 3, rawHtml: this._textContent });
    this._markAncestorsHtmlDirty();
  }

  get innerHTML() {
    if (!this._htmlDirty && this._hasExplicitInnerHTML) return this._innerHTML;
    return serializeChildrenHtml(this);
  }

  set innerHTML(html) {
    const str = String(html ?? '');
    this._innerHTML = str;
    this._hasExplicitInnerHTML = true;
    this._htmlDirty = false;
    this._textContent = '';
    this.children = [];
    this._childNodes = [];
    this._markAncestorsHtmlDirty();
    if (!str) return;
    parseHtmlIntoParent(str, this);
    // Sæt forvalgt <select>-værdi ud fra <option selected> eller første <option>
    for (const sel of this.querySelectorAll('select')) {
      const opts = sel.querySelectorAll('option');
      const selectedOpt = opts.find((o) => o.hasAttribute('selected')) || opts[0];
      if (selectedOpt) {
        sel.value = selectedOpt.getAttribute('value') ?? selectedOpt.textContent;
      }
    }
  }

  querySelectorAll(selector) {
    const out = [];
    const walk = (node) => {
      for (const child of node.children) {
        if (matchesSelectorChain(child, selector)) {
          out.push(child);
        }
        walk(child);
      }
    };
    walk(this);
    return out;
  }

  querySelector(selector) {
    const walk = (node) => {
      for (const child of node.children) {
        if (matchesSelectorChain(child, selector)) return child;
        const found = walk(child);
        if (found) return found;
      }
      return null;
    };
    return walk(this);
  }

  closest(selector) {
    let cur = this;
    while (cur) {
      if (matchesSelectorChain(cur, selector)) return cur;
      cur = cur.parentElement;
    }
    return null;
  }

  addEventListener(type, fn) {
    if (typeof fn !== 'function') return;
    const list = this._listeners.get(type) || [];
    list.push(fn);
    this._listeners.set(type, list);
  }

  removeEventListener(type, fn) {
    const list = this._listeners.get(type);
    if (!list) return;
    this._listeners.set(
      type,
      list.filter((f) => f !== fn)
    );
  }

  dispatchEvent(ev) {
    const eventObj = ev instanceof MiniEvent ? ev : new MiniEvent(ev?.type || 'custom', ev);
    if (!eventObj.target) eventObj.target = this;
    let cur = this;
    while (cur) {
      eventObj.currentTarget = cur;
      const handlers = cur._listeners.get(eventObj.type) || [];
      for (const h of [...handlers]) {
        h.call(cur, eventObj);
      }
      if (!eventObj.bubbles || eventObj.propagationStopped) break;
      cur = cur.parentElement;
    }
    return !eventObj.defaultPrevented;
  }

  click() {
    if (this.tagName === 'INPUT' && (this.type === 'checkbox' || this.type === 'radio')) {
      this.checked = !this.checked;
    }
    this.dispatchEvent(new MiniEvent('click', { bubbles: true, cancelable: true }));
  }

  focus() {
    if (globalThis.document) {
      globalThis.document.activeElement = this;
    }
  }

  blur() {
    if (globalThis.document && globalThis.document.activeElement === this) {
      globalThis.document.activeElement = globalThis.document.body;
    }
  }

  select() {}

  setSelectionRange(start, end) {
    this.selectionStart = start;
    this.selectionEnd = end;
  }

  scrollIntoView() {}

  getBoundingClientRect() {
    return { top: 0, left: 0, right: 800, bottom: 600, width: 800, height: 600 };
  }
}

class MiniInputElement extends MiniElement {}
class MiniSelectElement extends MiniElement {}
class MiniTextAreaElement extends MiniElement {}
class MiniButtonElement extends MiniElement {}
class MiniDetailsElement extends MiniElement {}
class MiniFormElement extends MiniElement {}
class MiniAnchorElement extends MiniElement {}

function createTypedElement(tagName) {
  const up = String(tagName || 'DIV').toUpperCase();
  if (up === 'INPUT') return new MiniInputElement(up);
  if (up === 'SELECT') return new MiniSelectElement(up);
  if (up === 'TEXTAREA') return new MiniTextAreaElement(up);
  if (up === 'BUTTON') return new MiniButtonElement(up);
  if (up === 'DETAILS') return new MiniDetailsElement(up);
  if (up === 'FORM') return new MiniFormElement(up);
  if (up === 'A') return new MiniAnchorElement(up);
  return new MiniElement(up);
}

function parseAttributesOntoElement(attrStr, el) {
  if (!attrStr) return;
  const attrRe = /([a-zA-Z0-9_:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  for (const m of attrStr.matchAll(attrRe)) {
    const name = m[1];
    const rawVal = m[2] ?? m[3] ?? m[4] ?? '';
    el.setAttribute(name, unescapeAttr(rawVal));
  }
}

function parseHtmlIntoParent(html, rootParent) {
  const clean = String(html || '').replace(/<!--[\s\S]*?-->/g, '');
  const stack = [rootParent];
  const tagRe = /<\/?([a-zA-Z][a-zA-Z0-9:-]*)(\s[^<>]*?)?\s*(\/?)>/g;
  let lastIdx = 0;

  for (const m of clean.matchAll(tagRe)) {
    const fullTag = m[0];
    const tagName = m[1].toLowerCase();
    const attrPart = m[2] || '';
    const selfClosing = m[3] === '/' || VOID_TAGS.has(tagName);
    const isClosing = fullTag.startsWith('</');

    const textBefore = clean.slice(lastIdx, m.index);
    if (textBefore) {
      const top = stack[stack.length - 1];
      top._childNodes.push({ nodeType: 3, rawHtml: textBefore });
      top._textContent += unescapeAttr(textBefore);
      if (top.tagName === 'TEXTAREA') {
        top.value = top._textContent;
      }
    }
    lastIdx = m.index + fullTag.length;

    if (isClosing) {
      for (let s = stack.length - 1; s >= 1; s--) {
        if (stack[s].tagName.toLowerCase() === tagName) {
          stack.length = s;
          break;
        }
      }
      continue;
    }

    const el = createTypedElement(tagName);
    parseAttributesOntoElement(attrPart, el);
    stack[stack.length - 1].appendChild(el);
    if (!selfClosing) {
      stack.push(el);
    }
  }

  const trailing = clean.slice(lastIdx);
  if (trailing) {
    stack[stack.length - 1]._childNodes.push({ nodeType: 3, rawHtml: trailing });
    stack[stack.length - 1]._textContent += unescapeAttr(trailing);
  }
}

class MiniFormData {
  constructor(formEl) {
    this._entries = [];
    if (formEl && typeof formEl.querySelectorAll === 'function') {
      for (const el of formEl.querySelectorAll('input, select, textarea')) {
        const name = el.name || el.getAttribute('name');
        if (!name || el.disabled) continue;
        if (el.tagName === 'INPUT' && (el.type === 'checkbox' || el.type === 'radio')) {
          if (el.checked) this._entries.push([name, el.value || 'on']);
        } else if (el.tagName === 'SELECT' && !el.value) {
          const opts = el.querySelectorAll('option');
          const selOpt = opts.find((o) => o.hasAttribute('selected')) || opts[0];
          this._entries.push([name, selOpt ? selOpt.value || selOpt.getAttribute('value') || '' : '']);
        } else {
          this._entries.push([name, el.value ?? '']);
        }
      }
    }
  }

  has(name) {
    return this._entries.some(([k]) => k === name);
  }

  get(name) {
    const hit = this._entries.find(([k]) => k === name);
    return hit ? hit[1] : null;
  }

  getAll(name) {
    return this._entries.filter(([k]) => k === name).map(([, v]) => v);
  }
}

class MiniStorage {
  constructor() {
    this._map = new Map();
  }

  getItem(k) {
    return this._map.has(k) ? this._map.get(k) : null;
  }

  setItem(k, v) {
    this._map.set(String(k), String(v));
  }

  removeItem(k) {
    this._map.delete(String(k));
  }

  clear() {
    this._map.clear();
  }
}

const capturedPrintWindows = [];

export function getCapturedPrintWindows() {
  return capturedPrintWindows;
}

export function clearCapturedPrintWindows() {
  capturedPrintWindows.length = 0;
}

export function installDomTestHarness() {
  const body = createTypedElement('BODY');
  const winListeners = new Map();
  const docListeners = new Map();
  const localStore = new MiniStorage();
  const sessionStore = new MiniStorage();

  const docObj = {
    body,
    title: 'VIH Indholdsplan Test',
    visibilityState: 'visible',
    activeElement: body,
    createElement: (tag) => createTypedElement(tag),
    getElementById: (id) => body.querySelector(`#${id}`),
    querySelector: (sel) => body.querySelector(sel),
    querySelectorAll: (sel) => body.querySelectorAll(sel),
    execCommand: () => true,
    addEventListener: (type, fn) => {
      const list = docListeners.get(type) || [];
      list.push(fn);
      docListeners.set(type, list);
    },
    removeEventListener: (type, fn) => {
      const list = docListeners.get(type) || [];
      docListeners.set(
        type,
        list.filter((f) => f !== fn)
      );
    },
    dispatchEvent: (ev) => {
      const list = docListeners.get(ev.type) || [];
      for (const fn of [...list]) fn(ev);
      return true;
    }
  };

  const winObj = {
    document: docObj,
    location: {
      origin: 'https://indholdsplan.vih.dk',
      pathname: '/',
      hash: '',
      reload() {}
    },
    history: {
      replaceState(_st, _title, url) {
        if (typeof url === 'string' && url.includes('#')) {
          winObj.location.hash = url.slice(url.indexOf('#'));
        }
      }
    },
    innerWidth: 1440,
    innerHeight: 900,
    scrollY: 0,
    scrollTo() {},
    print() {},
    fetch: localPublicFetch,
    open() {
      const chunks = [];
      const mockWin = {
        closed: false,
        focus() {},
        print() {},
        close() {
          this.closed = true;
        },
        document: {
          write(str) {
            chunks.push(String(str ?? ''));
          },
          close() {
            mockWin.html = chunks.join('');
          }
        },
        html: ''
      };
      capturedPrintWindows.push(mockWin);
      return mockWin;
    },
    addEventListener: (type, fn) => {
      const list = winListeners.get(type) || [];
      list.push(fn);
      winListeners.set(type, list);
    },
    removeEventListener: (type, fn) => {
      const list = winListeners.get(type) || [];
      winListeners.set(
        type,
        list.filter((f) => f !== fn)
      );
    },
    dispatchEvent: (ev) => {
      const list = winListeners.get(ev.type) || [];
      for (const fn of [...list]) fn(ev);
      return true;
    }
  };

  Object.assign(globalThis, {
    window: winObj,
    document: docObj,
    localStorage: localStore,
    sessionStorage: sessionStore,
    Element: MiniElement,
    HTMLElement: MiniElement,
    HTMLInputElement: MiniInputElement,
    HTMLSelectElement: MiniSelectElement,
    HTMLTextAreaElement: MiniTextAreaElement,
    HTMLButtonElement: MiniButtonElement,
    HTMLDetailsElement: MiniDetailsElement,
    HTMLFormElement: MiniFormElement,
    HTMLAnchorElement: MiniAnchorElement,
    Event: MiniEvent,
    CustomEvent: MiniCustomEvent,
    FormData: MiniFormData,
    CSS: {
      escape: (s) => String(s ?? '').replace(/([^\w-])/g, '\\$1')
    },
    confirm: () => true,
    prompt: (_msg, defVal = '') => defVal || 'Testværdi',
    alert: () => {},
    fetch: localPublicFetch,
    requestAnimationFrame: (cb) => setTimeout(() => cb(Date.now()), 0),
    cancelAnimationFrame: (id) => clearTimeout(id)
  });

  if (!globalThis.navigator) {
    Object.defineProperty(globalThis, 'navigator', {
      value: { onLine: true, clipboard: { writeText: async () => {} } },
      configurable: true
    });
  } else if (!globalThis.navigator.clipboard) {
    Object.defineProperty(globalThis.navigator, 'clipboard', {
      value: { writeText: async () => {} },
      configurable: true
    });
  }

  return { window: winObj, document: docObj };
}

export function createTestContainer(id = 'app-content') {
  const existing = globalThis.document.getElementById(id);
  if (existing) {
    existing.innerHTML = '';
    return existing;
  }
  const el = globalThis.document.createElement('div');
  el.id = id;
  globalThis.document.body.appendChild(el);
  return el;
}

function serializeOuterHtml(el) {
  const tag = el.tagName.toLowerCase();
  let attrs = '';
  for (const [k, v] of el._attrs.entries()) {
    const esc = String(v ?? '')
      .replace(/&/g, '&amp;')
      .replace(/"/g, '&quot;');
    attrs += ` ${k}="${esc}"`;
  }
  if (VOID_TAGS.has(tag)) return `<${tag}${attrs} />`;
  return `<${tag}${attrs}>${el.innerHTML}</${tag}>`;
}

function serializeChildrenHtml(parent) {
  return parent._childNodes.map((n) => (n.nodeType === 3 ? n.rawHtml : serializeOuterHtml(n))).join('');
}
