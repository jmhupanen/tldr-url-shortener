import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server-core';
import { chromium } from 'playwright';
import { createApp } from '../app.mjs';
import Url from '../models/Url.mjs';

let db;
before(async () => {
  db = await MongoMemoryServer.create();
  await mongoose.connect(db.getUri());
  await Url.init();
});

after(async () => {
  await mongoose.disconnect();
  await db?.stop();
});

async function serve(t, options = {}) {
  const app = createApp({ shortcuts: '', ...options });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

async function shorten(base, origUrl, status = 200) {
  const response = await fetch(`${base}/api/shorten`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ origUrl })
  });
  assert.equal(response.status, status);
  return response.json();
}

async function redirect(base, id, destination) {
  const response = await fetch(`${base}/${id}`, { redirect: 'manual' });
  assert.equal(response.status, 302);
  assert.equal(response.headers.get('location'), destination);
  await response.text();
}

test('full indexes protect existing links alongside previous partial indexes', async t => {
  const connection = await mongoose.createConnection(db.getUri('upgrade')).asPromise();
  t.after(() => connection.close());
  const links = connection.collection('urls');
  const legacy = { id: 'old01', url: 'https://example.com/old' };
  await links.insertOne({ ...legacy });
  for (const field of ['id', 'url']) {
    await links.createIndex(
      { [field]: 1 },
      {
        name: `unique_new_${field}`,
        unique: true,
        partialFilterExpression: { indexed: true }
      }
    );
  }

  const model = connection.model('Url', Url.schema);
  await model.init();
  await assert.rejects(links.insertOne({ ...legacy, url: 'https://example.org/' }), {
    code: 11000
  });
  await assert.rejects(links.insertOne({ ...legacy, id: 'new01' }), { code: 11000 });
  assert.deepEqual(await links.findOne({}, { projection: { _id: 0 } }), legacy);
});

test('creation normalizes URLs, returns only public fields and reuses the ID', async t => {
  const base = await serve(t);
  const link = await shorten(base, 'https://example.com');
  const stored = await Url.collection.findOne({ id: link.id });
  assert.ok(stored.date instanceof Date);
  assert.equal(stored.clicks, 0);
  assert.match(link.id, /^[\w-]{5}$/);
  assert.deepEqual(link, { id: link.id, url: 'https://example.com/' });
  assert.deepEqual(await shorten(base, link.url), link);
  await redirect(base, link.id, link.url);
});

test('rejects invalid input and enforces the raw and normalized length limit', async t => {
  const base = await serve(t);
  const limit = 'http://example.com/'.padEnd(2048, 'a');
  assert.equal((await shorten(base, limit)).url, limit);
  for (const value of [
    undefined,
    null,
    false,
    1,
    {},
    ['https://example.com'],
    '',
    'invalid',
    'ftp://example.com',
    'javascript:void(0)',
    `${limit}a`,
    `${limit.slice(0, -1)}é`
  ]) {
    assert.equal(await shorten(base, value, 400), 'Provided URL is invalid');
  }
});

function setFlyApp(t, value) {
  const previous = process.env.FLY_APP_NAME;
  process.env.FLY_APP_NAME = value;
  t.after(() => {
    if (previous === undefined) delete process.env.FLY_APP_NAME;
    else process.env.FLY_APP_NAME = previous;
  });
}

test('local limits ignore proxy headers and keep redirects independent', async t => {
  setFlyApp(t, '');
  const base = await serve(t, { creationLimit: 1, redirectLimit: 1 });
  const link = await shorten(base, 'https://example.com');
  const response = await fetch(`${base}/api/shorten`, {
    method: 'POST',
    headers: { 'Fly-Client-IP': '192.0.2.1', 'X-Forwarded-For': '192.0.2.1' }
  });
  assert.equal(response.status, 429);
  assert.ok(Number(response.headers.get('retry-after')) > 0);
  assert.equal(await response.json(), 'Too many requests');
  await redirect(base, link.id, link.url);
  assert.equal((await fetch(`${base}/unused`, { method: 'HEAD' })).status, 429);
  assert.equal((await fetch(base)).status, 200);
});

test('Fly limits follow the client header and ignore forwarded chains', async t => {
  setFlyApp(t, 'test');
  const base = await serve(t, { creationLimit: 1 });
  async function submit(client, forwarded) {
    const response = await fetch(`${base}/api/shorten`, {
      method: 'POST',
      headers: { 'Fly-Client-IP': client, 'X-Forwarded-For': forwarded }
    });
    return response.status;
  }
  assert.equal(await submit('192.0.2.1', '192.0.2.5'), 400);
  assert.equal(await submit('192.0.2.2', '192.0.2.5'), 400);
  assert.equal(await submit('192.0.2.1', '192.0.2.6'), 429);
  assert.equal(await submit('invalid', '192.0.2.7'), 400);
  assert.equal(await submit('invalid2', '192.0.2.8'), 429);
});

test('parser and database errors return generic JSON', async t => {
  const base = await serve(t);
  const malformed = await fetch(`${base}/api/shorten`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{"origUrl":'
  });
  assert.equal(malformed.status, 400);
  assert.equal(await malformed.json(), 'Invalid request');
  t.mock.method(Url, 'findOne', async () => {
    throw new Error('private database details');
  });
  assert.equal(await shorten(base, 'https://example.com', 500), 'Unable to shorten URL');
  const failure = await fetch(`${base}/error`);
  assert.equal(failure.status, 500);
  assert.equal(await failure.json(), 'Internal server error');
});

test('retries collisions with legacy IDs and never caches misses', async t => {
  const ids = ['aB3_x', 'next1'];
  const base = await serve(t, { generateId: () => ids.shift() });
  const url = 'https://example.com/legacy';
  await Url.collection.insertOne({ id: 'aB3_x', url, origin: 'Private' });
  await redirect(base, 'next1', '/');
  const link = await shorten(base, 'https://example.com/new');
  assert.equal(link.id, 'next1');
  await redirect(base, 'next1', link.url);
  await redirect(base, 'aB3_x', url);
  assert.deepEqual(await shorten(base, url), { id: 'aB3_x', url });
});

test('different URLs competing for one ID both remain reachable', async t => {
  const ids = ['race1', 'race1', 'race2'];
  const base = await serve(t, { generateId: () => ids.shift() });
  const urls = ['https://example.com/first', 'https://example.com/second'];
  const links = await Promise.all(urls.map(url => shorten(base, url)));
  assert.deepEqual(links.map(link => link.id).sort(), ['race1', 'race2']);
  for (const [i, link] of links.entries()) await redirect(base, link.id, urls[i]);
});

test('concurrent submissions store a single normalized link', async t => {
  const base = await serve(t);
  const url = 'https://example.org/';
  const links = await Promise.all(
    Array.from({ length: 12 }, (_, i) => shorten(base, i % 2 ? url : 'https://example.org'))
  );
  assert.equal(new Set(links.map(link => link.id)).size, 1);
  assert.equal(await Url.countDocuments({ url }), 1);
});

test('counts concurrent cached redirects and preserves legacy timestamps', async t => {
  const base = await serve(t);
  const id = 'old02';
  const url = 'https://example.com/clicks';
  const date = '1700000000000';
  await Url.collection.insertOne({ id, url, date });
  assert.equal((await Url.findOne({ id })).date.getTime(), Number(date));
  await redirect(base, id, url);
  const lookup = t.mock.method(Url, 'findOne');
  await Promise.all(Array.from({ length: 10 }, () => redirect(base, id, url)));
  await fetch(`${base}/${id}`, { method: 'HEAD', redirect: 'manual' });
  assert.equal(lookup.mock.callCount(), 0);
  const stored = await Url.collection.findOne({ id });
  assert.equal(stored.clicks, 11);
  assert.equal(stored.date, date);
});

test('rejects malformed shortcut configuration at startup', () => {
  for (const shortcuts of ['{', 'null', '{}', '{"youtube":{"keywords":{}}}']) {
    assert.throws(() => createApp({ shortcuts }), /CUSTOM_KEYWORDS/);
  }
  for (const entry of [
    null,
    {},
    { name: ' ', channelId: 'abc' },
    { name: 'latest', channelId: 5 }
  ]) {
    const shortcuts = JSON.stringify({ youtube: { keywords: [entry] } });
    assert.throws(() => createApp({ shortcuts }), /CUSTOM_KEYWORDS/);
  }
});

test('YouTube shortcuts retry empty results and cache successful videos', async t => {
  const updates = t.mock.method(Url, 'updateOne');
  const items = [[], [{ id: {} }], [{ id: { videoId: 'example' } }]];
  const list = t.mock.fn(async params => {
    assert.equal(params.channelId, 'channel');
    assert.equal(params.type, 'video');
    return { data: { items: items.shift() } };
  });
  const base = await serve(t, {
    shortcuts: JSON.stringify({
      youtube: { keywords: [{ name: 'latest', channelId: 'channel' }] }
    }),
    youtube: { search: { list } }
  });
  await redirect(base, 'latest', '/');
  await redirect(base, 'latest', '/');
  await redirect(base, 'latest', 'https://www.youtube.com/watch?v=example');
  await redirect(base, 'latest', 'https://www.youtube.com/watch?v=example');
  assert.equal(updates.mock.callCount(), 0);
  assert.equal(list.mock.callCount(), 3);
});

test('browser shortens, copies, opens, offers manual copy and recovers from errors', async t => {
  const base = await serve(t);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const context = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'] });
  context.setDefaultTimeout(5000);
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin === base) return route.continue();
    return route.abort();
  });
  const page = await context.newPage();
  await page.goto(base);
  const input = page.locator('#urlInput');
  const link = page.locator('#shortLink');
  const copy = page.locator('#copyButton');
  const submit = page.locator('#submitButton');
  const liveStatus = page.locator('#status[aria-live="polite"]');
  const feedback = page.locator('#urlValidationFeedback[aria-live="assertive"]');
  const label = await submit.textContent();
  const pending = Promise.withResolvers();
  let requests = 0;
  page.on('request', request => {
    if (request.url() === `${base}/api/shorten`) requests++;
  });
  await page.route('**/api/shorten', route => pending.resolve(route), { times: 1 });
  await input.fill('https://example.com');
  await submit.click();
  const route = await pending.promise;
  assert.equal(await submit.isDisabled(), true);
  assert.equal(await input.isEditable(), false);
  assert.match(await submit.textContent(), /Shortening/);
  assert.match(await liveStatus.textContent(), /Shortening/);
  await page.locator('form').evaluate(form => form.requestSubmit());
  await route.continue();
  await link.waitFor();
  assert.equal(requests, 1);
  assert.equal(await submit.textContent(), label);
  assert.equal(await input.isEditable(), true);
  const short = await link.innerText();
  assert.ok((await liveStatus.textContent()).includes(short));
  assert.ok(short.startsWith(`${base}/`));
  await copy.click();
  await page.getByText('Copied!').waitFor();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), short);
  // Chromium follows server redirects past Playwright's request interception.
  // Show the actual Location in the popup without contacting the public site.
  await context.route(short, async route => {
    const response = await route.fetch({ maxRedirects: 0 });
    await route.fulfill({
      contentType: 'text/plain',
      body: `${response.status()} ${response.headers().location}`
    });
  });
  const popup = page.waitForEvent('popup');
  await link.click();
  const destination = await popup;
  assert.equal(destination.url(), short);
  assert.equal(await destination.locator('body').innerText(), '302 https://example.com/');
  await destination.close();

  await page.evaluate(() => {
    navigator.clipboard.writeText = async () => {
      throw new Error('Denied');
    };
  });
  await copy.click();
  await page.getByText(/Copy the selected link/).waitFor();
  assert.equal(await page.evaluate(() => window.getSelection().toString()), short);
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', { value: undefined });
    document.getElementById('copyHelp').textContent = '';
  });
  await copy.click();
  await page.getByText(/Copy the selected link/).waitFor();
  const limit = 'https://example.com/'.padEnd(2048, 'a');
  for (const invalid of ['ftp://example.com', `${limit}a`, `${limit.slice(0, -1)}\u00e9`]) {
    await input.fill(invalid);
    await input.press('Enter');
    await page.getByText(/Enter an HTTP/).waitFor();
  }
  assert.equal(await link.isVisible(), false);
  await input.fill('https://example.com');
  for (const [status, message] of [
    [200, /Could not shorten/],
    [400, /Enter an HTTP/],
    [503, /Could not shorten/],
    [429, /Too many/],
    [0, /Network error/]
  ]) {
    await page.route(
      '**/api/shorten',
      route => (status ? route.fulfill({ status, body: 'Unavailable' }) : route.abort()),
      { times: 1 }
    );
    await input.press('Enter');
    await feedback.filter({ hasText: message }).waitFor();
    assert.equal(await input.getAttribute('aria-invalid'), status === 400 ? 'true' : null);
    assert.equal(await submit.isEnabled(), true);
    assert.equal(await submit.textContent(), label);
    assert.equal(await input.isEditable(), true);
    assert.equal(await link.isVisible(), false);
  }
  await input.press('Enter');
  await link.waitFor();
});
