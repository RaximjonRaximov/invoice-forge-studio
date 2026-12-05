// Invoice Forge Studio - frontend
(() => {
  'use strict';
  const $ = s => document.querySelector(s);
  const $$ = s => [...document.querySelectorAll(s)];
  const form = $('#form');
  let CUR = {}, editing = null, quoteTimer;

  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = (n, c) => {
    const cur = CUR[c] || { decimals: 2, symbol: c };
    const s = Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: cur.decimals, maximumFractionDigits: cur.decimals }).replace(/,/g, c === 'UZS' ? ' ' : ',');
    return c === 'UZS' ? `${s} so'm` : `${cur.symbol}${s}`;
  };
  const toast = m => { const t = $('#toast'); t.textContent = m; t.classList.add('show'); setTimeout(() => t.classList.remove('show'), 2200); };
  const api = async (url, opts = {}) => {
    const r = await fetch(url, { headers: { 'Content-Type': 'application/json' }, ...opts, body: opts.body ? JSON.stringify(opts.body) : undefined });
    const data = r.status === 204 ? {} : await r.json();
    if (!r.ok) throw Object.assign(new Error(data.error || (data.errors || []).join('\n')), { data });
    return data;
  };

  // ---------- Navigation ----------
  function show(view) {
    $$('.view').forEach(v => v.classList.toggle('active', v.id === 'view-' + view));
    $$('.nav').forEach(n => n.classList.toggle('active', n.dataset.view === view));
    if (view === 'dashboard') loadDashboard();
    if (view === 'invoices') loadInvoices();
  }
  $$('[data-view]').forEach(b => b.onclick = () => { if (b.dataset.view === 'builder') openBuilder(); else show(b.dataset.view); });
  $$('[data-go]').forEach(b => b.onclick = () => openBuilder());

  // ---------- Dashboard ----------
  const COLORS = { draft: '#b5ad99', sent: '#5b8fc7', partial: '#e0a24a', paid: '#2f5d50', overdue: '#b3412f', void: '#ccc' };
  async function loadDashboard() {
    const d = await api('/api/dashboard');
    const curs = Object.keys(d.byCurrency);
    $('#kpis').innerHTML = curs.length ? curs.flatMap(c => {
      const x = d.byCurrency[c];
      const rate = x.invoiced ? Math.round(x.collected / x.invoiced * 100) : 0;
      return [
        `<div class="kpi"><div class="label">Invoiced · ${c}</div><div class="value">${money(x.invoiced, c)}</div><div class="sub">${rate}% collected</div></div>`,
        `<div class="kpi"><div class="label">Outstanding · ${c}</div><div class="value">${money(x.outstanding, c)}</div><div class="sub">Collected ${money(x.collected, c)}</div></div>`,
        `<div class="kpi ${x.overdue ? 'warn' : ''}"><div class="label">Overdue · ${c}</div><div class="value">${money(x.overdue, c)}</div><div class="sub">${x.overdue ? 'Follow up today' : 'All on time'}</div></div>`
      ];
    }).join('') : `<div class="kpi"><div class="label">Welcome 👋</div><div class="value">No sent invoices yet</div><div class="sub">Create your first invoice to see revenue here.</div></div>`;
    const total = Object.values(d.counts).reduce((a, b) => a + b, 0) || 1;
    $('#status-bars').innerHTML = Object.keys(COLORS).map(s => `<div class="bar"><span>${s}</span><div class="track"><div class="fill" style="width:${(d.counts[s] || 0) / total * 100}%;background:${COLORS[s]}"></div></div><b>${d.counts[s] || 0}</b></div>`).join('');
    $('#top-clients').innerHTML = d.topClients.map(c => `<li>${esc(c.name)} <span style="color:var(--muted)">· ${c.invoices} invoice${c.invoices > 1 ? 's' : ''}</span></li>`).join('') || '<li style="list-style:none;color:var(--muted)">No clients yet</li>';
  }

  // ---------- List ----------
  async function loadInvoices() {
    const q = new URLSearchParams({ q: $('#search').value, status: $('#filter-status').value });
    const d = await api('/api/invoices?' + q);
    $('#invoice-rows').innerHTML = d.invoices.map(i => `<tr data-id="${i.id}"><td><b>${esc(i.number)}</b></td><td>${esc(i.client.name)}</td><td>${i.issueDate}</td><td>${i.dueDate || '—'}</td><td>${money(i.totals.total, i.currency)}</td><td>${money(i.balanceDue, i.currency)}</td><td><span class="badge b-${i.status}">${i.status}</span></td></tr>`).join('')
      || '<tr><td colspan="7" class="empty">No invoices match. Create one with “New invoice”.</td></tr>';
    $$('#invoice-rows tr[data-id]').forEach(r => r.onclick = () => openInvoice(r.dataset.id));
  }
  $('#search').oninput = () => { clearTimeout(quoteTimer); quoteTimer = setTimeout(loadInvoices, 200); };
  $('#filter-status').onchange = loadInvoices;

  // ---------- Builder ----------
  function itemRow(it = { description: '', quantity: 1, unitPrice: 0, taxRate: 12 }) {
    const div = document.createElement('div');
    div.className = 'item';
    div.innerHTML = `<input placeholder="Description" class="d" value="${esc(it.description)}"><input type="number" step="any" min="0" class="q" value="${it.quantity}" title="Qty"><input type="number" step="any" min="0" class="p" value="${it.unitPrice}" title="Unit price"><input type="number" step="any" min="0" max="100" class="t" value="${it.taxRate ?? 0}" title="Tax %"><button type="button" class="x" title="Remove">✕</button>`;
    div.querySelector('.x').onclick = () => { if ($$('.item').length > 1) { div.remove(); refresh(); } };
    $('#items').appendChild(div);
  }
  $('#btn-add-item').onclick = () => { itemRow(); refresh(); };

  function readForm() {
    const f = Object.fromEntries(new FormData(form));
    const payload = {
      currency: f.currency,
      issuer: { name: f.issuerName, email: f.issuerEmail || undefined },
      client: { name: f.clientName, email: f.clientEmail || undefined, address: f.clientAddress || undefined },
      issueDate: f.issueDate || undefined, dueDate: f.dueDate || undefined, notes: f.notes,
      items: $$('.item').map(r => ({ description: r.querySelector('.d').value, quantity: Number(r.querySelector('.q').value), unitPrice: Number(r.querySelector('.p').value), taxRate: Number(r.querySelector('.t').value) }))
    };
    if (f.discountType && f.discountValue !== '') payload.discount = { type: f.discountType, value: Number(f.discountValue) };
    return payload;
  }

  function fillForm(inv) {
    form.reset();
    form.issuerName.value = inv?.issuer?.name || 'Raximjon Studio';
    form.issuerEmail.value = inv?.issuer?.email || '';
    form.clientName.value = inv?.client?.name || '';
    form.clientEmail.value = inv?.client?.email || '';
    form.clientAddress.value = inv?.client?.address || '';
    form.currency.value = inv?.currency || 'UZS';
    const today = new Date();
    form.issueDate.value = inv?.issueDate || today.toISOString().slice(0, 10);
    form.dueDate.value = inv?.dueDate || new Date(today.getTime() + 14 * 864e5).toISOString().slice(0, 10);
    form.discountType.value = inv?.discount?.type || '';
    form.discountValue.value = inv?.discount?.value ?? '';
    form.notes.value = inv?.notes ?? 'Payment due within 14 days. Thank you for your business!';
    $('#items').innerHTML = '';
    (inv?.items?.length ? inv.items : [{ description: 'Website design & development', quantity: 1, unitPrice: 4500000, taxRate: 12 }]).forEach(itemRow);
  }

  function openBuilder(inv = null) {
    editing = inv;
    $('#builder-title').textContent = inv ? `Edit ${inv.number}` : 'New invoice';
    fillForm(inv);
    form.style.display = '';
    $('#view-builder .filters').style.display = '';
    show('builder');
    refresh();
  }

  async function openInvoice(id) {
    const inv = await api('/api/invoices/' + id);
    editing = inv;
    show('builder');
    const locked = inv.payments.length > 0 || inv.status === 'void';
    $('#builder-title').textContent = inv.number;
    fillForm(inv);
    form.style.display = locked ? 'none' : '';
    $('#view-builder .filters').style.display = locked ? 'none' : '';
    renderPaper(readForm(), inv.totals, inv);
  }

  function refresh() { clearTimeout(quoteTimer); quoteTimer = setTimeout(quote, 180); }
  form.addEventListener('input', refresh);

  async function quote() {
    const p = readForm();
    try {
      const totals = await api('/api/quote', { method: 'POST', body: p });
      $('#errors').textContent = '';
      renderPaper(p, totals, editing);
    } catch (e) {
      $('#errors').innerHTML = (e.data?.errors || [e.message]).map(esc).join('<br>');
      renderPaper(p, null, editing);
    }
  }

  function renderPaper(p, t, inv) {
    const c = p.currency;
    const status = inv?.status;
    $('#paper').innerHTML = `
      <div class="top">
        <div><div class="title">Invoice</div><div class="num">${esc(inv?.number || 'INV-DRAFT')}</div></div>
        <div style="text-align:right">${status && status !== 'draft' && status !== 'sent' ? `<span class="stamp ${status === 'overdue' ? 'overdue' : ''}">${status.toUpperCase()}</span>` : ''}
          <div style="margin-top:8px;color:var(--muted)">Issued ${esc(p.issueDate || '')}<br>Due ${esc(p.dueDate || '—')}</div></div>
      </div>
      <div class="parties">
        <div><small>From</small><br><b>${esc(p.issuer.name)}</b><br>${esc(p.issuer.email || '')}</div>
        <div><small>Bill to</small><br><b>${esc(p.client.name || 'Client name')}</b><br>${esc(p.client.email || '')}<br>${esc(p.client.address || '')}</div>
      </div>
      <table><thead><tr><th>Description</th><th class="r">Qty</th><th class="r">Price</th><th class="r">Tax</th><th class="r">Amount</th></tr></thead>
      <tbody>${(t ? t.lines : p.items).map(l => `<tr><td>${esc(l.description)}</td><td class="r">${l.quantity}</td><td class="r">${money(l.unitPrice, c)}</td><td class="r">${l.taxRate || 0}%</td><td class="r">${money(l.lineTotal ?? l.quantity * l.unitPrice, c)}</td></tr>`).join('')}</tbody></table>
      ${t ? `<div class="totals">
        <div><span>Subtotal</span><span>${money(t.subtotal, c)}</span></div>
        ${t.discount ? `<div><span>Discount</span><span>−${money(t.discount, c)}</span></div>` : ''}
        ${Object.entries(t.taxBreakdown).map(([r, v]) => `<div><span>VAT ${r}%</span><span>${money(v, c)}</span></div>`).join('')}
        <div class="grand"><span>Total</span><span>${money(t.total, c)}</span></div>
        ${inv && inv.payments?.length ? `<div><span>Paid</span><span>${money(t.total - inv.balanceDue, c)}</span></div><div><b>Balance due</b><b>${money(inv.balanceDue, c)}</b></div>` : ''}
      </div>` : ''}
      ${inv?.payments?.length ? `<div class="payments"><small style="color:var(--muted)">PAYMENTS</small>${inv.payments.map(pm => `<div><span>${pm.date.slice(0, 10)} · ${pm.method}</span><span>${money(pm.amount, c)}</span></div>`).join('')}</div>` : ''}
      ${p.notes ? `<div class="notes">${esc(p.notes)}</div>` : ''}`;
    renderActions(inv);
  }

  function renderActions(inv) {
    const a = $('#paper-actions');
    const parts = ['<button class="btn" id="act-print">🖨 Print / PDF</button>'];
    if (inv) {
      parts.push(`<a class="btn" href="/api/invoices/${inv.id}/csv">⬇ CSV</a>`);
      if (inv.status === 'draft') parts.push('<button class="btn" id="act-send">Mark sent</button><button class="btn danger" id="act-delete">Delete</button>');
      if (['sent', 'partial', 'overdue'].includes(inv.status)) {
        parts.push(`<div class="pay"><input type="number" step="any" min="0" id="pay-amount" placeholder="Amount" value="${inv.balanceDue}"><select id="pay-method"><option>bank</option><option>card</option><option>cash</option><option>click</option><option>payme</option></select><button class="btn primary" id="act-pay">Record payment</button></div>`);
      }
      if (inv.status !== 'void' && inv.status !== 'paid') parts.push('<button class="btn danger" id="act-void">Void</button>');
    }
    a.innerHTML = parts.join('');
    $('#act-print').onclick = () => window.print();
    const on = (id, fn) => { const el = $(id); if (el) el.onclick = fn; };
    on('#act-send', () => setStatus(inv, 'sent'));
    on('#act-void', () => confirm('Void this invoice?') && setStatus(inv, 'void'));
    on('#act-delete', async () => { if (!confirm('Delete draft?')) return; await api('/api/invoices/' + inv.id, { method: 'DELETE' }); toast('Draft deleted'); show('invoices'); });
    on('#act-pay', async () => {
      try {
        await api(`/api/invoices/${inv.id}/payments`, { method: 'POST', body: { amount: Number($('#pay-amount').value), method: $('#pay-method').value } });
        toast('Payment recorded 💸'); openInvoice(inv.id);
      } catch (e) { toast(e.message); }
    });
  }

  async function setStatus(inv, status) {
    try { await api(`/api/invoices/${inv.id}/status`, { method: 'POST', body: { status } }); toast(`Marked ${status}`); openInvoice(inv.id); }
    catch (e) { toast(e.message); }
  }

  async function save(send) {
    const p = readForm();
    if (send) p.status = 'sent';
    try {
      let inv = editing
        ? await api('/api/invoices/' + editing.id, { method: 'PUT', body: p })
        : await api('/api/invoices', { method: 'POST', body: p });
      if (send && inv.status === 'draft') inv = await api(`/api/invoices/${inv.id}/status`, { method: 'POST', body: { status: 'sent' } });
      toast(`${inv.number} saved`);
      openInvoice(inv.id);
    } catch (e) { $('#errors').innerHTML = (e.data?.errors || [e.message]).map(esc).join('<br>'); }
  }
  $('#btn-save-draft').onclick = () => save(false);
  $('#btn-save-send').onclick = () => save(true);

  // ---------- Boot ----------
  api('/api/currencies').then(d => { d.currencies.forEach(c => CUR[c.code] = c); show('dashboard'); });
})();
