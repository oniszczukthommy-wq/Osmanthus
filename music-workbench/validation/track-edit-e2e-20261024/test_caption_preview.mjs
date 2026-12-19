import test from 'node:test';
import assert from 'node:assert/strict';
import './score-captions.js';

// Exercise the real editor's overlay lifecycle without a browser or a running server.
const noop = () => {};
const nodes = new Map();
function find(id) {
  if (!nodes.has(id)) nodes.set(id, {
    children: [], classList: { toggle: noop }, querySelector: () => null,
    replaceChildren: noop, removeAttribute: noop,
    replaceWith: (image) => nodes.set('captionOverlay', image),
  });
  return nodes.get(id);
}
globalThis.window = globalThis;
globalThis.document = { getElementById: find };
globalThis.Image = class { async decode() {} };
await import('./caption-editor.js');

test('clearing the caption track while paused hides the previous preview immediately', async () => {
  const captions = { burn: true, rows: [{ start: 0, end: 1, text: '首句' }] };
  const state = {
    project: { revision: 1, config: { captions }, meta: { has_audio: true } },
    draft: { captions }, cloudCaps: {},
  };
  const editor = window.createCaptionEditor({
    get: () => state, movie: { paused: true, currentTime: .5 }, base: () => '/test',
  });
  editor.paint(.5);
  await new Promise(setImmediate);
  assert.equal(find('captionOverlay').hidden, false);
  assert.equal(find('captionOverlay').alt, '首句');
  state.draft = {};
  editor.load(false);
  assert.equal(find('captionOverlay').hidden, true);
  editor.paint(.6);
  assert.equal(find('captionOverlay').hidden, true);
});
