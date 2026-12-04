# OrderFlow by DE VIBE — Local-First Social Commerce OMS

> Built for small D2C, handmade, and custom-order businesses selling over **WhatsApp**, **Instagram**, and **Facebook**.
> Proprietary Commercial Software by **DE VIBE** (Local-First DPDP Act Compliant Architecture).

## Features

- **Dashboard**: Monthly & till-date Net Profit/Loss, Total Sales, Expenses, Pending Payments banner, Channel split (`WhatsApp`, `Instagram`, `Facebook`, `Direct`), 6-month Sales vs Expenses chart, Best Sellers, and Top Expenses.
- **Social Inbox & Channel Onboarding**:
  - **WhatsApp Business**: 6-digit OTP verification + Meta WhatsApp Cloud API integration + `wa.me` 1-click reply fallback.
  - **Instagram Business & Facebook Page**: Meta Login connection + `/api/webhooks/meta` webhook receiver (HMAC-SHA256 verified).
  - **Smart Chat-to-Order Extractor**: Paste or click any WA/IG/FB message to auto-fill customer, phone/`@handle`, items, sizes, urgency, advance payment, and delivery date.
- **Orders**: Search, filter (`Needs attention`, `Overdue`, `Due today`, `At risk`, `Delayed`, `Payment pending`, Channel), SLA warnings, actionable Next Step hints, Partial/Advance payment tracking, 1-click status updates with **Undo**, and Courier/Tracking support.
- **Board (Kanban)**: Drag-and-drop orders across 5 stages (`Order Placed` → `Material Receipt` → `Work in Progress` → `Ready to Dispatch` → `Dispatched`).
- **Calendar**: Color-coded monthly delivery planner.
- **Customers**: Auto-built directory with past orders, total value, and unpaid balances.
- **Procurement**: Raw material purchase tracker with automatic repeat-material history and cost-per-unit calculation.
- **Settings**: Configurable SLA days per stage, Light/Dark mode, 5 palettes (`Graphite`, `Sand`, `Slate`, `Mist`, `Butterfly`), 6 accent colours, multi-sheet `.xlsx` Excel export, and automatic daily local backups (last 14 kept).

## Quick Start (Local Node.js Mode — DPDP Safe)

```bash
cd orderflow-oms
cp .env.example .env.local
node server.mjs
```

Open **[http://localhost:4444](http://localhost:4444)** (or double-click `start_oms.bat` on Windows).

## Free GitHub Pages Mode

This repository includes `.github/workflows/deploy-pages.yml` to publish `public/` to GitHub Pages (`https://devibe70-ux.github.io/DE-VIBE-OMS-/`). When opened on GitHub Pages without a local server, OrderFlow automatically runs in **Browser Local Mode** (`localStorage`), keeping all customer data strictly on the user's device.
