// Tiny JSON-file persistence with atomic writes. Swap for a real DB in production.
const fs = require('fs');
const path = require('path');

function createStore(file) {
  let db = { seq: 1000, invoices: [] };
  if (file && fs.existsSync(file)) {
    try { db = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { /* start fresh on corrupt file */ }
  }
  function save() {
    if (!file) return;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
    fs.renameSync(tmp, file);
  }
  return {
    all: () => db.invoices,
    get: id => db.invoices.find(i => i.id === id),
    nextNumber: () => `INV-${new Date().getFullYear()}-${++db.seq}`,
    insert(inv) { db.invoices.push(inv); save(); return inv; },
    update(id, patch) { const i = db.invoices.findIndex(x => x.id === id); if (i < 0) return null; db.invoices[i] = { ...db.invoices[i], ...patch }; save(); return db.invoices[i]; },
    remove(id) { const n = db.invoices.length; db.invoices = db.invoices.filter(x => x.id !== id); save(); return db.invoices.length < n; }
  };
}
module.exports = { createStore };
