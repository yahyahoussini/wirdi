// A very small stand-in for a browser page, enough for the dashboard's own code to run in Node:
// elements that hold children, attributes and listeners. It draws nothing, so it cannot tell how a
// page looks. It can tell what a page says, and that the code that builds it does not break.
export class Node {}

class Text extends Node {
  constructor(text) {
    super();
    this.textContent = String(text);
  }
}

export class Element extends Node {
  constructor(tag) {
    super();
    this.tagName = tag;
    this.children = [];
    this.attributes = {};
    this.listeners = {};
    this.style = {};
    this.parent = null;
    this.className = '';
    this.hidden = false;
    this.disabled = false;
    this.value = '';
    this.href = '';
    // A page that is laid out has sizes; the charts ask for them before they draw.
    this.clientWidth = 640;
    this.offsetWidth = 80;
    this.offsetHeight = 30;
    this.classList = {
      add: (name) => { if (!this.className.split(' ').includes(name)) this.className = `${this.className} ${name}`.trim(); },
      remove: (name) => { this.className = this.className.split(' ').filter((part) => part !== name).join(' '); },
    };
  }

  get textContent() {
    return this.children.map((kid) => kid.textContent).join('');
  }

  set textContent(text) {
    this.replaceChildren(String(text));
  }

  append(...kids) {
    for (const kid of kids) {
      const node = kid instanceof Node ? kid : new Text(kid);
      if (node.parent) node.remove();
      node.parent = this;
      this.children.push(node);
    }
  }

  replaceChildren(...kids) {
    for (const kid of this.children) kid.parent = null;
    this.children = [];
    this.append(...kids);
  }

  replaceWith(node) {
    const i = this.parent.children.indexOf(this);
    node.parent = this.parent;
    this.parent.children[i] = node;
    this.parent = null;
  }

  remove() {
    if (!this.parent) return;
    this.parent.children = this.parent.children.filter((kid) => kid !== this);
    this.parent = null;
  }

  setAttribute(name, value) {
    this.attributes[name] = String(value);
    // On a real page the class attribute and className are one thing.
    if (name === 'class') this.className = String(value);
  }

  addEventListener(type, fn) {
    (this.listeners[type] ??= []).push(fn);
  }

  /** Every element under this one that passes `test`, in page order. */
  all(test) {
    const out = [];
    for (const kid of this.children) {
      if (!(kid instanceof Element)) continue;
      if (test(kid)) out.push(kid);
      out.push(...kid.all(test));
    }
    return out;
  }

  /** Only tag names are asked for by the dashboard. */
  querySelector(tag) {
    return this.all((el) => el.tagName === tag)[0] || null;
  }

  focus() {}

  matches() {
    return false;
  }

  showModal() {}

  /** As on a real page: closing a dialog tells its listeners, and the dashboard then takes it off the page. */
  close() {
    for (const fn of this.listeners.close || []) fn();
  }
}

/**
 * Puts a page in place of the browser's (document, window, location, fetch) and gives what a test
 * needs to look at it. `fetch` is the test's own: it decides where the dashboard's calls go.
 * `restore()` takes everything away again.
 */
export function fakePage(fetch) {
  const names = ['document', 'window', 'location', 'Node', 'ResizeObserver', 'fetch'];
  const before = names.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]);
  const root = new Element('div');
  const windowListeners = {};
  const page = {
    document: { getElementById: () => root, createElement: (tag) => new Element(tag), createElementNS: (ns, tag) => new Element(tag), body: new Element('body'), title: '' },
    window: { addEventListener: (type, fn) => (windowListeners[type] ??= []).push(fn) },
    location: { hash: '' },
    Node,
    // Tells the size once, at the start, as a browser does when the chart lands on the page.
    ResizeObserver: class {
      constructor(fn) {
        this.fn = fn;
      }

      observe() {
        this.fn();
      }
    },
    fetch,
  };
  for (const name of names) Object.defineProperty(globalThis, name, { value: page[name], configurable: true, writable: true });

  return {
    root,
    document: page.document,
    /** Goes to another screen of the dashboard, as a press on a link would. */
    go(hash) {
      page.location.hash = hash;
      for (const fn of windowListeners.hashchange || []) fn();
    },
    restore() {
      for (const [name, was] of before) {
        if (was) Object.defineProperty(globalThis, name, was);
        else delete globalThis[name];
      }
    },
  };
}
