# Invoice Forge Studio 🧾

A self-hosted invoicing micro-SaaS for freelancers and small studios. Build invoices with a live paper preview, bill in **UZS, USD or EUR**, apply discounts and per-line VAT, track partial payments (bank, card, cash, Click, Payme) and watch revenue on a dashboard.

## Features
- **Live invoice builder** with print-ready A4 preview (Print → Save as PDF)
- **Billing engine** using integer minor units: no floating-point rounding bugs
- Discounts (percent or fixed) applied before tax, distributed across lines
- Per-line VAT rates with tax breakdown (default 12%, Uzbekistan standard rate)
- **Lifecycle**: draft → sent → partial → paid, automatic **overdue** detection, void
- **Payments** ledger with overpayment protection; paid invoices are locked
- **Dashboard**: invoiced / collected / outstanding / overdue per currency, status bars, top clients
- Search & filter, CSV export, JSON-file persistence with atomic writes

## Stack
| Layer | Tech |
|---|---|
| Frontend | Vanilla JS (ES2022), CSS Grid, print stylesheet |
| Backend | Node.js 20, Express |
| Storage | JSON file (`data/db.json`), easy to swap for Postgres |
| Tests | `node:test`, 7 tests (engine + full API lifecycle) |
| DevOps | Dockerfile with data volume, GitHub Actions CI |

## Run locally
```bash
git clone https://github.com/RaximjonRaximov/invoice-forge-studio.git
cd invoice-forge-studio
npm install
npm test
npm start   # http://localhost:3000
```

### Docker
```bash
docker build -t invoice-forge .
docker run -p 3000:3000 -v $(pwd)/data:/app/data invoice-forge
```

## API
| Method | Endpoint | Description |
|---|---|---|
| GET | `/api/health` | Service status |
| GET | `/api/currencies` | Supported currencies |
| POST | `/api/quote` | Compute totals without saving |
| GET | `/api/invoices?q=&status=` | List / search invoices |
| POST | `/api/invoices` | Create invoice |
| GET/PUT/DELETE | `/api/invoices/:id` | Read / edit (no payments) / delete (drafts only) |
| POST | `/api/invoices/:id/status` | `draft` · `sent` · `void` |
| POST | `/api/invoices/:id/payments` | Record payment `{amount, method}` |
| GET | `/api/invoices/:id/csv` | CSV export |
| GET | `/api/dashboard` | Revenue KPIs |

## License
MIT © Raximjon Raximov
