const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../server');
const { computeTotals, validateInvoice, deriveStatus } = require('../src/billing');

let server, base;
const json = (url, method = 'GET', body) => fetch(base + url, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
const sample = (o = {}) => ({ currency: 'USD', client: { name: 'Acme LLC', email: 'pay@acme.uz' }, items: [{ description: 'Design', quantity: 2, unitPrice: 150, taxRate: 12 }, { description: 'Hosting', quantity: 1, unitPrice: 100 }], ...o });

test.before(async () => { server = createApp().listen(0); await new Promise(r => server.once('listening', r)); base = `http://127.0.0.1:${server.address().port}`; });
test.after(() => server.close());

test('totals: discount before tax, proportional per line', () => {
  const t = computeTotals(sample({ discount: { type: 'percent', value: 10 } }));
  assert.equal(t.subtotal, 400);
  assert.equal(t.discount, 40);
  assert.equal(t.tax, 32.4); // (300 - 30) * 12%
  assert.equal(t.total, 392.4);
});

test('totals: UZS uses whole units and fixed discount is capped', () => {
  const t = computeTotals({ currency: 'UZS', items: [{ description: 'Kurs', quantity: 3, unitPrice: 333333.6, taxRate: 0 }], discount: { type: 'fixed', value: 5e6 } });
  assert.equal(t.subtotal, 1000001);
  assert.equal(t.discount, 1000001);
  assert.equal(t.total, 0);
});

test('validation catches bad input', () => {
  const errs = validateInvoice({ currency: 'BTC', client: { name: '', email: 'x' }, items: [{ description: '', quantity: 0, unitPrice: -1 }] });
  assert.ok(errs.length >= 5);
  assert.deepEqual(validateInvoice(sample()), []);
});

test('quote endpoint returns totals or 400', async () => {
  const ok = await (await json('/api/quote', 'POST', sample())).json();
  assert.equal(ok.total, 436);
  assert.equal((await json('/api/quote', 'POST', { currency: 'USD' })).status, 400);
});

test('full lifecycle: create → send → partial → paid', async () => {
  const created = await (await json('/api/invoices', 'POST', sample({ dueDate: '2099-01-01' }))).json();
  assert.match(created.number, /^INV-\d{4}-\d+$/);
  assert.equal(created.status, 'draft');
  assert.equal((await json(`/api/invoices/${created.id}/payments`, 'POST', { amount: 10 })).status, 409);
  await json(`/api/invoices/${created.id}/status`, 'POST', { status: 'sent' });
  const partial = await (await json(`/api/invoices/${created.id}/payments`, 'POST', { amount: 200, method: 'click' })).json();
  assert.equal(partial.status, 'partial');
  assert.equal(partial.balanceDue, 236);
  assert.equal((await json(`/api/invoices/${created.id}/payments`, 'POST', { amount: 999 })).status, 400);
  const paid = await (await json(`/api/invoices/${created.id}/payments`, 'POST', { amount: 236 })).json();
  assert.equal(paid.status, 'paid');
  assert.equal((await json(`/api/invoices/${created.id}`, 'PUT', sample())).status, 409);
});

test('overdue detection and dashboard aggregation', async () => {
  const inv = await (await json('/api/invoices', 'POST', sample({ currency: 'UZS', dueDate: '2020-01-01', status: 'sent', items: [{ description: 'Audit', quantity: 1, unitPrice: 2000000 }] }))).json();
  assert.equal(inv.status, 'overdue');
  const d = await (await json('/api/dashboard')).json();
  assert.equal(d.byCurrency.UZS.overdue, 2000000);
  assert.ok(d.byCurrency.USD.collected >= 436);
  assert.equal(deriveStatus({ status: 'void' }), 'void');
});

test('search, csv export and draft deletion rules', async () => {
  const draft = await (await json('/api/invoices', 'POST', sample({ client: { name: 'Zebra Studio' } }))).json();
  const found = await (await json('/api/invoices?q=zebra')).json();
  assert.equal(found.count, 1);
  const csv = await fetch(`${base}/api/invoices/${draft.id}/csv`);
  assert.match(csv.headers.get('content-type'), /text\/csv/);
  assert.match(await csv.text(), /"Total USD"/);
  assert.equal((await json(`/api/invoices/${draft.id}`, 'DELETE')).status, 204);
  assert.equal((await json(`/api/invoices/${draft.id}`)).status, 404);
});
