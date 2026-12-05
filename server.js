const express = require('express');
const path = require('path');
const crypto = require('crypto');
const { CURRENCIES, validateInvoice, computeTotals, deriveStatus, balanceDue, toMinor } = require('./src/billing');
const { createStore } = require('./src/store');

function createApp({ dataFile } = {}) {
  const store = createStore(dataFile);
  const app = express();
  app.use(express.json({ limit: '200kb' }));
  app.use(express.static(path.join(__dirname, 'public')));

  const view = inv => ({ ...inv, status: deriveStatus(inv), balanceDue: balanceDue(inv) });
  const clean = s => (typeof s === 'string' ? s.trim().slice(0, 200) : undefined);

  function build(body, existing) {
    const totals = computeTotals(body);
    return {
      id: existing ? existing.id : crypto.randomUUID(),
      number: existing ? existing.number : store.nextNumber(),
      currency: body.currency,
      issuer: { name: clean(body.issuer?.name) || 'My Studio', email: clean(body.issuer?.email), address: clean(body.issuer?.address) },
      client: { name: clean(body.client.name), email: clean(body.client.email), address: clean(body.client.address) },
      issueDate: body.issueDate || new Date().toISOString().slice(0, 10),
      dueDate: body.dueDate || null,
      notes: clean(body.notes) || '',
      discount: body.discount || null,
      items: body.items,
      totals,
      status: existing ? existing.status : (body.status === 'sent' ? 'sent' : 'draft'),
      payments: existing ? existing.payments : [],
      createdAt: existing ? existing.createdAt : new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };
  }

  app.get('/api/health', (req, res) => res.json({ status: 'ok', service: 'invoice-forge-studio', invoices: store.all().length, uptime: Math.floor(process.uptime()) }));
  app.get('/api/currencies', (req, res) => res.json({ currencies: Object.values(CURRENCIES) }));

  app.post('/api/quote', (req, res) => {
    const errors = validateInvoice(req.body);
    if (errors.length) return res.status(400).json({ errors });
    res.json(computeTotals(req.body));
  });

  app.get('/api/invoices', (req, res) => {
    const { status, q } = req.query;
    let list = store.all().map(view);
    if (status) list = list.filter(i => i.status === status);
    if (q) { const s = String(q).toLowerCase(); list = list.filter(i => i.number.toLowerCase().includes(s) || i.client.name.toLowerCase().includes(s)); }
    list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    res.json({ count: list.length, invoices: list });
  });

  app.get('/api/invoices/:id', (req, res) => {
    const inv = store.get(req.params.id);
    if (!inv) return res.status(404).json({ error: 'Invoice not found' });
    res.json(view(inv));
  });

  app.post('/api/invoices', (req, res) => {
    const errors = validateInvoice(req.body);
    if (errors.length) return res.status(400).json({ errors });
    res.status(201).json(view(store.insert(build(req.body))));
  });

  app.put('/api/invoices/:id', (req, res) => {
    const inv = store.get(req.params.id);
    if (!inv) return res.status(404).json({ error: 'Invoice not found' });
    if (inv.payments.length) return res.status(409).json({ error: 'Invoices with payments cannot be edited' });
    const errors = validateInvoice(req.body);
    if (errors.length) return res.status(400).json({ errors });
    res.json(view(store.update(inv.id, build(req.body, inv))));
  });

  app.post('/api/invoices/:id/status', (req, res) => {
    const inv = store.get(req.params.id);
    if (!inv) return res.status(404).json({ error: 'Invoice not found' });
    const { status } = req.body || {};
    if (!['draft', 'sent', 'void'].includes(status)) return res.status(400).json({ error: 'status must be draft, sent or void' });
    if (status === 'draft' && inv.payments.length) return res.status(409).json({ error: 'Paid invoices cannot return to draft' });
    res.json(view(store.update(inv.id, { status, updatedAt: new Date().toISOString() })));
  });

  app.post('/api/invoices/:id/payments', (req, res) => {
    const inv = store.get(req.params.id);
    if (!inv) return res.status(404).json({ error: 'Invoice not found' });
    if (['draft', 'void'].includes(inv.status)) return res.status(409).json({ error: 'Send the invoice before recording payments' });
    const { amount, method = 'bank', note } = req.body || {};
    if (typeof amount !== 'number' || amount <= 0) return res.status(400).json({ error: 'amount must be > 0' });
    if (toMinor(amount, inv.currency) > toMinor(balanceDue(inv), inv.currency)) return res.status(400).json({ error: 'amount exceeds balance due' });
    const payment = { id: crypto.randomUUID(), amount, method: ['bank', 'card', 'cash', 'click', 'payme'].includes(method) ? method : 'bank', note: clean(note), date: new Date().toISOString() };
    res.status(201).json(view(store.update(inv.id, { payments: [...inv.payments, payment], updatedAt: new Date().toISOString() })));
  });

  app.delete('/api/invoices/:id', (req, res) => {
    const inv = store.get(req.params.id);
    if (!inv) return res.status(404).json({ error: 'Invoice not found' });
    if (inv.status !== 'draft') return res.status(409).json({ error: 'Only drafts can be deleted; void it instead' });
    store.remove(inv.id);
    res.status(204).end();
  });

  app.get('/api/dashboard', (req, res) => {
    const list = store.all().map(view);
    const byCurrency = {};
    for (const i of list) {
      if (i.status === 'void' || i.status === 'draft') continue;
      const c = (byCurrency[i.currency] ||= { invoiced: 0, collected: 0, outstanding: 0, overdue: 0 });
      c.invoiced += i.totals.total;
      c.collected += i.totals.total - i.balanceDue;
      c.outstanding += i.balanceDue;
      if (i.status === 'overdue') c.overdue += i.balanceDue;
    }
    const counts = {};
    list.forEach(i => counts[i.status] = (counts[i.status] || 0) + 1);
    const clients = {};
    list.filter(i => i.status !== 'void').forEach(i => clients[i.client.name] = (clients[i.client.name] || 0) + 1);
    res.json({ byCurrency, counts, topClients: Object.entries(clients).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([name, invoices]) => ({ name, invoices })) });
  });

  app.get('/api/invoices/:id/csv', (req, res) => {
    const inv = store.get(req.params.id);
    if (!inv) return res.status(404).json({ error: 'Invoice not found' });
    const esc = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const rows = [['Description', 'Qty', 'Unit price', 'Tax %', 'Line total'], ...inv.totals.lines.map(l => [l.description, l.quantity, l.unitPrice, l.taxRate, l.lineTotal]),
      [], ['Subtotal', '', '', '', inv.totals.subtotal], ['Discount', '', '', '', inv.totals.discount], ['Tax', '', '', '', inv.totals.tax], ['Total ' + inv.currency, '', '', '', inv.totals.total]];
    res.type('text/csv').attachment(`${inv.number}.csv`).send(rows.map(r => r.map(esc).join(',')).join('\n'));
  });

  return app;
}

if (require.main === module) {
  const PORT = process.env.PORT || 3000;
  createApp({ dataFile: process.env.DATA_FILE || path.join(__dirname, 'data', 'db.json') })
    .listen(PORT, () => console.log(`Invoice Forge Studio running at http://localhost:${PORT}`));
}
module.exports = { createApp };
