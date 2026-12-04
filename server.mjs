import http from 'http';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import {
  BRAND_LOCK,
  STAGES,
  STAGE_NEXT_HINTS,
  CHANNELS,
  PAYMENT_MODES,
  initDatabase,
  getDb,
  saveDb,
  createBackup,
  listBackups,
  restoreBackup,
  generateNextOrderId,
  generateNextPurchaseId
} from './src/db.mjs';
import { buildWorkbookBuffer } from './src/xlsx_export.mjs';
import {
  loadEnvConfig,
  getPublicChannelView,
  requestWhatsAppOtp,
  verifyWhatsAppOtp,
  connectSocialChannel,
  disconnectChannel,
  verifyMetaSignature,
  extractMetaWebhookMessages,
  parseChatToOrder,
  buildCustomerStatusMessage,
  sendChannelReply
} from './src/social_channels.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.join(__dirname, 'public');

const env = loadEnvConfig();
const PORT = Number(env.PORT || 4444);
const MAX_BODY_BYTES = 1_000_000;

// Simple in-memory rate limiter for sensitive endpoints (OTP)
const otpRateWindow = new Map();
function checkOtpRateLimit(ip) {
  const now = Date.now();
  const list = (otpRateWindow.get(ip) || []).filter(t => now - t < 60_000);
  if (list.length >= 6) return false;
  list.push(now);
  otpRateWindow.set(ip, list);
  return true;
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png'
};

function applySecurityHeaders(req, res) {
  const origin = req.headers.origin;
  const allowedOrigins = [`http://localhost:${PORT}`, `http://127.0.0.1:${PORT}`];
  if (origin && allowedOrigins.includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none';"
  );
}

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

function sendError(res, status, message) {
  sendJson(res, status, { error: message });
}

function readRawBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', chunk => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function readJsonBody(req) {
  const raw = await readRawBody(req);
  if (!raw.length) return {};
  return JSON.parse(raw.toString('utf8'));
}

function sanitizeItems(items) {
  if (!Array.isArray(items) || items.length === 0) {
    throw new Error('At least one order item is required.');
  }
  return items.map(it => {
    const product = String(it.product || '').trim().slice(0, 120);
    const size = String(it.size || '').trim().slice(0, 60);
    const qty = Math.max(1, Math.min(10000, Math.round(Number(it.qty) || 1)));
    const unitPrice = Math.max(0, Math.min(10_000_000, Number(it.unitPrice) || 0));
    if (!product) throw new Error('Every item must have a product name.');
    return { product, size, qty, unitPrice };
  });
}

function buildStatePayload(db) {
  return {
    brandLock: BRAND_LOCK,
    stages: STAGES,
    stageNextHints: STAGE_NEXT_HINTS,
    channelsList: CHANNELS,
    paymentModes: PAYMENT_MODES,
    orders: db.orders || [],
    purchases: db.purchases || [],
    inbox: db.inbox || [],
    channels: getPublicChannelView(db),
    settings: db.settings,
    backups: listBackups()
  };
}

initDatabase();

const server = http.createServer(async (req, res) => {
  applySecurityHeaders(req, res);

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  const url = new URL(req.url, `http://localhost:${PORT}`);
  const pathname = url.pathname;

  try {
    // --- STATIC FRONTEND ---
    if (req.method === 'GET' && !pathname.startsWith('/api/')) {
      const requested = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
      const safePath = path.normalize(path.join(PUBLIC_DIR, requested));
      if (!safePath.startsWith(PUBLIC_DIR)) {
        sendError(res, 403, 'Forbidden');
        return;
      }
      if (fs.existsSync(safePath) && fs.statSync(safePath).isFile()) {
        const ext = path.extname(safePath).toLowerCase();
        res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
        res.end(fs.readFileSync(safePath));
        return;
      }
      sendError(res, 404, 'Not found');
      return;
    }

    // --- META WEBHOOKS (WhatsApp Cloud API, Instagram Messaging, Facebook Messenger) ---
    if (pathname === '/api/webhooks/meta') {
      if (req.method === 'GET') {
        const mode = url.searchParams.get('hub.mode');
        const token = url.searchParams.get('hub.verify_token');
        const challenge = url.searchParams.get('hub.challenge');
        const db = getDb();
        const expectedToken = db.channels?.webhook?.verifyToken || env.META_VERIFY_TOKEN || 'devibe_orderflow_verify_2026';
        if (mode === 'subscribe' && token === expectedToken) {
          res.writeHead(200, { 'Content-Type': 'text/plain' });
          res.end(challenge || '');
          return;
        }
        sendError(res, 403, 'Webhook verification token mismatch');
        return;
      }

      if (req.method === 'POST') {
        const raw = await readRawBody(req);
        const sig = req.headers['x-hub-signature-256'];
        if (!verifyMetaSignature(raw, typeof sig === 'string' ? sig : '')) {
          sendError(res, 401, 'Invalid webhook signature');
          return;
        }
        const payload = JSON.parse(raw.toString('utf8') || '{}');
        const incoming = extractMetaWebhookMessages(payload);
        const db = getDb();
        db.inbox = db.inbox || [];
        for (const msg of incoming) {
          if (!db.inbox.some(existing => existing.id === msg.id)) {
            db.inbox.unshift(msg);
          }
        }
        db.channels.webhook = db.channels.webhook || {};
        db.channels.webhook.lastEventAt = new Date().toISOString();
        db.channels.webhook.eventsReceived = (db.channels.webhook.eventsReceived || 0) + incoming.length;
        saveDb(db);
        sendJson(res, 200, { received: true, count: incoming.length });
        return;
      }
    }

    // --- OMS STATE ---
    if (req.method === 'GET' && pathname === '/api/state') {
      const db = getDb();
      sendJson(res, 200, buildStatePayload(db));
      return;
    }

    // --- CREATE ORDER ---
    if (req.method === 'POST' && pathname === '/api/orders') {
      const body = await readJsonBody(req);
      const db = getDb();
      const customerName = String(body.customerName || '').trim().slice(0, 100);
      const contact = String(body.contact || '').trim().slice(0, 40);
      if (!customerName) return sendError(res, 400, 'Customer name is required.');

      const orderDate = String(body.orderDate || new Date().toISOString().slice(0, 10)).slice(0, 10);
      const deliveryDate = String(body.deliveryDate || orderDate).slice(0, 10);
      const items = sanitizeItems(body.items);
      const channel = CHANNELS.includes(body.channel) ? body.channel : 'WhatsApp';
      const paymentStatus = ['Pending', 'Partial', 'Paid'].includes(body.paymentStatus) ? body.paymentStatus : 'Pending';
      const paymentMode = PAYMENT_MODES.includes(body.paymentMode) ? body.paymentMode : 'UPI';
      const total = items.reduce((s, i) => s + i.qty * i.unitPrice, 0);
      const advancePaid = paymentStatus === 'Paid'
        ? total
        : (paymentStatus === 'Partial' ? Math.max(0, Math.min(total, Number(body.advancePaid) || 0)) : 0);

      const nowIso = new Date().toISOString();
      const newOrder = {
        id: generateNextOrderId(db, orderDate),
        channel,
        customerName,
        contact,
        socialHandle: String(body.socialHandle || '').trim().slice(0, 80),
        orderDate,
        deliveryDate,
        urgent: Boolean(body.urgent),
        stage: STAGES[0],
        stageEnteredAt: nowIso,
        items,
        paymentStatus,
        advancePaid,
        paymentMode,
        courierPartner: String(body.courierPartner || '').trim().slice(0, 60),
        trackingNumber: String(body.trackingNumber || '').trim().slice(0, 80),
        notes: String(body.notes || '').trim().slice(0, 600),
        dpdpConsent: body.dpdpConsent !== undefined ? Boolean(body.dpdpConsent) : true,
        dpdpConsentAt: nowIso,
        archived: false,
        updatedAt: nowIso,
        timeline: [
          { from: null, to: STAGES[0], at: nowIso, note: `Created via ${channel}` }
        ],
        undoSnapshot: null
      };

      db.orders.unshift(newOrder);

      if (body.inboxMessageId) {
        const inboxMsg = (db.inbox || []).find(m => m.id === body.inboxMessageId);
        if (inboxMsg) {
          inboxMsg.status = 'converted';
          inboxMsg.linkedOrderId = newOrder.id;
        }
      }

      saveDb(db);
      sendJson(res, 201, { order: newOrder, state: buildStatePayload(db) });
      return;
    }

    // --- ORDER SUB-ROUTES ---
    const orderMatch = pathname.match(/^\/api\/orders\/([^/]+)(?:\/(stage|payment|undo|archive|send-update))?$/);
    if (orderMatch) {
      const orderId = decodeURIComponent(orderMatch[1]);
      const action = orderMatch[2] || '';
      const db = getDb();
      const order = (db.orders || []).find(o => o.id === orderId);
      if (!order) return sendError(res, 404, 'Order not found.');

      if (req.method === 'PATCH' && !action) {
        const body = await readJsonBody(req);
        if (body.customerName !== undefined) order.customerName = String(body.customerName).trim().slice(0, 100) || order.customerName;
        if (body.contact !== undefined) order.contact = String(body.contact).trim().slice(0, 40);
        if (body.socialHandle !== undefined) order.socialHandle = String(body.socialHandle).trim().slice(0, 80);
        if (body.channel && CHANNELS.includes(body.channel)) order.channel = body.channel;
        if (body.orderDate) order.orderDate = String(body.orderDate).slice(0, 10);
        if (body.deliveryDate) order.deliveryDate = String(body.deliveryDate).slice(0, 10);
        if (body.urgent !== undefined) order.urgent = Boolean(body.urgent);
        if (body.items) order.items = sanitizeItems(body.items);
        if (body.notes !== undefined) order.notes = String(body.notes).trim().slice(0, 600);
        if (body.courierPartner !== undefined) order.courierPartner = String(body.courierPartner).trim().slice(0, 60);
        if (body.trackingNumber !== undefined) order.trackingNumber = String(body.trackingNumber).trim().slice(0, 80);
        if (body.paymentStatus && ['Pending', 'Partial', 'Paid'].includes(body.paymentStatus)) {
          order.paymentStatus = body.paymentStatus;
          const total = order.items.reduce((s, i) => s + i.qty * i.unitPrice, 0);
          order.advancePaid = order.paymentStatus === 'Paid'
            ? total
            : (order.paymentStatus === 'Partial' ? Math.max(0, Math.min(total, Number(body.advancePaid) || 0)) : 0);
        }
        if (body.paymentMode && PAYMENT_MODES.includes(body.paymentMode)) order.paymentMode = body.paymentMode;
        order.updatedAt = new Date().toISOString();
        saveDb(db);
        sendJson(res, 200, { order, state: buildStatePayload(db) });
        return;
      }

      if (req.method === 'POST' && action === 'stage') {
        const body = await readJsonBody(req);
        const targetStage = body.stage;
        if (!STAGES.includes(targetStage)) return sendError(res, 400, 'Invalid stage.');
        if (order.stage !== targetStage) {
          order.undoSnapshot = {
            kind: 'stage',
            stage: order.stage,
            stageEnteredAt: order.stageEnteredAt,
            updatedAt: order.updatedAt,
            timelineLength: (order.timeline || []).length
          };
          const nowIso = new Date().toISOString();
          order.timeline = order.timeline || [];
          order.timeline.push({ from: order.stage, to: targetStage, at: nowIso });
          order.stage = targetStage;
          order.stageEnteredAt = nowIso;
          order.updatedAt = nowIso;
          if (body.courierPartner !== undefined) order.courierPartner = String(body.courierPartner).trim().slice(0, 60);
          if (body.trackingNumber !== undefined) order.trackingNumber = String(body.trackingNumber).trim().slice(0, 80);
          saveDb(db);
        }
        sendJson(res, 200, { order, state: buildStatePayload(db) });
        return;
      }

      if (req.method === 'POST' && action === 'payment') {
        const body = await readJsonBody(req);
        const nextStatus = ['Pending', 'Partial', 'Paid'].includes(body.paymentStatus) ? body.paymentStatus : 'Paid';
        const total = order.items.reduce((s, i) => s + i.qty * i.unitPrice, 0);
        order.undoSnapshot = {
          kind: 'payment',
          paymentStatus: order.paymentStatus,
          advancePaid: order.advancePaid,
          paymentMode: order.paymentMode,
          updatedAt: order.updatedAt
        };
        order.paymentStatus = nextStatus;
        order.advancePaid = nextStatus === 'Paid'
          ? total
          : (nextStatus === 'Partial' ? Math.max(0, Math.min(total, Number(body.advancePaid) || 0)) : 0);
        if (body.paymentMode && PAYMENT_MODES.includes(body.paymentMode)) {
          order.paymentMode = body.paymentMode;
        }
        order.updatedAt = new Date().toISOString();
        saveDb(db);
        sendJson(res, 200, { order, state: buildStatePayload(db) });
        return;
      }

      if (req.method === 'POST' && action === 'undo') {
        const snap = order.undoSnapshot;
        if (!snap) return sendError(res, 400, 'Nothing to undo on this order.');
        if (snap.kind === 'stage') {
          order.stage = snap.stage;
          order.stageEnteredAt = snap.stageEnteredAt;
          order.updatedAt = snap.updatedAt;
          order.timeline = (order.timeline || []).slice(0, snap.timelineLength);
        } else if (snap.kind === 'payment') {
          order.paymentStatus = snap.paymentStatus;
          order.advancePaid = snap.advancePaid;
          order.paymentMode = snap.paymentMode;
          order.updatedAt = snap.updatedAt;
        }
        order.undoSnapshot = null;
        saveDb(db);
        sendJson(res, 200, { order, state: buildStatePayload(db) });
        return;
      }

      if (req.method === 'POST' && action === 'archive') {
        const body = await readJsonBody(req);
        order.archived = body.archived !== undefined ? Boolean(body.archived) : !order.archived;
        order.updatedAt = new Date().toISOString();
        saveDb(db);
        sendJson(res, 200, { order, state: buildStatePayload(db) });
        return;
      }

      if (req.method === 'POST' && action === 'send-update') {
        const body = await readJsonBody(req);
        const upiId = db.settings?.upiId || 'devibe@upi';
        const messageText = body.customText
          ? String(body.customText).trim().slice(0, 1000)
          : buildCustomerStatusMessage(order, body.template || 'progress', upiId);
        const result = await sendChannelReply(db, {
          channel: order.channel,
          recipient: order.contact || order.socialHandle,
          text: messageText
        });
        sendJson(res, 200, { ...result, messageText });
        return;
      }
    }

    // --- PROCUREMENT ---
    if (req.method === 'POST' && pathname === '/api/procurement') {
      const body = await readJsonBody(req);
      const db = getDb();
      const materialName = String(body.materialName || '').trim().slice(0, 100);
      const quantity = Number(body.quantity);
      const totalPaid = Number(body.totalPaid);
      if (!materialName) return sendError(res, 400, 'Material name is required.');
      if (!Number.isFinite(quantity) || quantity <= 0) return sendError(res, 400, 'Quantity must be positive.');
      if (!Number.isFinite(totalPaid) || totalPaid < 0) return sendError(res, 400, 'Total paid must be valid.');

      const purchaseDate = String(body.purchaseDate || new Date().toISOString().slice(0, 10)).slice(0, 10);
      const item = {
        id: generateNextPurchaseId(db, purchaseDate),
        materialName,
        quantity,
        unit: String(body.unit || 'pcs').trim().slice(0, 20),
        totalPaid,
        purchaseDate,
        supplier: String(body.supplier || '').trim().slice(0, 80),
        notes: String(body.notes || '').trim().slice(0, 300)
      };
      db.purchases.unshift(item);
      saveDb(db);
      sendJson(res, 201, { purchase: item, state: buildStatePayload(db) });
      return;
    }

    const purMatch = pathname.match(/^\/api\/procurement\/([^/]+)$/);
    if (purMatch) {
      const purId = decodeURIComponent(purMatch[1]);
      const db = getDb();
      const idx = (db.purchases || []).findIndex(p => p.id === purId);
      if (idx === -1) return sendError(res, 404, 'Purchase not found.');

      if (req.method === 'PATCH') {
        const body = await readJsonBody(req);
        const cur = db.purchases[idx];
        if (body.materialName) cur.materialName = String(body.materialName).trim().slice(0, 100);
        if (body.quantity !== undefined && Number(body.quantity) > 0) cur.quantity = Number(body.quantity);
        if (body.unit !== undefined) cur.unit = String(body.unit).trim().slice(0, 20);
        if (body.totalPaid !== undefined && Number(body.totalPaid) >= 0) cur.totalPaid = Number(body.totalPaid);
        if (body.purchaseDate) cur.purchaseDate = String(body.purchaseDate).slice(0, 10);
        if (body.supplier !== undefined) cur.supplier = String(body.supplier).trim().slice(0, 80);
        if (body.notes !== undefined) cur.notes = String(body.notes).trim().slice(0, 300);
        saveDb(db);
        sendJson(res, 200, { purchase: cur, state: buildStatePayload(db) });
        return;
      }

      if (req.method === 'DELETE') {
        db.purchases.splice(idx, 1);
        saveDb(db);
        sendJson(res, 200, { deleted: true, state: buildStatePayload(db) });
        return;
      }
    }

    // --- SETTINGS ---
    if (req.method === 'PATCH' && pathname === '/api/settings') {
      const body = await readJsonBody(req);
      const db = getDb();
      if (body.expectedDays && typeof body.expectedDays === 'object') {
        for (const st of ['Order Placed', 'Material Receipt', 'Work in Progress', 'Ready to Dispatch']) {
          if (body.expectedDays[st] !== undefined) {
            const val = Math.max(1, Math.min(90, Math.round(Number(body.expectedDays[st]) || 1)));
            db.settings.expectedDays[st] = val;
          }
        }
      }
      if (body.appearance && typeof body.appearance === 'object') {
        if (['light', 'dark'].includes(body.appearance.mode)) db.settings.appearance.mode = body.appearance.mode;
        if (['graphite', 'sand', 'slate', 'mist', 'butterfly'].includes(body.appearance.palette)) {
          db.settings.appearance.palette = body.appearance.palette;
        }
        if (['purple', 'blue', 'teal', 'amber', 'pink', 'emerald'].includes(body.appearance.accent)) {
          db.settings.appearance.accent = body.appearance.accent;
        }
      }
      if (body.upiId !== undefined) db.settings.upiId = String(body.upiId).trim().slice(0, 80);
      if (body.businessPhone !== undefined) db.settings.businessPhone = String(body.businessPhone).trim().slice(0, 30);
      if (body.compliance && typeof body.compliance === 'object') {
        db.settings.compliance = db.settings.compliance || {};
        db.settings.compliance.dataResidency = 'India (On-Device / Local Server Only)';
        if (body.compliance.businessLegalName !== undefined) {
          db.settings.compliance.businessLegalName = String(body.compliance.businessLegalName).trim().slice(0, 120);
        }
        if (body.compliance.businessGstin !== undefined) {
          db.settings.compliance.businessGstin = String(body.compliance.businessGstin).trim().toUpperCase().slice(0, 20);
        }
        if (body.compliance.grievanceOfficerName !== undefined) {
          db.settings.compliance.grievanceOfficerName = String(body.compliance.grievanceOfficerName).trim().slice(0, 100);
        }
        if (body.compliance.grievanceOfficerEmail !== undefined) {
          db.settings.compliance.grievanceOfficerEmail = String(body.compliance.grievanceOfficerEmail).trim().slice(0, 120);
        }
        if (body.compliance.grievanceOfficerPhone !== undefined) {
          db.settings.compliance.grievanceOfficerPhone = String(body.compliance.grievanceOfficerPhone).trim().slice(0, 30);
        }
        if (body.compliance.retentionDays !== undefined) {
          db.settings.compliance.retentionDays = Math.max(30, Math.min(2920, Math.round(Number(body.compliance.retentionDays) || 365)));
        }
        if (body.compliance.consentNoticeText !== undefined) {
          db.settings.compliance.consentNoticeText = String(body.compliance.consentNoticeText).trim().slice(0, 600);
        }
      }
      saveDb(db);
      sendJson(res, 200, { settings: db.settings, state: buildStatePayload(db) });
      return;
    }

    // --- DPDP ACT 2023: RIGHT TO ACCESS (EXPORT) & RIGHT TO ERASURE (ANONYMIZE PII) ---
    if (req.method === 'GET' && pathname === '/api/customers/export') {
      const targetKey = String(url.searchParams.get('key') || '').trim().toLowerCase();
      if (!targetKey) return sendError(res, 400, 'Customer key is required.');
      const db = getDb();
      const matchingOrders = (db.orders || []).filter(o =>
        [o.contact, o.socialHandle, o.customerName].some(v => String(v || '').toLowerCase() === targetKey)
      );
      const matchingInbox = (db.inbox || []).filter(m =>
        [m.contact, m.socialHandle, m.senderName].some(v => String(v || '').toLowerCase() === targetKey)
      );
      const payload = {
        exportedAt: new Date().toISOString(),
        complianceAct: 'Digital Personal Data Protection Act, 2023 (India) — Section 11 Data Access',
        dataResidency: 'India (Local On-Device Storage)',
        grievanceOfficer: db.settings?.compliance || {},
        orders: matchingOrders,
        inboxMessages: matchingInbox
      };
      const buf = Buffer.from(JSON.stringify(payload, null, 2), 'utf8');
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': `attachment; filename="DPDP_Customer_Export_${Date.now()}.json"`
      });
      res.end(buf);
      return;
    }

    if (req.method === 'POST' && pathname === '/api/customers/erase') {
      const body = await readJsonBody(req);
      const targetKey = String(body.key || '').trim().toLowerCase();
      if (!targetKey) return sendError(res, 400, 'Customer key is required.');
      const db = getDb();
      let scrubbedOrders = 0;
      const nowIso = new Date().toISOString();
      for (const o of db.orders || []) {
        const matches = [o.contact, o.socialHandle, o.customerName].some(v => String(v || '').toLowerCase() === targetKey);
        if (matches) {
          o.customerName = 'Erased Customer (DPDP)';
          o.contact = '';
          o.socialHandle = '';
          o.notes = '[PII erased per DPDP Act 2023 Section 12; financial record retained for GST compliance]';
          o.dpdpErasedAt = nowIso;
          o.updatedAt = nowIso;
          scrubbedOrders++;
        }
      }
      let scrubbedInbox = 0;
      for (const m of db.inbox || []) {
        const matches = [m.contact, m.socialHandle, m.senderName].some(v => String(v || '').toLowerCase() === targetKey);
        if (matches) {
          m.senderName = 'Erased Customer (DPDP)';
          m.contact = '';
          m.socialHandle = '';
          m.message = '[Message PII erased per DPDP Act 2023]';
          scrubbedInbox++;
        }
      }
      saveDb(db);
      sendJson(res, 200, { erased: true, scrubbedOrders, scrubbedInbox, state: buildStatePayload(db) });
      return;
    }

    // --- CHANNELS: WHATSAPP OTP & INSTA/FB LOGIN ---
    if (req.method === 'POST' && pathname === '/api/channels/whatsapp/request-otp') {
      const clientIp = req.socket.remoteAddress || 'local';
      if (!checkOtpRateLimit(clientIp)) {
        return sendError(res, 429, 'Too many OTP requests. Please wait a minute.');
      }
      const body = await readJsonBody(req);
      const db = getDb();
      const result = await requestWhatsAppOtp(db, body);
      saveDb(db);
      sendJson(res, 200, { ...result, channels: getPublicChannelView(db) });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/channels/whatsapp/verify-otp') {
      const body = await readJsonBody(req);
      const db = getDb();
      try {
        verifyWhatsAppOtp(db, body);
        saveDb(db);
        sendJson(res, 200, { verified: true, channels: getPublicChannelView(db) });
      } catch (err) {
        saveDb(db);
        sendError(res, 400, err.message);
      }
      return;
    }

    if (req.method === 'POST' && pathname === '/api/channels/connect') {
      const body = await readJsonBody(req);
      const db = getDb();
      connectSocialChannel(db, body);
      saveDb(db);
      sendJson(res, 200, { connected: true, channels: getPublicChannelView(db) });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/channels/disconnect') {
      const body = await readJsonBody(req);
      const db = getDb();
      disconnectChannel(db, body.provider);
      saveDb(db);
      sendJson(res, 200, { disconnected: true, channels: getPublicChannelView(db) });
      return;
    }

    // --- INBOX & CHAT-TO-ORDER ---
    if (req.method === 'POST' && pathname === '/api/inbox/simulate') {
      const body = await readJsonBody(req);
      const db = getDb();
      const channel = CHANNELS.includes(body.channel) ? body.channel : 'WhatsApp';
      const samples = {
        WhatsApp: {
          senderName: 'Meera Joshi',
          contact: '9825109812',
          socialHandle: '+91 98251 09812',
          message: 'Hi! Want 2 Gift Hamper Large and 4 Soy Candle 200g for anniversary in 3 days. Urgent please! Paid 1500 advance.'
        },
        Instagram: {
          senderName: 'Rohan Desai',
          contact: '9879011224',
          socialHandle: '@rohan.desai.art',
          message: 'Hey! Loved your resin frames reel. Can I get 1 Resin Photo Frame 8x10 in with dried roses? Number 9879011224, delivery in 6 days.'
        },
        Facebook: {
          senderName: 'Pooja Shah',
          contact: '9898123450',
          socialHandle: 'fb.com/pooja.shah',
          message: 'Hello from FB! Need 5 Handmade Soap Set of 4 for return gifts by 15 Dec. Call on 9898123450.'
        }
      };
      const sample = samples[channel] || samples.WhatsApp;
      const msg = {
        id: `MSG-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
        channel,
        senderName: String(body.senderName || sample.senderName).slice(0, 80),
        contact: String(body.contact || sample.contact).slice(0, 40),
        socialHandle: String(body.socialHandle || sample.socialHandle).slice(0, 80),
        message: String(body.message || sample.message).slice(0, 600),
        receivedAt: new Date().toISOString(),
        status: 'unread',
        linkedOrderId: null
      };
      db.inbox.unshift(msg);
      saveDb(db);
      sendJson(res, 201, { message: msg, state: buildStatePayload(db) });
      return;
    }

    const inboxReplyMatch = pathname.match(/^\/api\/inbox\/([^/]+)\/reply$/);
    if (req.method === 'POST' && inboxReplyMatch) {
      const msgId = decodeURIComponent(inboxReplyMatch[1]);
      const body = await readJsonBody(req);
      const db = getDb();
      const msg = (db.inbox || []).find(m => m.id === msgId);
      if (!msg) return sendError(res, 404, 'Message not found.');
      const replyResult = await sendChannelReply(db, {
        channel: msg.channel,
        recipient: msg.contact || msg.socialHandle,
        text: String(body.text || '').trim().slice(0, 1000)
      });
      if (msg.status === 'unread') msg.status = 'replied';
      saveDb(db);
      sendJson(res, 200, { ...replyResult, state: buildStatePayload(db) });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/parse-chat') {
      const body = await readJsonBody(req);
      const parsed = await parseChatToOrder(body);
      sendJson(res, 200, parsed);
      return;
    }

    // --- EXCEL (.XLSX) EXPORT & BACKUPS ---
    if (req.method === 'GET' && pathname === '/api/export/xlsx') {
      const db = getDb();
      const buffer = buildWorkbookBuffer(db);
      const stamp = new Date().toISOString().slice(0, 10);
      res.writeHead(200, {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="OrderFlow_DE_VIBE_${stamp}.xlsx"`,
        'Content-Length': buffer.length
      });
      res.end(buffer);
      return;
    }

    if (req.method === 'POST' && pathname === '/api/backups/now') {
      const db = getDb();
      const backup = createBackup(db);
      sendJson(res, 201, { backup, backups: listBackups() });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/backups/restore') {
      const body = await readJsonBody(req);
      if (!body.fileName) return sendError(res, 400, 'Backup fileName is required.');
      const restored = restoreBackup(body.fileName);
      sendJson(res, 200, { restored: true, state: buildStatePayload(restored) });
      return;
    }

    sendError(res, 404, 'API route not found');
  } catch (err) {
    console.error('[OrderFlow Server Error]', err);
    sendError(res, 400, err.message || 'Bad request');
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log('\n==============================================================');
  console.log(`  ${BRAND_LOCK.productName} by ${BRAND_LOCK.vendor} — Local-First Social OMS`);
  console.log(`  Live Dashboard : http://localhost:${PORT}`);
  console.log(`  DPDP Mode      : ${BRAND_LOCK.dpdpMode}`);
  console.log(`  License        : ${BRAND_LOCK.licenseType}`);
  console.log('==============================================================\n');
});
