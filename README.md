# OrderFlow by DE VIBE — Open Source Social Commerce OMS

> Built for small D2C, handmade, and custom-order businesses selling over **WhatsApp**, **Instagram**, and **Facebook**.
> Released as **Open Source (MIT License)** with **India Local-First Data Residency (DPDP Act 2023 Compliant)**.

## Why It Protects Your Business (India DPDP Act 2023 & Government Compliance)

- **100% On-Device / India Local-First Storage**: Customer phone numbers, handles, and order details stay strictly on your own device (`localStorage` on GitHub Pages) or your own local server in India (`data/oms_database.json`) — **zero foreign cloud database storage, zero third-party analytics or trackers**.
- **Section 5 Consent & Purpose Limitation**: Built-in DPDP Privacy Notice & per-order consent recording.
- **Section 11 Right to Access**: 1-click **DPDP Data Export (JSON)** per customer in the **Customers** tab.
- **Section 12 Right to Erasure + Indian GST Compatibility**: 1-click **Erase PII** scrubs personal identifiers (name, phone, social handle, notes, inbox text) while keeping anonymized invoice totals and dates intact for statutory Indian GST / Income Tax accounting retention.
- **Grievance Officer & GSTIN Settings**: Configurable Grievance Officer contact, retention period, and business GSTIN in **Settings**.

## Features

- **Dashboard**: Monthly & till-date Net Profit/Loss, Total Sales, Expenses, Pending Payments banner, Channel split (`WhatsApp`, `Instagram`, `Facebook`, `Direct`), 6-month Sales vs Expenses chart, Best Sellers, and Top Expenses.
- **Social Inbox & Channel Onboarding**:
  - **WhatsApp Business**: 6-digit OTP verification + Meta WhatsApp Cloud API integration + `wa.me` 1-click reply fallback.
  - **Instagram Business & Facebook Page**: Meta Login connection + `/api/webhooks/meta` webhook receiver (HMAC-SHA256 verified).
  - **Smart Chat-to-Order Extractor**: Paste or click any WA/IG/FB message to auto-fill customer, phone/`@handle`, items, sizes, urgency, advance payment, and delivery date.
- **Orders**: Search, filter (`Needs attention`, `Overdue`, `Due today`, `At risk`, `Delayed`, `Payment pending`, Channel), SLA warnings, Next Step hints, Partial/Advance payment tracking, 1-click status updates with **Undo**, and Courier/Tracking support.
- **Board (Kanban)**, **Calendar**, **Customers**, **Procurement**, and **Settings** (5 themes, 6 accent colours, `.xlsx` Excel export, and automatic daily local backups).

## Free Web App on GitHub Pages

1. Open repository **Settings → Pages** on GitHub (`devibe70-ux/DE-VIBE-OMS-`).
2. Set **Source** to **Deploy from a branch** → **`gh-pages`** (`/ (root)`).
3. Access the live app at `https://devibe70-ux.github.io/DE-VIBE-OMS-/`. All data stays locally in the user's browser (`localStorage`).

## Local Server Mode (Optional — For Meta Webhooks & `.xlsx` Backups)

```bash
cp .env.example .env.local
node server.mjs
```

Open **[http://localhost:4444](http://localhost:4444)** (or double-click `start_oms.bat` on Windows).

## License

Open Source under the [MIT License](./LICENSE).
