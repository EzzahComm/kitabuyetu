import { test } from 'node:test';
import assert from 'node:assert/strict';
import { configureNavigation, configureEditorialMotion } from '../public/site.mjs';

const node = (attrs = {}) => ({
  attrs: {...attrs}, handlers: {}, dataset: {}, classList: {toggle() {}, add() {}},
  getAttribute(k) { return this.attrs[k]; },
  setAttribute(k,v) { this.attrs[k] = v; },
  removeAttribute(k) { delete this.attrs[k]; },
  addEventListener(k, fn) { this.handlers[k] = fn; },
  focus() { document.activeElement = this; },
  getBoundingClientRect() { return {top: 0, bottom: 100}; }
});
test('mobile navigation opens, closes, restores focus and follows responsive viewport', () => {
  const toggle = node({'aria-expanded':'false'}), anchor = node({href:'#contact'}), target = node();
  const nav = Object.assign(node(), { querySelectorAll: () => [anchor], contains: n => n === anchor });
  const header = Object.assign(node(), {querySelector: () => toggle, getBoundingClientRect: () => ({bottom: 20})});
  const mobile = {matches: true, addEventListener(_, fn) {this.change = fn;}};
  globalThis.document = {querySelector: () => header, getElementById: id => ({'main-navigation':nav,contact:target})[id]};
  globalThis.window = {matchMedia: () => mobile, scrollY: 0, addEventListener() {}, requestAnimationFrame() {}};
  try {
    configureNavigation();
    assert.equal(nav.hidden,true);
    assert.equal(toggle.hidden,false);
    assert.equal(anchor.attrs['aria-current'],'location');
    toggle.handlers.click();
    assert.equal(nav.hidden,false);
    assert.equal(toggle.attrs['aria-expanded'],'true');
    header.handlers.keydown({key:'Escape'});
    assert.equal(nav.hidden,true);
    assert.equal(document.activeElement,toggle);
    toggle.handlers.click();
    anchor.handlers.click();
    assert.equal(nav.hidden,true);
    assert.equal(document.activeElement,target);
    mobile.matches=false; mobile.change();
    assert.equal(nav.hidden,false);
    assert.equal(toggle.hidden,true);
  } finally { delete globalThis.document; delete globalThis.window; }
});
test('reduced-motion never registers reveal observers; other visitors receive a single non-hiding reveal', () => {
  let callbacks = 0, observed = [], removed = [], added = [];
  const section = {classList:{add: name => added.push(name)}};
  let trigger;
  const IO = class { constructor(fn) {callbacks++;trigger=fn;} observe(n){observed.push(n);} unobserve(n){removed.push(n);} };
  globalThis.document = {querySelectorAll: () => [section]};
  globalThis.window = {IntersectionObserver:IO,matchMedia: () => ({matches:true})};
  try {
    configureEditorialMotion();
    assert.equal(callbacks,0);
    window.matchMedia = () => ({matches:false});
    configureEditorialMotion();
    assert.deepEqual(observed,[section]);
    trigger([{isIntersecting:false,target:section}]);
    assert.deepEqual(added,[]);
    trigger([{isIntersecting:true,target:section}]);
    assert.deepEqual(added,['reveal-in']);
    assert.deepEqual(removed,[section]);
  } finally {delete globalThis.document;delete globalThis.window;}
});
