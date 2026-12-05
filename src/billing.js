// Pure billing engine: validation, money math (integer minor units), totals.
const CURRENCIES = {
  UZS: { code: 'UZS', symbol: "so'm", decimals: 0, locale: 'uz-UZ' },
  USD: { code: 'USD', symbol: '$', decimals: 2, locale: 'en-US' },
  EUR: { code: 'EUR', symbol: '€', decimals: 2, locale: 'de-DE' }
};
const STATUSES = ['draft', 'sent', 'partial', 'paid', 'overdue', 'void'];

const round = (n, d = 2) => Math.round((n + Number.EPSILON) * 10 ** d) / 10 ** d;

function toMinor(amount, currency) { return Math.round(amount * 10 ** CURRENCIES[currency].decimals); }
function fromMinor(minor, currency) { return minor / 10 ** CURRENCIES[currency].decimals; }

function validateInvoice(input) {
  const errors = [];
  if (!input || typeof input !== 'object') return ['body must be an object'];
  if (!CURRENCIES[input.currency]) errors.push('currency must be one of ' + Object.keys(CURRENCIES).join(', '));
  if (!input.client || typeof input.client.name !== 'string' || !input.client.name.trim()) errors.push('client.name is required');
  if (input.client && input.client.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.client.email)) errors.push('client.email is invalid');
  if (!Array.isArray(input.items) || input.items.length === 0) errors.push('at least one item is required');
  else if (input.items.length > 100) errors.push('max 100 items');
  else input.items.forEach((it, i) => {
    if (!it || typeof it.description !== 'string' || !it.description.trim()) errors.push(`items[${i}].description is required`);
    if (typeof it.quantity !== 'number' || !(it.quantity > 0) || it.quantity > 1e6) errors.push(`items[${i}].quantity must be > 0`);
    if (typeof it.unitPrice !== 'number' || it.unitPrice < 0 || it.unitPrice > 1e12) errors.push(`items[${i}].unitPrice must be >= 0`);
    if (it.taxRate !== undefined && (typeof it.taxRate !== 'number' || it.taxRate < 0 || it.taxRate > 100)) errors.push(`items[${i}].taxRate must be 0-100`);
  });
  const d = input.discount;
  if (d !== undefined && d !== null) {
    if (!['percent', 'fixed'].includes(d.type)) errors.push('discount.type must be percent or fixed');
    if (typeof d.value !== 'number' || d.value < 0 || (d.type === 'percent' && d.value > 100)) errors.push('discount.value is invalid');
  }
  if (input.dueDate && Number.isNaN(Date.parse(input.dueDate))) errors.push('dueDate is invalid');
  return errors;
}

// Discount is applied to subtotal before tax, distributed proportionally across lines.
function computeTotals(input) {
  const cur = input.currency;
  const lines = input.items.map(it => {
    const net = toMinor(it.quantity * it.unitPrice, cur);
    return { description: it.description.trim(), quantity: it.quantity, unitPrice: it.unitPrice, taxRate: it.taxRate || 0, netMinor: net };
  });
  const subtotal = lines.reduce((s, l) => s + l.netMinor, 0);
  let discount = 0;
  if (input.discount) {
    discount = input.discount.type === 'percent'
      ? Math.round(subtotal * input.discount.value / 100)
      : Math.min(subtotal, toMinor(input.discount.value, cur));
  }
  let tax = 0;
  const taxBreakdown = {};
  lines.forEach(l => {
    const share = subtotal ? l.netMinor / subtotal : 0;
    const taxable = l.netMinor - Math.round(discount * share);
    const lineTax = Math.round(taxable * l.taxRate / 100);
    tax += lineTax;
    if (l.taxRate) taxBreakdown[l.taxRate] = (taxBreakdown[l.taxRate] || 0) + lineTax;
    l.lineTotal = fromMinor(l.netMinor, cur);
    delete l.netMinor;
  });
  const total = subtotal - discount + tax;
  return {
    lines,
    subtotal: fromMinor(subtotal, cur),
    discount: fromMinor(discount, cur),
    tax: fromMinor(tax, cur),
    taxBreakdown: Object.fromEntries(Object.entries(taxBreakdown).map(([k, v]) => [k, fromMinor(v, cur)])),
    total: fromMinor(total, cur)
  };
}

function deriveStatus(inv, now = new Date()) {
  if (inv.status === 'void' || inv.status === 'draft') return inv.status;
  const paid = (inv.payments || []).reduce((s, p) => s + toMinor(p.amount, inv.currency), 0);
  const total = toMinor(inv.totals.total, inv.currency);
  if (paid >= total) return 'paid';
  if (inv.dueDate && new Date(inv.dueDate) < now) return 'overdue';
  if (paid > 0) return 'partial';
  return 'sent';
}

function balanceDue(inv) {
  const paid = (inv.payments || []).reduce((s, p) => s + toMinor(p.amount, inv.currency), 0);
  return fromMinor(Math.max(0, toMinor(inv.totals.total, inv.currency) - paid), inv.currency);
}

module.exports = { CURRENCIES, STATUSES, validateInvoice, computeTotals, deriveStatus, balanceDue, round, toMinor, fromMinor };
