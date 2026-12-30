const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { JSDOM } = require('jsdom');
const messages = require('../_locales/en/messages.json');

const readPopupFile = (name) => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');
const nextTurn = () => new Promise((resolve) => setImmediate(resolve));

function tab(id, properties = {}) {
  return {
    id,
    title: 'Tab ' + id,
    url: 'https://example.test/' + id,
    windowId: 1,
    cookieStoreId: 'firefox-default',
    ...properties,
  };
}

async function openPopup(t, tabs) {
  const { window } = new JSDOM(readPopupFile('tabreaper.html'), { runScripts: 'outside-only' });
  t.after(() => window.close());
  const removed = [];
  const moved = [];
  window.browser = {
    i18n: {
      getMessage: (key, title) => messages[key]?.message.replace('$TAB$', () => title) ?? '',
    },
    storage: {
      local: { get: async (defaults) => defaults, set: async () => {} },
    },
    tabs: {
      query: async ({ active }) => tabs.filter((tab) => !active || tab.active),
      remove: async (ids) => removed.push(Array.isArray(ids) ? Array.from(ids) : ids),
      move: async (ids) => moved.push(Array.from(ids)),
      onUpdated: { addListener: () => {} },
    },
  };
  window.punycode = { toUnicode: (domain) => domain };
  window.eval(readPopupFile('util.js'));
  window.eval(readPopupFile('tabreaper.js'));
  await nextTurn();

  const find = (selector) => window.document.querySelector(selector);
  return {
    window,
    find,
    checks: () => Array.from(window.document.querySelectorAll('#summary-table input[type="checkbox"]')),
    matching: find('#matching-url'),
    close: find('#close-button'),
    removed,
    moved,
    async refresh() {
      window.update_summary_immediate();
      await nextTurn();
    },
  };
}

test('bulk close still closes all unmarked matches and respects pinned and current tabs', async (t) => {
  const popup = await openPopup(t, [tab(1, { active: true }), tab(2, { pinned: true }), tab(3), tab(4)]);
  popup.matching.value = 'example.test';
  await popup.refresh();

  assert.deepEqual(popup.checks().map((input) => input.checked), [false, false]);
  popup.close.click();
  await nextTurn();
  assert.deepEqual(popup.removed, [[3, 4]]);
});

test('a kept tab stays checked after refresh and is skipped by bulk close', async (t) => {
  const tabs = [tab(1), tab(2, { title: 'Tab 1' })];
  const popup = await openPopup(t, tabs);
  popup.matching.value = 'example.test';
  await popup.refresh();
  assert.match(popup.checks()[0].getAttribute('aria-label'), /Tab 1/);
  popup.checks()[0].click();

  tabs.reverse();
  await popup.refresh();
  assert.deepEqual(popup.checks().map((input) => input.checked), [false, true]);
  popup.matching.dispatchEvent(new popup.window.KeyboardEvent('keyup', { key: 'Enter' }));
  await nextTurn();
  assert.deepEqual(popup.removed, [[2]]);
});

test('all-kept matches disable bulk close while remaining available to gather', async (t) => {
  const popup = await openPopup(t, [tab(1), tab(2)]);
  popup.matching.value = 'example.test';
  await popup.refresh();
  for (const input of popup.checks()) input.click();

  assert.equal(popup.close.disabled, true);
  popup.close.click();
  await nextTurn();
  assert.deepEqual(popup.removed, []);
  popup.checks()[0].click();
  assert.equal(popup.close.disabled, false);
  popup.checks()[0].click();
  popup.find('#gather-to-end-button').click();
  await nextTurn();
  assert.deepEqual(popup.moved, [[1, 2]]);
});

test('a fresh match with only kept tabs sends no remove call', async (t) => {
  const tabs = [tab(1), tab(2)];
  const popup = await openPopup(t, tabs);
  popup.matching.value = 'example.test';
  await popup.refresh();
  popup.checks()[0].click();
  tabs.pop();

  popup.close.click();
  await nextTurn();
  assert.deepEqual(popup.removed, []);
  assert.equal(popup.matching.value, 'example.test');
});

test('duplicate mode honors keep for bulk closing and allows an explicit row close', async (t) => {
  const url = 'https://example.test/article';
  const popup = await openPopup(t, [tab(1, { url }), tab(2, { url }), tab(3, { url })]);
  popup.find('#duplicates-form-tab').click();
  await nextTurn();
  popup.checks()[0].click();

  popup.close.click();
  await nextTurn();
  popup.find('.summary-close').click();
  await nextTurn();
  assert.deepEqual(popup.removed, [[3], 2]);
});
