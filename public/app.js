const STAGES = [
  'Order Placed',
  'Material Receipt',
  'Work in Progress',
  'Ready to Dispatch',
  'Dispatched'
];

const STAGE_NEXT_HINTS = {
  'Order Placed': 'buy material from supplier',
  'Material Receipt': 'start work',
  'Work in Progress': 'finish, let it cure, then mark ready',
  'Ready to Dispatch': 'pack and book courier',
  'Dispatched': 'confirm delivery with customer'
};

const CHANNELS = ['WhatsApp', 'Instagram', 'Facebook', 'Direct'];
const PAYMENT_MODES = ['UPI', 'Bank Transfer', 'Cash', 'COD', 'Card'];
const PALETTES = [
  { id: 'graphite', name: 'Graphite', desc: 'Cool greys, almost black & white' },
  { id: 'sand', name: 'Sand', desc: 'Warm off-whites, handmade feel' },
  { id: 'slate', name: 'Slate', desc: 'Calm blue-greys' },
  { id: 'mist', name: 'Mist', desc: 'Soft grey with a glow of accent' },
  { id: 'butterfly', name: 'Butterfly', desc: 'Playful pastel lavender look' }
];
const ACCENTS = ['purple', 'blue', 'teal', 'amber', 'pink', 'emerald'];

let appState = null;
let runtimeMode = 'server'; // 'server' when Node backend active, 'static' on GitHub Pages
let currentView = 'dashboard';
let dashboardMonth = new Date().toISOString().slice(0, 7);
let calendarMonth = new Date().toISOString().slice(0, 7);
let selectedCalendarDay = new Date().toISOString().slice(0, 10);

const orderFilters = {
  search: '',
  quickChip: 'all',
  channel: 'all',
  status: 'all',
  payment: 'all',
  from: '',
  to: '',
  archived: false,
  sort: 'urgent'
};

let inboxFilter = 'all';
let procSearch = '';
let procMonth = 'all';
let custSearch = '';
let draggedOrderId = null;

// --- UTILITIES ---
function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatINR(num) {
  const n = Math.round(Number(num) || 0);
  return '₹' + n.toLocaleString('en-IN');
}

function formatShortDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso.slice(0, 10) + 'T00:00:00');
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}

function formatFullDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso.slice(0, 10) + 'T00:00:00');
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

function formatDateTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit'
  });
}

function monthTitle(ym) {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(y, m - 1, 1);
  return d.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
}

function shiftMonth(ym, delta) {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

function daysBetween(dateA, dateB) {
  const a = new Date(dateA.slice(0, 10) + 'T00:00:00').getTime();
  const b = new Date(dateB.slice(0, 10) + 'T00:00:00').getTime();
  return Math.round((b - a) / 86400000);
}

function orderTotal(o) {
  return (o.items || []).reduce((s, i) => s + (Number(i.qty) || 0) * (Number(i.unitPrice) || 0), 0);
}

function orderPaid(o) {
  const total = orderTotal(o);
  if (o.paymentStatus === 'Paid') return total;
  if (o.paymentStatus === 'Partial') return Math.min(total, Math.max(0, Number(o.advancePaid) || 0));
  return 0;
}

function orderBalance(o) {
  return Math.max(0, orderTotal(o) - orderPaid(o));
}

function getOrderHealth(o) {
  const today = todayIso();
  const daysToDelivery = daysBetween(today, o.deliveryDate);
  const isDispatched = o.stage === 'Dispatched';
  const expectedDaysMap = appState?.settings?.expectedDays || {
    'Order Placed': 2,
    'Material Receipt': 1,
    'Work in Progress': 5,
    'Ready to Dispatch': 1
  };
  const expectedForStage = expectedDaysMap[o.stage];
  const stageDays = o.stageEnteredAt
    ? Math.max(0, daysBetween(o.stageEnteredAt.slice(0, 10), today))
    : 0;

  const isOverdue = !isDispatched && daysToDelivery < 0;
  const isDueToday = !isDispatched && daysToDelivery === 0;
  const isDelayed = !isDispatched && expectedForStage !== undefined && stageDays > expectedForStage;
  const isAtRisk = !isDispatched && !isOverdue && (daysToDelivery <= 2 || isDelayed);
  const needsAttention = !isDispatched && (isOverdue || isDueToday || isDelayed || isAtRisk || o.urgent);

  let urgencyScore = 0;
  if (isOverdue) urgencyScore += 100 + Math.abs(daysToDelivery);
  else if (isDueToday) urgencyScore += 80;
  if (o.urgent && !isDispatched) urgencyScore += 40;
  if (isDelayed) urgencyScore += 30;
  if (isAtRisk) urgencyScore += 20;
  if (isDispatched) urgencyScore = -100;

  let deliveryLabel = '';
  if (isDispatched) deliveryLabel = `Due ${formatShortDate(o.deliveryDate)}`;
  else if (daysToDelivery < 0) deliveryLabel = `Overdue (${Math.abs(daysToDelivery)}d)`;
  else if (daysToDelivery === 0) deliveryLabel = 'Today';
  else if (daysToDelivery === 1) deliveryLabel = 'Tomorrow';
  else deliveryLabel = `In ${daysToDelivery} days`;

  return {
    daysToDelivery,
    stageDays,
    expectedForStage,
    isOverdue,
    isDueToday,
    isDelayed,
    isAtRisk,
    needsAttention,
    urgencyScore,
    deliveryLabel
  };
}

function channelBadgeHtml(channel) {
  const ch = channel || 'WhatsApp';
  if (ch === 'WhatsApp') return '<span class="badge badge-wa">WhatsApp</span>';
  if (ch === 'Instagram') return '<span class="badge badge-ig">Instagram</span>';
  if (ch === 'Facebook') return '<span class="badge badge-fb">Facebook</span>';
  return `<span class="badge badge-neutral">${escapeHtml(ch)}</span>`;
}

// --- STATIC / GITHUB PAGES LOCAL FALLBACK ENGINE ---
const STATIC_STORAGE_KEY = 'orderflow_devibe_local_v1';

function buildStaticSeed() {
  const offsetIso = d => {
    const dt = new Date();
    dt.setDate(dt.getDate() + d);
    return dt.toISOString().slice(0, 10);
  };
  const offsetTime = (d, h = 10) => {
    const dt = new Date();
    dt.setDate(dt.getDate() + d);
    dt.setHours(h, 15, 0, 0);
    return dt.toISOString();
  };
  const mDate = (mAgo, day) => {
    const dt = new Date();
    dt.setDate(1);
    dt.setMonth(dt.getMonth() - mAgo);
    dt.setDate(Math.min(day, 28));
    return dt.toISOString().slice(0, 10);
  };

  return {
    brandLock: {
      productName: 'OrderFlow',
      vendor: 'DE VIBE',
      licenseType: 'Open Source — MIT License (DE VIBE)',
      dpdpMode: 'India Local-First Storage (DPDP Act 2023 Compliant)',
      dataResidency: 'India (On-Device / Local Server Only)',
      rebrandAllowed: true
    },
    stages: STAGES,
    stageNextHints: STAGE_NEXT_HINTS,
    channelsList: CHANNELS,
    paymentModes: PAYMENT_MODES,
    orders: [
      {
        id: 'ORD-2026-12-001',
        channel: 'WhatsApp',
        customerName: 'Asha Verma',
        contact: '9825011204',
        socialHandle: '+91 98250 11204',
        orderDate: offsetIso(-12),
        deliveryDate: offsetIso(-2),
        urgent: true,
        stage: 'Work in Progress',
        stageEnteredAt: offsetTime(-9, 11),
        items: [
          { product: 'Gift Hamper', size: 'Large', qty: 1, unitPrice: 1760 },
          { product: 'Soy Candle', size: '200 g', qty: 2, unitPrice: 470 }
        ],
        paymentStatus: 'Pending',
        advancePaid: 0,
        paymentMode: 'UPI',
        courierPartner: '',
        trackingNumber: '',
        notes: 'Gold ribbon. Anniversary gift, add a name card.',
        archived: false,
        updatedAt: offsetTime(-1, 16),
        timeline: [
          { from: null, to: 'Order Placed', at: offsetTime(-12, 10), note: 'Received on WhatsApp' },
          { from: 'Order Placed', to: 'Material Receipt', at: offsetTime(-10, 14) },
          { from: 'Material Receipt', to: 'Work in Progress', at: offsetTime(-9, 11) }
        ],
        undoSnapshot: null
      },
      {
        id: 'ORD-2026-12-002',
        channel: 'Instagram',
        customerName: 'Riya Sen',
        contact: '9819204411',
        socialHandle: '@riya.sen.studio',
        orderDate: offsetIso(-7),
        deliveryDate: offsetIso(0),
        urgent: false,
        stage: 'Ready to Dispatch',
        stageEnteredAt: offsetTime(0, 9),
        items: [{ product: 'Resin Photo Frame', size: '8 x 10 in', qty: 2, unitPrice: 950 }],
        paymentStatus: 'Partial',
        advancePaid: 900,
        paymentMode: 'UPI',
        courierPartner: 'Delhivery',
        trackingNumber: '',
        notes: 'Pressed white baby breath flowers + gold flakes.',
        archived: false,
        updatedAt: offsetTime(0, 9),
        timeline: [
          { from: null, to: 'Order Placed', at: offsetTime(-7, 13), note: 'Instagram DM' },
          { from: 'Work in Progress', to: 'Ready to Dispatch', at: offsetTime(0, 9) }
        ],
        undoSnapshot: null
      },
      {
        id: 'ORD-2026-12-003',
        channel: 'Facebook',
        customerName: 'Ravi Menon',
        contact: '9745088312',
        socialHandle: 'fb.com/ravi.menon',
        orderDate: offsetIso(-4),
        deliveryDate: offsetIso(2),
        urgent: false,
        stage: 'Order Placed',
        stageEnteredAt: offsetTime(-4, 10),
        items: [{ product: 'Gift Hamper', size: 'Large', qty: 2, unitPrice: 1800 }],
        paymentStatus: 'Pending',
        advancePaid: 0,
        paymentMode: 'UPI',
        courierPartner: '',
        trackingNumber: '',
        notes: 'Dark green corporate welcome box wrap.',
        archived: false,
        updatedAt: offsetTime(-4, 10),
        timeline: [{ from: null, to: 'Order Placed', at: offsetTime(-4, 10) }],
        undoSnapshot: null
      },
      {
        id: 'ORD-2026-12-004',
        channel: 'Instagram',
        customerName: 'Nina Kapoor',
        contact: '9810010234',
        socialHandle: '@nina_kapoor99',
        orderDate: offsetIso(-8),
        deliveryDate: offsetIso(-1),
        urgent: false,
        stage: 'Dispatched',
        stageEnteredAt: offsetTime(-1, 17),
        items: [
          { product: 'Soy Candle', size: '300 g', qty: 12, unitPrice: 600 },
          { product: 'Gift Hamper', size: 'Medium', qty: 4, unitPrice: 1200 }
        ],
        paymentStatus: 'Paid',
        advancePaid: 12000,
        paymentMode: 'UPI',
        courierPartner: 'DTDC',
        trackingNumber: 'D78451209IN',
        notes: 'Bridesmaid favor boxes.',
        archived: false,
        updatedAt: offsetTime(-1, 17),
        timeline: [{ from: 'Ready to Dispatch', to: 'Dispatched', at: offsetTime(-1, 17) }],
        undoSnapshot: null
      },
      {
        id: 'ORD-2026-11-014',
        channel: 'WhatsApp',
        customerName: 'Leela Rao',
        contact: '9845010166',
        socialHandle: '+91 98450 10166',
        orderDate: mDate(1, 8),
        deliveryDate: mDate(1, 18),
        urgent: false,
        stage: 'Dispatched',
        stageEnteredAt: mDate(1, 17) + 'T14:00:00.000Z',
        items: [{ product: 'Gift Hamper', size: 'Large', qty: 8, unitPrice: 1800 }],
        paymentStatus: 'Paid',
        advancePaid: 14400,
        paymentMode: 'Bank Transfer',
        courierPartner: 'Delhivery',
        trackingNumber: 'DL3319201',
        notes: 'Housewarming return gifts.',
        archived: false,
        updatedAt: mDate(1, 17) + 'T14:00:00.000Z',
        timeline: [{ from: null, to: 'Dispatched', at: mDate(1, 17) + 'T14:00:00.000Z' }],
        undoSnapshot: null
      }
    ],
    purchases: [
      { id: 'PUR-2026-12-001', materialName: 'Soy Wax', quantity: 10, unit: 'kg', totalPaid: 3600, purchaseDate: offsetIso(-6), supplier: 'Candle Supply Co', notes: 'Grade A' },
      { id: 'PUR-2026-12-002', materialName: 'Glass Jars', quantity: 40, unit: 'pcs', totalPaid: 2400, purchaseDate: offsetIso(-4), supplier: 'Jar House', notes: 'Amber matte' },
      { id: 'PUR-2026-11-001', materialName: 'Soy Wax', quantity: 12, unit: 'kg', totalPaid: 4200, purchaseDate: mDate(1, 10), supplier: 'Candle Supply Co', notes: 'Nov stock' }
    ],
    inbox: [
      {
        id: 'MSG-1001',
        channel: 'WhatsApp',
        senderName: 'Sneha Joshi',
        contact: '9825400192',
        socialHandle: '+91 98254 00192',
        message: 'Hi! Need 3 Soy Candle 300g lavender and 2 Handmade Soap Set of 4 by 12 Dec. Urgent wedding gift!',
        receivedAt: offsetTime(0, 1),
        status: 'unread',
        linkedOrderId: null
      },
      {
        id: 'MSG-1002',
        channel: 'Instagram',
        senderName: 'Kavya Nair',
        contact: '9845501920',
        socialHandle: '@kavya.decor',
        message: 'Hey saw your reel! Can I order 2 Resin Photo Frame 8x10 in? Delivery in 5 days. My number 9845501920.',
        receivedAt: offsetTime(0, 0),
        status: 'unread',
        linkedOrderId: null
      }
    ],
    channels: {
      whatsapp: { connected: false, phone: '', businessName: '', otpVerified: false, otpPending: false },
      instagram: { connected: false, handle: '', accountId: '', pageName: '' },
      facebook: { connected: false, pageName: '', pageId: '' },
      webhook: { verifyToken: 'devibe_orderflow_verify_2026', eventsReceived: 0 }
    },
    settings: {
      expectedDays: { 'Order Placed': 2, 'Material Receipt': 1, 'Work in Progress': 5, 'Ready to Dispatch': 1 },
      appearance: { mode: 'light', palette: 'graphite', accent: 'purple' },
      upiId: 'devibe@upi',
      businessPhone: '+91 93284 12916',
      compliance: {
        dataResidency: 'India (On-Device / Local Server Only)',
        businessLegalName: 'DE VIBE',
        businessGstin: '',
        grievanceOfficerName: 'Data Protection Officer',
        grievanceOfficerEmail: '',
        grievanceOfficerPhone: '+91 93284 12916',
        retentionDays: 365,
        consentNoticeText: 'Privacy Notice (DPDP Act 2023): We use your name, contact, and delivery details solely to process your order, share delivery updates, and issue GST/billing records. Reply ERASE anytime to anonymize personal details once delivered.'
      }
    },
    backups: []
  };
}

function saveStaticState() {
  localStorage.setItem(STATIC_STORAGE_KEY, JSON.stringify(appState));
}

function clientHeuristicParse(text, channel, senderName, contact, socialHandle) {
  const raw = String(text || '');
  const phoneMatch = raw.match(/(?:\+?91[\s-]?)?([6-9]\d{9})/);
  const handleMatch = raw.match(/@([a-zA-Z0-9._]{2,30})/);
  const urgent = /\b(urgent|asap|tomorrow|today|rush)\b/i.test(raw);
  const d = new Date();
  d.setDate(d.getDate() + 5);
  const deliveryDate = d.toISOString().slice(0, 10);
  const items = [];
  const rx = /(\d+)\s*(?:x\s*)?(soy\s*candles?|candles?|handmade\s*soaps?|soaps?|gift\s*hampers?|hampers?|resin\s*(?:photo\s*)?frames?|frames?)(?:\s*\(?\s*(300\s*g|200\s*g|large|medium|set\s*of\s*4|8\s*x\s*10\s*in)\s*\)?)?/gi;
  let m;
  while ((m = rx.exec(raw)) !== null) {
    const qty = Number(m[1]) || 1;
    const prod = m[2].toLowerCase();
    const sz = m[3] || '';
    if (prod.includes('candle')) items.push({ product: 'Soy Candle', size: sz || '200 g', qty, unitPrice: /300/.test(sz) ? 620 : 450 });
    else if (prod.includes('soap')) items.push({ product: 'Handmade Soap', size: sz || 'Set of 4', qty, unitPrice: 380 });
    else if (prod.includes('hamper')) items.push({ product: 'Gift Hamper', size: sz || 'Medium', qty, unitPrice: /large/i.test(sz) ? 1800 : 1200 });
    else items.push({ product: 'Resin Photo Frame', size: sz || '8 x 10 in', qty, unitPrice: 950 });
  }
  if (!items.length) items.push({ product: 'Custom Order', size: '', qty: 1, unitPrice: 0 });
  return {
    channel: channel || (handleMatch ? 'Instagram' : 'WhatsApp'),
    customerName: senderName || (handleMatch ? handleMatch[1] : 'New Customer'),
    contact: contact || (phoneMatch ? phoneMatch[1] : ''),
    socialHandle: socialHandle || (handleMatch ? `@${handleMatch[1]}` : ''),
    deliveryDate,
    urgent,
    items,
    paymentStatus: 'Pending',
    advancePaid: 0,
    paymentMode: 'UPI',
    notes: raw.slice(0, 300),
    parserMode: 'browser_local_extractor'
  };
}

async function api(path, options = {}) {
  if (runtimeMode === 'server') {
    const res = await fetch(path, {
      headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
      ...options
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
    return data;
  }

  // Static GitHub Pages browser-local fallback
  const body = options.body ? JSON.parse(options.body) : {};
  if (path === '/api/orders' && options.method === 'POST') {
    const id = `ORD-${(body.orderDate || todayIso()).slice(0, 7)}-${String(appState.orders.length + 1).padStart(3, '0')}`;
    const newOrder = {
      ...body,
      id,
      stage: STAGES[0],
      stageEnteredAt: new Date().toISOString(),
      archived: false,
      updatedAt: new Date().toISOString(),
      timeline: [{ from: null, to: STAGES[0], at: new Date().toISOString(), note: `Created via ${body.channel}` }],
      undoSnapshot: null
    };
    appState.orders.unshift(newOrder);
    if (body.inboxMessageId) {
      const m = appState.inbox.find(x => x.id === body.inboxMessageId);
      if (m) { m.status = 'converted'; m.linkedOrderId = id; }
    }
    saveStaticState();
    return { order: newOrder, state: appState };
  }

  const ordMatch = path.match(/^\/api\/orders\/([^/]+)(?:\/(stage|payment|undo|archive|send-update))?$/);
  if (ordMatch) {
    const id = decodeURIComponent(ordMatch[1]);
    const act = ordMatch[2] || '';
    const order = appState.orders.find(o => o.id === id);
    if (!order) throw new Error('Order not found');
    if (options.method === 'PATCH' && !act) {
      Object.assign(order, body, { updatedAt: new Date().toISOString() });
    } else if (act === 'stage') {
      order.undoSnapshot = { kind: 'stage', stage: order.stage, stageEnteredAt: order.stageEnteredAt, updatedAt: order.updatedAt, timelineLength: order.timeline.length };
      const now = new Date().toISOString();
      order.timeline.push({ from: order.stage, to: body.stage, at: now });
      order.stage = body.stage;
      order.stageEnteredAt = now;
      order.updatedAt = now;
    } else if (act === 'payment') {
      order.undoSnapshot = { kind: 'payment', paymentStatus: order.paymentStatus, advancePaid: order.advancePaid, paymentMode: order.paymentMode, updatedAt: order.updatedAt };
      const tot = orderTotal(order);
      order.paymentStatus = body.paymentStatus;
      order.advancePaid = body.paymentStatus === 'Paid' ? tot : (body.paymentStatus === 'Partial' ? Number(body.advancePaid) || 0 : 0);
      if (body.paymentMode) order.paymentMode = body.paymentMode;
      order.updatedAt = new Date().toISOString();
    } else if (act === 'undo' && order.undoSnapshot) {
      const s = order.undoSnapshot;
      if (s.kind === 'stage') {
        order.stage = s.stage;
        order.stageEnteredAt = s.stageEnteredAt;
        order.updatedAt = s.updatedAt;
        order.timeline = order.timeline.slice(0, s.timelineLength);
      } else {
        order.paymentStatus = s.paymentStatus;
        order.advancePaid = s.advancePaid;
        order.paymentMode = s.paymentMode;
        order.updatedAt = s.updatedAt;
      }
      order.undoSnapshot = null;
    } else if (act === 'archive') {
      order.archived = body.archived !== undefined ? body.archived : !order.archived;
    } else if (act === 'send-update') {
      const text = `Hi ${order.customerName}! Update on your order ${order.id}: status is ${order.stage}.`;
      const num = String(order.contact || '').replace(/\D/g, '');
      return {
        sentVia: order.channel === 'WhatsApp' ? 'wa_me_link' : 'clipboard_ready',
        waUrl: order.channel === 'WhatsApp' && num ? `https://wa.me/${num.length === 10 ? '91' + num : num}?text=${encodeURIComponent(text)}` : undefined,
        messageText: text
      };
    }
    saveStaticState();
    return { order, state: appState };
  }

  if (path === '/api/procurement' && options.method === 'POST') {
    const item = { ...body, id: `PUR-${Date.now()}` };
    appState.purchases.unshift(item);
    saveStaticState();
    return { purchase: item, state: appState };
  }
  const purMatch = path.match(/^\/api\/procurement\/([^/]+)$/);
  if (purMatch) {
    const pid = decodeURIComponent(purMatch[1]);
    const idx = appState.purchases.findIndex(p => p.id === pid);
    if (options.method === 'PATCH' && idx > -1) Object.assign(appState.purchases[idx], body);
    if (options.method === 'DELETE' && idx > -1) appState.purchases.splice(idx, 1);
    saveStaticState();
    return { state: appState };
  }
  if (path === '/api/settings' && options.method === 'PATCH') {
    if (body.expectedDays) Object.assign(appState.settings.expectedDays, body.expectedDays);
    if (body.appearance) Object.assign(appState.settings.appearance, body.appearance);
    if (body.upiId !== undefined) appState.settings.upiId = body.upiId;
    if (body.businessPhone !== undefined) appState.settings.businessPhone = body.businessPhone;
    if (body.compliance) {
      appState.settings.compliance = { ...(appState.settings.compliance || {}), ...body.compliance, dataResidency: 'India (On-Device / Local Server Only)' };
    }
    saveStaticState();
    return { settings: appState.settings, state: appState };
  }
  if (path === '/api/customers/erase' && options.method === 'POST') {
    const key = String(body.key || '').toLowerCase();
    for (const o of appState.orders || []) {
      if ([o.contact, o.socialHandle, o.customerName].some(v => String(v || '').toLowerCase() === key)) {
        o.customerName = 'Erased Customer (DPDP)';
        o.contact = '';
        o.socialHandle = '';
        o.notes = '[PII erased per DPDP Act 2023 Section 12; financial record retained for GST compliance]';
        o.dpdpErasedAt = new Date().toISOString();
      }
    }
    for (const m of appState.inbox || []) {
      if ([m.contact, m.socialHandle, m.senderName].some(v => String(v || '').toLowerCase() === key)) {
        m.senderName = 'Erased Customer (DPDP)';
        m.contact = '';
        m.socialHandle = '';
        m.message = '[Message PII erased per DPDP Act 2023]';
      }
    }
    saveStaticState();
    return { erased: true, state: appState };
  }
  if (path === '/api/channels/whatsapp/request-otp') {
    const code = String(Math.floor(100000 + Math.random() * 900000));
    appState.channels.whatsapp = { ...appState.channels.whatsapp, phone: body.phone, businessName: body.businessName || 'My Business', otpPending: true, _localOtp: code };
    saveStaticState();
    return { success: true, deliveryMode: 'local_sandbox', previewOtp: code, channels: appState.channels };
  }
  if (path === '/api/channels/whatsapp/verify-otp') {
    if (String(body.otp).trim() !== appState.channels.whatsapp._localOtp) throw new Error('Invalid OTP');
    appState.channels.whatsapp.connected = true;
    appState.channels.whatsapp.otpVerified = true;
    appState.channels.whatsapp.otpPending = false;
    delete appState.channels.whatsapp._localOtp;
    saveStaticState();
    return { verified: true, channels: appState.channels };
  }
  if (path === '/api/channels/connect') {
    if (body.provider === 'instagram') appState.channels.instagram = { connected: true, handle: body.handle, accountId: body.accountId, pageName: body.pageName };
    if (body.provider === 'facebook') appState.channels.facebook = { connected: true, pageName: body.pageName, pageId: body.accountId };
    saveStaticState();
    return { connected: true, channels: appState.channels };
  }
  if (path === '/api/channels/disconnect') {
    appState.channels[body.provider] = { connected: false };
    saveStaticState();
    return { disconnected: true, channels: appState.channels };
  }
  if (path === '/api/inbox/simulate') {
    const ch = body.channel || 'WhatsApp';
    appState.inbox.unshift({
      id: `MSG-${Date.now().toString().slice(-4)}`,
      channel: ch,
      senderName: ch === 'Instagram' ? 'Rohan Desai' : 'Meera Joshi',
      contact: '9825109812',
      socialHandle: ch === 'Instagram' ? '@rohan.desai.art' : '+91 98251 09812',
      message: 'Hi! Need 2 Gift Hamper Large and 4 Soy Candle 200g in 3 days. Urgent please!',
      receivedAt: new Date().toISOString(),
      status: 'unread',
      linkedOrderId: null
    });
    saveStaticState();
    return { state: appState };
  }
  if (path === '/api/parse-chat') {
    return clientHeuristicParse(body.text, body.channel, body.senderName, body.contact, body.socialHandle);
  }
  if (path === '/api/backups/now') {
    const stamp = new Date().toISOString().slice(0, 10);
    const blob = new Blob([JSON.stringify(appState, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `OrderFlow_Backup_${stamp}.json`;
    a.click();
    return { backups: [] };
  }
  return { state: appState };
}

// --- TOASTS WITH UNDO ---
function showToast(message, undoOrderId = null) {
  const stack = document.getElementById('toast-stack');
  const toast = document.createElement('div');
  toast.className = 'toast';
  const span = document.createElement('span');
  span.textContent = message;
  toast.appendChild(span);

  if (undoOrderId) {
    const btn = document.createElement('button');
    btn.className = 'toast-undo';
    btn.textContent = 'Undo';
    btn.onclick = async () => {
      try {
        const res = await api(`/api/orders/${encodeURIComponent(undoOrderId)}/undo`, { method: 'POST' });
        appState = res.state;
        toast.remove();
        render();
        showToast(`Undid last change on ${undoOrderId}`);
      } catch (e) {
        showToast(e.message);
      }
    };
    toast.appendChild(btn);
  }

  stack.appendChild(toast);
  setTimeout(() => { toast.remove(); }, 6000);
}

// --- MODAL SYSTEM (FOCUS TRAP + ESCAPE) ---
let lastFocusedBeforeModal = null;

function handleModalKeydown(e) {
  const backdrop = document.getElementById('modal-backdrop');
  if (!backdrop || backdrop.hidden) return;
  if (e.key === 'Escape') {
    e.preventDefault();
    closeModal();
    return;
  }
  if (e.key === 'Tab') {
    const card = document.getElementById('modal-card');
    const focusable = Array.from(
      card.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')
    ).filter(el => el.offsetParent !== null);
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  }
}

document.addEventListener('keydown', handleModalKeydown);

function openModal(title, htmlContent) {
  if (document.getElementById('modal-backdrop').hidden) {
    lastFocusedBeforeModal = document.activeElement;
  }
  document.getElementById('modal-title').textContent = title;
  document.getElementById('modal-body').innerHTML = htmlContent;
  document.getElementById('modal-backdrop').hidden = false;
  const card = document.getElementById('modal-card');
  const firstInput = card.querySelector('input:not([type="hidden"]), select, textarea, button');
  if (firstInput) firstInput.focus();
}

function closeModal() {
  document.getElementById('modal-backdrop').hidden = true;
  document.getElementById('modal-body').innerHTML = '';
  if (lastFocusedBeforeModal && typeof lastFocusedBeforeModal.focus === 'function') {
    lastFocusedBeforeModal.focus();
    lastFocusedBeforeModal = null;
  }
}

// --- APPEARANCE APPLICATION ---
function applyAppearance() {
  const ap = appState?.settings?.appearance || { mode: 'light', palette: 'graphite', accent: 'purple' };
  const root = document.documentElement;
  root.setAttribute('data-mode', ap.mode || 'light');
  root.setAttribute('data-palette', ap.palette || 'graphite');
  root.setAttribute('data-accent', ap.accent || 'purple');

  const isDark = ap.mode === 'dark';
  document.getElementById('sidebar-dark-icon').textContent = isDark ? '☀' : '🌙';
  document.getElementById('sidebar-dark-label').textContent = isDark ? 'Light mode' : 'Dark mode';
}

function updateSidebarBadges() {
  const unreadInbox = (appState.inbox || []).filter(m => m.status === 'unread').length;
  const inboxBadge = document.getElementById('nav-inbox-badge');
  inboxBadge.textContent = unreadInbox;
  inboxBadge.hidden = unreadInbox === 0;

  const activeOrders = (appState.orders || []).filter(o => !o.archived).length;
  document.getElementById('nav-orders-badge').textContent = activeOrders;

  const ch = appState.channels || {};
  document.getElementById('sidebar-channel-pills').innerHTML = `
    <span class="ch-pill ${ch.whatsapp?.connected ? 'live' : ''}">WA ${ch.whatsapp?.connected ? '●' : '○'}</span>
    <span class="ch-pill ${ch.instagram?.connected ? 'live' : ''}">IG ${ch.instagram?.connected ? '●' : '○'}</span>
    <span class="ch-pill ${ch.facebook?.connected ? 'live' : ''}">FB ${ch.facebook?.connected ? '●' : '○'}</span>
  `;
}

// --- VIEW 1: DASHBOARD ---
function renderDashboard() {
  const activeOrders = (appState.orders || []).filter(o => !o.archived);
  const purchases = appState.purchases || [];

  const monthOrders = activeOrders.filter(o => (o.orderDate || '').startsWith(dashboardMonth));
  const monthSales = monthOrders.reduce((s, o) => s + orderPaid(o), 0);
  const monthPurchases = purchases.filter(p => (p.purchaseDate || '').startsWith(dashboardMonth));
  const monthExp = monthPurchases.reduce((s, p) => s + (Number(p.totalPaid) || 0), 0);
  const monthProfit = monthSales - monthExp;
  const monthOpen = monthOrders.filter(o => o.stage !== 'Dispatched').length;

  const tillSales = activeOrders.reduce((s, o) => s + orderPaid(o), 0);
  const tillExp = purchases.reduce((s, p) => s + (Number(p.totalPaid) || 0), 0);
  const tillProfit = tillSales - tillExp;
  const tillOpen = activeOrders.filter(o => o.stage !== 'Dispatched').length;

  const unpaidOrders = activeOrders.filter(o => orderBalance(o) > 0);
  const unpaidTotal = unpaidOrders.reduce((s, o) => s + orderBalance(o), 0);

  // 6 months ending on dashboardMonth
  const months6 = [];
  for (let i = 5; i >= 0; i--) {
    const ym = shiftMonth(dashboardMonth, -i);
    const sales = activeOrders
      .filter(o => (o.orderDate || '').startsWith(ym))
      .reduce((s, o) => s + orderPaid(o), 0);
    const expenses = purchases
      .filter(p => (p.purchaseDate || '').startsWith(ym))
      .reduce((s, p) => s + (Number(p.totalPaid) || 0), 0);
    const [yy, mm] = ym.split('-').map(Number);
    const label = new Date(yy, mm - 1, 1).toLocaleDateString('en-IN', { month: 'short' });
    months6.push({ ym, label, sales, expenses, net: sales - expenses });
  }
  const maxBar = Math.max(1000, ...months6.flatMap(m => [m.sales, m.expenses]));

  // Best sellers this month
  const productCount = new Map();
  for (const o of monthOrders) {
    for (const it of o.items || []) {
      productCount.set(it.product, (productCount.get(it.product) || 0) + (Number(it.qty) || 0));
    }
  }
  const bestSellers = Array.from(productCount.entries()).sort((a, b) => b[1] - a[1]).slice(0, 5);

  // Top expenses this month
  const expCount = new Map();
  for (const p of monthPurchases) {
    expCount.set(p.materialName, (expCount.get(p.materialName) || 0) + (Number(p.totalPaid) || 0));
  }
  const topExpenses = Array.from(expCount.entries()).sort((a, b) => b[1] - a[1]).slice(0, 5);

  // Channel split (this month)
  const channelStats = CHANNELS.map(ch => {
    const list = monthOrders.filter(o => (o.channel || 'WhatsApp') === ch);
    return {
      ch,
      count: list.length,
      value: list.reduce((s, o) => s + orderTotal(o), 0)
    };
  });

  // Build SVG grouped bar chart
  const svgW = 760;
  const svgH = 180;
  const colW = svgW / 6;
  const barsSvg = months6.map((m, idx) => {
    const xBase = idx * colW + 26;
    const sH = Math.round((m.sales / maxBar) * 135);
    const eH = Math.round((m.expenses / maxBar) * 135);
    const isLoss = m.net < 0;
    return `
      <g class="chart-group">
        <title>${escapeHtml(m.label)}: Sales ${formatINR(m.sales)} | Expenses ${formatINR(m.expenses)} | ${isLoss ? 'Loss' : 'Profit'} ${formatINR(Math.abs(m.net))}</title>
        <rect x="${xBase}" y="${145 - sH}" width="22" height="${Math.max(2, sH)}" rx="4" fill="#2563eb" />
        <rect x="${xBase + 26}" y="${145 - eH}" width="22" height="${Math.max(2, eH)}" rx="4" fill="#ef4444" />
        <text x="${xBase + 24}" y="162" text-anchor="middle" font-size="11.5" font-weight="700" fill="currentColor">${escapeHtml(m.label)}</text>
        <text x="${xBase + 24}" y="175" text-anchor="middle" font-size="10.5" font-weight="700" fill="${isLoss ? '#dc2626' : '#059669'}">${isLoss ? 'Loss' : 'Profit'} ${formatINR(Math.abs(m.net))}</text>
      </g>
    `;
  }).join('');

  return `
    <div class="month-nav">
      <button class="btn btn-secondary btn-sm" id="dash-prev-month" type="button" aria-label="Previous month">‹</button>
      <div class="month-label">${escapeHtml(monthTitle(dashboardMonth))}</div>
      <button class="btn btn-secondary btn-sm" id="dash-next-month" type="button" aria-label="Next month">›</button>
      <span class="text-muted text-sm">${runtimeMode === 'static' ? '· Browser Local Mode (GitHub Pages)' : '· Connected to Local OMS Server'}</span>
    </div>

    <div class="grid-2">
      <div class="card">
        <div class="kpi-card-title">
          <span>This month</span>
          <span class="badge ${monthProfit >= 0 ? 'badge-profit' : 'badge-loss'}">${monthProfit >= 0 ? '↗ Profit' : '↘ Loss'}</span>
        </div>
        <div class="kpi-big">${formatINR(monthProfit)}</div>
        <div class="kpi-rows">
          <div class="kpi-row"><span>Total sales (received)</span><strong>${formatINR(monthSales)}</strong></div>
          <div class="kpi-row"><span>Total expenses</span><strong>${formatINR(monthExp)}</strong></div>
          <div class="kpi-row"><span>Total orders</span><strong>${monthOrders.length}</strong></div>
          <div class="kpi-row"><span>Open orders (placed this month)</span><strong>${monthOpen}</strong></div>
        </div>
      </div>

      <div class="card">
        <div class="kpi-card-title">
          <span>Till date</span>
          <span class="badge ${tillProfit >= 0 ? 'badge-profit' : 'badge-loss'}">${tillProfit >= 0 ? '↗ Profit' : '↘ Loss'}</span>
        </div>
        <div class="kpi-big">${formatINR(tillProfit)}</div>
        <div class="kpi-rows">
          <div class="kpi-row"><span>Total sales (received)</span><strong>${formatINR(tillSales)}</strong></div>
          <div class="kpi-row"><span>Total expenses</span><strong>${formatINR(tillExp)}</strong></div>
          <div class="kpi-row"><span>Total orders</span><strong>${activeOrders.length}</strong></div>
          <div class="kpi-row"><span>Open orders (all)</span><strong>${tillOpen}</strong></div>
        </div>
      </div>
    </div>

    <div class="pending-banner" id="dash-unpaid-banner" role="button" tabindex="0" aria-label="Payments still to receive: ${formatINR(unpaidTotal)} across ${unpaidOrders.length} orders. Activate to filter unpaid orders.">
      <div>
        <strong>💳 Payments still to receive</strong>
        <span class="text-muted text-sm"> (${unpaidOrders.length} orders, not fully in sales yet — click to view)</span>
      </div>
      <div class="pending-banner-amount">${formatINR(unpaidTotal)}</div>
    </div>

    <div class="grid-4 mb-3">
      ${channelStats.map(cs => `
        <div class="card">
          <div class="flex-between">
            ${channelBadgeHtml(cs.ch)}
            <span class="text-muted text-xs">${cs.count} orders</span>
          </div>
          <div class="fw-bold mt-2">${formatINR(cs.value)}</div>
        </div>
      `).join('')}
    </div>

    <div class="card mb-3">
      <div class="flex-between mb-1">
        <strong>Sales and expenses, last 6 months</strong>
        <span class="text-muted text-xs">Hover a bar group for details</span>
      </div>
      <div class="chart-legend">
        <span><span class="legend-dot" style="background:#2563eb"></span>Sales</span>
        <span><span class="legend-dot" style="background:#ef4444"></span>Expenses</span>
      </div>
      <div class="chart-wrap">
        <svg class="chart-svg" role="img" aria-label="Sales and expenses for the last 6 months" viewBox="0 0 ${svgW} ${svgH}" preserveAspectRatio="xMidYMid meet">
          <line x1="10" y1="145" x2="${svgW - 10}" y2="145" stroke="currentColor" stroke-opacity="0.14" />
          ${barsSvg}
        </svg>
      </div>
    </div>

    <div class="grid-2">
      <div class="card">
        <strong class="mb-2" style="display:block">Best sellers this month</strong>
        ${bestSellers.length ? `<div class="kpi-rows">${bestSellers.map(([name, qty]) => `
          <div class="kpi-row"><span>${escapeHtml(name)}</span><strong>${qty} pieces</strong></div>
        `).join('')}</div>` : '<p class="text-muted text-sm">No orders placed in this month yet.</p>'}
      </div>

      <div class="card">
        <strong class="mb-2" style="display:block">Top expenses this month</strong>
        ${topExpenses.length ? `<div class="kpi-rows">${topExpenses.map(([name, amt]) => `
          <div class="kpi-row"><span>${escapeHtml(name)}</span><strong>${formatINR(amt)}</strong></div>
        `).join('')}</div>` : '<p class="text-muted text-sm">No purchases logged in this month yet.</p>'}
      </div>
    </div>
  `;
}

// --- VIEW 2: SOCIAL INBOX & CHANNELS (WA OTP + INSTA/FB LOGIN) ---
function renderInbox() {
  const ch = appState.channels || {};
  const wa = ch.whatsapp || {};
  const ig = ch.instagram || {};
  const fb = ch.facebook || {};
  const wh = ch.webhook || {};

  const messages = (appState.inbox || []).filter(m => {
    if (inboxFilter === 'unread') return m.status === 'unread';
    if (['WhatsApp', 'Instagram', 'Facebook'].includes(inboxFilter)) return m.channel === inboxFilter;
    return true;
  });

  return `
    <div class="grid-3 mb-3">
      <!-- WhatsApp OTP Card -->
      <div class="card">
        <div class="flex-between mb-2">
          ${channelBadgeHtml('WhatsApp')}
          <span class="badge ${wa.connected ? 'badge-profit' : 'badge-neutral'}">${wa.connected ? '● Connected (OTP Verified)' : 'Not connected'}</span>
        </div>
        ${wa.connected ? `
          <div class="text-sm"><strong>${escapeHtml(wa.businessName || 'WhatsApp Business')}</strong></div>
          <div class="text-muted text-sm mt-1">${escapeHtml(wa.phone)}</div>
          <div class="mt-2 flex-row">
            <button class="btn btn-secondary btn-sm" data-sim-channel="WhatsApp" type="button">+ Test WA Order Msg</button>
            <button class="btn btn-danger btn-sm" data-disconnect="whatsapp" type="button">Disconnect</button>
          </div>
        ` : `
          <div class="text-muted text-sm mb-2">Verify your WhatsApp Business number with a 6-digit OTP.</div>
          <input class="input mb-1" id="wa-phone-input" aria-label="WhatsApp Business phone number" placeholder="e.g. +91 98250 11204" value="${escapeHtml(wa.phone || '')}" />
          <input class="input mb-2" id="wa-biz-input" aria-label="Business name" placeholder="Business name (optional)" value="${escapeHtml(wa.businessName || '')}" />
          ${wa.otpPending ? `
            <div class="flex-row mb-2">
              <input class="input" id="wa-otp-input" aria-label="6-digit WhatsApp verification OTP" placeholder="Enter 6-digit OTP" maxlength="6" />
              <button class="btn btn-primary btn-sm" id="btn-wa-verify-otp" type="button">Verify OTP</button>
            </div>
          ` : ''}
          <button class="btn btn-primary btn-sm" id="btn-wa-send-otp" type="button">${wa.otpPending ? 'Resend OTP' : 'Send OTP'}</button>
        `}
      </div>

      <!-- Instagram Login Card -->
      <div class="card">
        <div class="flex-between mb-2">
          ${channelBadgeHtml('Instagram')}
          <span class="badge ${ig.connected ? 'badge-profit' : 'badge-neutral'}">${ig.connected ? '● Logged In' : 'Not connected'}</span>
        </div>
        ${ig.connected ? `
          <div class="text-sm"><strong>${escapeHtml(ig.handle)}</strong></div>
          <div class="text-muted text-sm mt-1">IG Account ID: ${escapeHtml(ig.accountId || 'Local Link')}</div>
          <div class="mt-2 flex-row">
            <button class="btn btn-secondary btn-sm" data-sim-channel="Instagram" type="button">+ Test IG DM</button>
            <button class="btn btn-danger btn-sm" data-disconnect="instagram" type="button">Logout</button>
          </div>
        ` : `
          <div class="text-muted text-sm mb-2">Login with your Instagram Business account to sync DMs into orders.</div>
          <button class="btn btn-primary btn-sm" id="btn-ig-login-open" type="button">Login with Instagram</button>
        `}
      </div>

      <!-- Facebook Login Card -->
      <div class="card">
        <div class="flex-between mb-2">
          ${channelBadgeHtml('Facebook')}
          <span class="badge ${fb.connected ? 'badge-profit' : 'badge-neutral'}">${fb.connected ? '● Logged In' : 'Not connected'}</span>
        </div>
        ${fb.connected ? `
          <div class="text-sm"><strong>${escapeHtml(fb.pageName)}</strong></div>
          <div class="text-muted text-sm mt-1">Page ID: ${escapeHtml(fb.pageId || 'Local Link')}</div>
          <div class="mt-2 flex-row">
            <button class="btn btn-secondary btn-sm" data-sim-channel="Facebook" type="button">+ Test FB Msg</button>
            <button class="btn btn-danger btn-sm" data-disconnect="facebook" type="button">Logout</button>
          </div>
        ` : `
          <div class="text-muted text-sm mb-2">Login with your Facebook Page to capture Messenger & Marketplace orders.</div>
          <button class="btn btn-primary btn-sm" id="btn-fb-login-open" type="button">Login with Facebook</button>
        `}
      </div>
    </div>

    <div class="card mb-3">
      <div class="flex-between">
        <div>
          <strong>🔗 Meta Cloud Webhook Endpoint</strong>
          <div class="text-muted text-sm mt-1">
            Callback URL: <code>${escapeHtml(location.origin)}/api/webhooks/meta</code> · Verify Token: <code>${escapeHtml(wh.verifyToken || 'devibe_orderflow_verify_2026')}</code> · Events logged: <strong>${wh.eventsReceived || 0}</strong>
          </div>
        </div>
        <div class="flex-row">
          <button class="btn btn-secondary btn-sm" data-sim-channel="WhatsApp" type="button">Simulate WA</button>
          <button class="btn btn-secondary btn-sm" data-sim-channel="Instagram" type="button">Simulate IG</button>
          <button class="btn btn-secondary btn-sm" data-sim-channel="Facebook" type="button">Simulate FB</button>
        </div>
      </div>
    </div>

    <div class="chip-row mb-2">
      ${['all', 'unread', 'WhatsApp', 'Instagram', 'Facebook'].map(f => `
        <button class="chip ${inboxFilter === f ? 'active' : ''}" data-inbox-filter="${f}" type="button">
          ${f === 'all' ? 'All messages' : f === 'unread' ? 'Unread' : f}
        </button>
      `).join('')}
    </div>

    ${messages.length === 0 ? '<div class="card text-muted">No messages match this filter.</div>' : messages.map(m => `
      <div class="order-card">
        <div class="order-card-head">
          <div>
            <div class="flex-row">
              ${channelBadgeHtml(m.channel)}
              <strong>${escapeHtml(m.senderName)}</strong>
              <span class="text-muted text-sm">${escapeHtml(m.socialHandle || m.contact)}</span>
            </div>
            <div class="text-muted text-xs mt-1">${formatDateTime(m.receivedAt)}</div>
          </div>
          <span class="badge ${m.status === 'converted' ? 'badge-profit' : m.status === 'unread' ? 'badge-urgent' : 'badge-neutral'}">
            ${m.status === 'converted' ? `Converted · ${escapeHtml(m.linkedOrderId)}` : escapeHtml(m.status)}
          </span>
        </div>
        <div class="mt-2">${escapeHtml(m.message)}</div>
        <div class="order-card-foot">
          <div class="flex-row">
            ${m.linkedOrderId
              ? `<button class="btn btn-secondary btn-sm" data-open-order="${escapeHtml(m.linkedOrderId)}" type="button">View Order ${escapeHtml(m.linkedOrderId)}</button>`
              : `<button class="btn btn-primary btn-sm" data-convert-msg="${escapeHtml(m.id)}" type="button">✨ Extract & Create Order</button>`
            }
            <button class="btn btn-secondary btn-sm" data-reply-msg="${escapeHtml(m.id)}" type="button">Reply</button>
          </div>
        </div>
      </div>
    `).join('')}
  `;
}

// --- VIEW 3: ORDERS ---
function getFilteredOrders() {
  const list = (appState.orders || []).filter(o => {
    if (Boolean(o.archived) !== Boolean(orderFilters.archived)) return false;
    const h = getOrderHealth(o);

    if (orderFilters.quickChip === 'attention' && !h.needsAttention) return false;
    if (orderFilters.quickChip === 'overdue' && !h.isOverdue) return false;
    if (orderFilters.quickChip === 'today' && !h.isDueToday) return false;
    if (orderFilters.quickChip === 'risk' && !h.isAtRisk) return false;
    if (orderFilters.quickChip === 'delayed' && !h.isDelayed) return false;
    if (orderFilters.quickChip === 'unpaid' && orderBalance(o) <= 0) return false;

    if (orderFilters.channel !== 'all' && o.channel !== orderFilters.channel) return false;
    if (orderFilters.status !== 'all' && o.stage !== orderFilters.status) return false;
    if (orderFilters.payment !== 'all' && o.paymentStatus !== orderFilters.payment) return false;
    if (orderFilters.from && o.deliveryDate < orderFilters.from) return false;
    if (orderFilters.to && o.deliveryDate > orderFilters.to) return false;

    if (orderFilters.search.trim()) {
      const q = orderFilters.search.trim().toLowerCase();
      const hay = [
        o.id, o.customerName, o.contact, o.socialHandle, o.channel, o.notes,
        ...(o.items || []).map(i => `${i.product} ${i.size}`)
      ].join(' ').toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  list.sort((a, b) => {
    if (orderFilters.sort === 'urgent') {
      const diff = getOrderHealth(b).urgencyScore - getOrderHealth(a).urgencyScore;
      if (diff !== 0) return diff;
      return a.deliveryDate.localeCompare(b.deliveryDate);
    }
    if (orderFilters.sort === 'delivery') return a.deliveryDate.localeCompare(b.deliveryDate);
    if (orderFilters.sort === 'newest') return b.orderDate.localeCompare(a.orderDate);
    if (orderFilters.sort === 'highest') return orderTotal(b) - orderTotal(a);
    return 0;
  });

  return list;
}

function renderOrders() {
  const filtered = getFilteredOrders();
  const totalUnarchived = (appState.orders || []).filter(o => !o.archived).length;

  return `
    <div class="filter-bar">
      <div class="filter-top">
        <input class="input search-box" id="ord-search" aria-label="Search orders by ID, customer, phone, handle, product, or size" placeholder="Search order ID, customer, phone, @handle, product, size..." value="${escapeHtml(orderFilters.search)}" />
        <select class="select" id="ord-sort" aria-label="Sort orders" style="width:200px">
          <option value="urgent" ${orderFilters.sort === 'urgent' ? 'selected' : ''}>Most urgent first</option>
          <option value="delivery" ${orderFilters.sort === 'delivery' ? 'selected' : ''}>Earliest delivery</option>
          <option value="newest" ${orderFilters.sort === 'newest' ? 'selected' : ''}>Newest orders</option>
          <option value="highest" ${orderFilters.sort === 'highest' ? 'selected' : ''}>Highest amount</option>
        </select>
      </div>

      <div class="chip-row">
        ${[
          ['all', 'All'],
          ['attention', 'Needs attention'],
          ['overdue', 'Overdue'],
          ['today', 'Due today'],
          ['risk', 'At risk'],
          ['delayed', 'Delayed'],
          ['unpaid', 'Payment pending']
        ].map(([k, lbl]) => `
          <button class="chip ${orderFilters.quickChip === k ? 'active' : ''}" data-quick-chip="${k}" aria-pressed="${orderFilters.quickChip === k}" type="button">${lbl}</button>
        `).join('')}
        <span class="text-muted text-xs">| Channel:</span>
        ${['all', ...CHANNELS].map(c => `
          <button class="chip ${orderFilters.channel === c ? 'active' : ''}" data-ch-chip="${c}" aria-pressed="${orderFilters.channel === c}" type="button">${c === 'all' ? 'All' : c}</button>
        `).join('')}
      </div>

      <div class="filter-top">
        <select class="select" id="ord-status-filter" aria-label="Filter by order status" style="width:175px">
          <option value="all">All statuses</option>
          ${STAGES.map(s => `<option value="${s}" ${orderFilters.status === s ? 'selected' : ''}>${s}</option>`).join('')}
        </select>
        <select class="select" id="ord-pay-filter" aria-label="Filter by payment status" style="width:165px">
          <option value="all">Any payment</option>
          <option value="Pending" ${orderFilters.payment === 'Pending' ? 'selected' : ''}>Pending</option>
          <option value="Partial" ${orderFilters.payment === 'Partial' ? 'selected' : ''}>Partial</option>
          <option value="Paid" ${orderFilters.payment === 'Paid' ? 'selected' : ''}>Paid</option>
        </select>
        <input class="input" type="date" id="ord-from" aria-label="Delivery date from" value="${escapeHtml(orderFilters.from)}" title="Delivery from" style="width:155px" />
        <input class="input" type="date" id="ord-to" aria-label="Delivery date to" value="${escapeHtml(orderFilters.to)}" title="Delivery to" style="width:155px" />
        <label class="chip ${orderFilters.archived ? 'active' : ''}">
          <input type="checkbox" class="sr-only" id="ord-archived" ${orderFilters.archived ? 'checked' : ''} /> Archived
        </label>
        <button class="btn btn-ghost btn-sm" id="ord-clear" type="button">Clear filters</button>
        <span class="text-muted text-sm" style="margin-left:auto">${filtered.length} of ${totalUnarchived} orders</span>
      </div>
    </div>

    ${filtered.length === 0 ? '<div class="card text-muted">No orders match these filters.</div>' : filtered.map(o => {
      const h = getOrderHealth(o);
      const total = orderTotal(o);
      const bal = orderBalance(o);
      const stageIdx = STAGES.indexOf(o.stage);
      const nextStage = stageIdx < STAGES.length - 1 ? STAGES[stageIdx + 1] : null;
      const itemsText = (o.items || []).map(i => `${i.qty} × ${i.product}${i.size ? ` (${i.size})` : ''}`).join(', ');

      return `
        <div class="order-card" role="button" tabindex="0" aria-label="Open order ${escapeHtml(o.id)} for ${escapeHtml(o.customerName)}" data-open-order="${escapeHtml(o.id)}">
          <div class="order-card-head">
            <div>
              <div class="order-id-meta">${escapeHtml(o.id)} · ${formatShortDate(o.orderDate)}</div>
              <div class="order-customer">
                <span>${escapeHtml(o.customerName)}</span>
                ${channelBadgeHtml(o.channel)}
                ${o.notes ? `<span class="badge badge-neutral" title="${escapeHtml(o.notes)}">ℹ Notes</span>` : ''}
              </div>
            </div>
            <div class="order-price">${formatINR(total)}</div>
          </div>

          <div class="order-items-line">${escapeHtml(itemsText)}</div>

          <div class="flex-row">
            <span class="badge badge-info">${escapeHtml(o.stage)}</span>
            ${h.isDelayed ? '<span class="badge badge-warn">Delayed</span>' : ''}
            ${h.isAtRisk && !h.isOverdue ? '<span class="badge badge-warn">At risk</span>' : ''}
            ${o.urgent ? '<span class="badge badge-urgent">Urgent</span>' : ''}
            ${h.isOverdue ? '<span class="badge badge-urgent">Overdue</span>' : ''}
          </div>

          <div class="next-step-box">→ Next: ${escapeHtml(STAGE_NEXT_HINTS[o.stage] || '')}</div>

          ${h.isOverdue ? `<div class="warning-line danger">⚠ Overdue — delivery was due ${Math.abs(h.daysToDelivery)} day(s) ago</div>` : ''}
          ${h.isDelayed ? `<div class="warning-line">⚠ In ${escapeHtml(o.stage)} for ${h.stageDays} day(s) — expected ${h.expectedForStage}</div>` : ''}

          <div class="order-card-foot">
            <div class="flex-row">
              <span class="badge ${h.isOverdue ? 'badge-urgent' : h.isDueToday ? 'badge-warn' : 'badge-neutral'}">Delivery ${formatShortDate(o.deliveryDate)} · ${h.deliveryLabel}</span>
              <span class="badge ${o.paymentStatus === 'Paid' ? 'badge-profit' : o.paymentStatus === 'Partial' ? 'badge-warn' : 'badge-loss'}">
                ${o.paymentStatus === 'Paid' ? `Paid · ${escapeHtml(o.paymentMode || 'UPI')}` : o.paymentStatus === 'Partial' ? `Partial · ${formatINR(bal)} due` : 'Payment pending'}
              </span>
            </div>
            <div class="flex-row" data-stop-prop="true">
              ${bal > 0 ? `<button class="btn btn-success btn-sm" data-mark-paid="${escapeHtml(o.id)}" type="button">Mark Paid</button>` : ''}
              ${nextStage ? `<button class="btn btn-secondary btn-sm" data-move-next="${escapeHtml(o.id)}" data-next-stage="${escapeHtml(nextStage)}" type="button">Move to next →</button>` : ''}
            </div>
          </div>
        </div>
      `;
    }).join('')}
  `;
}

// --- VIEW 4: KANBAN BOARD ---
function renderBoard() {
  const active = (appState.orders || []).filter(o => !o.archived);
  return `
    <div class="kanban-board">
      ${STAGES.map((stage, idx) => {
        const colOrders = active.filter(o => o.stage === stage);
        const unpaidCount = colOrders.filter(o => orderBalance(o) > 0).length;
        const nextStage = idx < STAGES.length - 1 ? STAGES[idx + 1] : null;
        return `
          <div class="kanban-col" data-kanban-stage="${escapeHtml(stage)}">
            <div class="kanban-col-head">
              <span>${escapeHtml(stage)}</span>
              <span class="badge badge-neutral">${colOrders.length}${unpaidCount ? ` · ${unpaidCount} unpaid` : ''}</span>
            </div>
            ${colOrders.map(o => {
              const h = getOrderHealth(o);
              const bal = orderBalance(o);
              const summary = (o.items || []).map(i => `${i.qty}× ${i.product}`).join(', ');
              return `
                <div class="kanban-card" role="button" tabindex="0" aria-label="Open order ${escapeHtml(o.id)} for ${escapeHtml(o.customerName)}" draggable="true" data-drag-order="${escapeHtml(o.id)}" data-open-order="${escapeHtml(o.id)}">
                  <div class="flex-between">
                    <span class="text-xs text-muted fw-bold">${escapeHtml(o.id)}</span>
                    ${channelBadgeHtml(o.channel)}
                  </div>
                  <div class="fw-bold mt-1">${escapeHtml(o.customerName)}</div>
                  <div class="text-xs text-muted mt-1">${escapeHtml(summary)}</div>
                  <div class="flex-row mt-2">
                    ${h.isOverdue ? '<span class="badge badge-urgent">Overdue</span>' : ''}
                    ${o.urgent ? '<span class="badge badge-urgent">Urgent</span>' : ''}
                    <span class="badge ${bal === 0 ? 'badge-profit' : 'badge-warn'}">${bal === 0 ? 'Paid' : `${formatINR(bal)} due`}</span>
                  </div>
                  ${nextStage ? `
                    <div class="mt-2" data-stop-prop="true">
                      <button class="btn btn-secondary btn-sm" style="width:100%" data-move-next="${escapeHtml(o.id)}" data-next-stage="${escapeHtml(nextStage)}" type="button">Move to next →</button>
                    </div>
                  ` : ''}
                </div>
              `;
            }).join('')}
          </div>
        `;
      }).join('')}
    </div>
  `;
}

// --- VIEW 5: CALENDAR ---
function renderCalendar() {
  const active = (appState.orders || []).filter(o => !o.archived);
  const [y, m] = calendarMonth.split('-').map(Number);
  const firstDay = new Date(y, m - 1, 1);
  const startOffset = (firstDay.getDay() + 6) % 7; // Monday start
  const gridStart = new Date(y, m - 1, 1 - startOffset);

  const cells = [];
  for (let i = 0; i < 42; i++) {
    const dt = new Date(gridStart);
    dt.setDate(gridStart.getDate() + i);
    const iso = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
    const inMonth = dt.getMonth() === m - 1;
    const dayOrders = active.filter(o => o.deliveryDate === iso);

    let overdue = 0, risk = 0, ontrack = 0, dispatched = 0;
    for (const o of dayOrders) {
      if (o.stage === 'Dispatched') dispatched++;
      else {
        const h = getOrderHealth(o);
        if (h.isOverdue || h.isDueToday) overdue++;
        else if (h.isAtRisk || h.isDelayed) risk++;
        else ontrack++;
      }
    }
    cells.push({ iso, day: dt.getDate(), inMonth, overdue, risk, ontrack, dispatched });
  }

  const dayList = active.filter(o => o.deliveryDate === selectedCalendarDay);

  return `
    <div class="flex-between mb-3">
      <div class="month-nav" style="margin-bottom:0">
        <button class="btn btn-secondary btn-sm" id="cal-prev" type="button" aria-label="Previous month">‹</button>
        <div class="month-label">${escapeHtml(monthTitle(calendarMonth))}</div>
        <button class="btn btn-secondary btn-sm" id="cal-next" type="button" aria-label="Next month">›</button>
      </div>
      <div class="flex-row text-xs">
        <span><span class="cal-dot dot-overdue">•</span> Overdue / today</span>
        <span><span class="cal-dot dot-risk">•</span> At risk / delayed</span>
        <span><span class="cal-dot dot-ontrack">•</span> On track</span>
        <span><span class="cal-dot dot-dispatched">•</span> Dispatched</span>
      </div>
    </div>

    <div class="card mb-3">
      <div class="cal-grid">
        ${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(d => `<div class="cal-day-header">${d}</div>`).join('')}
        ${cells.map(c => `
          <div class="cal-cell ${c.inMonth ? '' : 'other-month'} ${selectedCalendarDay === c.iso ? 'selected' : ''}" role="button" tabindex="0" aria-pressed="${selectedCalendarDay === c.iso}" aria-label="${formatFullDate(c.iso)}, ${c.overdue + c.risk + c.ontrack + c.dispatched} deliveries" data-cal-day="${c.iso}">
            <div class="fw-bold text-sm">${c.day}</div>
            <div class="cal-dots">
              ${c.overdue ? `<span class="cal-dot dot-overdue">${c.overdue}</span>` : ''}
              ${c.risk ? `<span class="cal-dot dot-risk">${c.risk}</span>` : ''}
              ${c.ontrack ? `<span class="cal-dot dot-ontrack">${c.ontrack}</span>` : ''}
              ${c.dispatched ? `<span class="cal-dot dot-dispatched">${c.dispatched}</span>` : ''}
            </div>
          </div>
        `).join('')}
      </div>
    </div>

    <div class="card">
      <strong class="mb-2" style="display:block">Deliveries on ${formatFullDate(selectedCalendarDay)}</strong>
      ${dayList.length === 0 ? '<div class="text-muted text-sm">No deliveries scheduled for this date.</div>' : dayList.map(o => `
        <div class="order-card" role="button" tabindex="0" aria-label="Open order ${escapeHtml(o.id)} for ${escapeHtml(o.customerName)}" data-open-order="${escapeHtml(o.id)}">
          <div class="flex-between">
            <div>
              <strong>${escapeHtml(o.customerName)}</strong> ${channelBadgeHtml(o.channel)}
              <div class="text-xs text-muted mt-1">${escapeHtml(o.id)} · ${(o.items || []).map(i => `${i.qty}× ${i.product}`).join(', ')}</div>
            </div>
            <div class="flex-row">
              <span class="badge badge-info">${escapeHtml(o.stage)}</span>
              <strong>${formatINR(orderTotal(o))}</strong>
            </div>
          </div>
        </div>
      `).join('')}
    </div>
  `;
}

// --- VIEW 6: CUSTOMERS ---
function renderCustomers() {
  const active = (appState.orders || []).filter(o => !o.archived);
  const map = new Map();

  for (const o of active) {
    const key = (o.contact || o.socialHandle || o.customerName || '').toLowerCase();
    if (!map.has(key)) {
      map.set(key, {
        name: o.customerName,
        contact: o.contact || o.socialHandle || '—',
        channels: new Set(),
        orders: [],
        totalSpent: 0,
        inProgress: 0,
        unpaid: 0
      });
    }
    const c = map.get(key);
    c.channels.add(o.channel || 'WhatsApp');
    c.orders.push(o);
    c.totalSpent += orderTotal(o);
    if (o.stage !== 'Dispatched') c.inProgress++;
    c.unpaid += orderBalance(o);
  }

  let customers = Array.from(map.values()).sort((a, b) => b.totalSpent - a.totalSpent);
  if (custSearch.trim()) {
    const q = custSearch.trim().toLowerCase();
    customers = customers.filter(c => c.name.toLowerCase().includes(q) || c.contact.toLowerCase().includes(q));
  }

  return `
    <div class="flex-between mb-3">
      <input class="input" id="cust-search" aria-label="Search customers by name or phone" style="max-width:360px" placeholder="Search customer name or phone..." value="${escapeHtml(custSearch)}" />
      <span class="text-muted text-sm">${customers.length} customers (auto-built from orders)</span>
    </div>

    ${customers.map(c => `
      <div class="card mb-2">
        <div class="flex-between">
          <div>
            <div class="flex-row">
              <strong style="font-size:15px">${escapeHtml(c.name)}</strong>
              ${Array.from(c.channels).map(ch => channelBadgeHtml(ch)).join('')}
            </div>
            <div class="text-muted text-sm mt-1">${escapeHtml(c.contact)}</div>
          </div>
          <span class="badge badge-neutral">${c.orders.length} order${c.orders.length > 1 ? 's' : ''}</span>
        </div>

        <div class="grid-3 mt-2" style="padding:10px 0; border-top:1px solid var(--border); border-bottom:1px solid var(--border);">
          <div><div class="fw-bold">${formatINR(c.totalSpent)}</div><div class="text-xs text-muted">Total</div></div>
          <div><div class="fw-bold">${c.inProgress}</div><div class="text-xs text-muted">In progress</div></div>
          <div><div class="fw-bold" style="color:${c.unpaid > 0 ? '#dc2626' : '#059669'}">${formatINR(c.unpaid)}</div><div class="text-xs text-muted">Unpaid</div></div>
        </div>

        <div class="flex-between mt-2">
          <div class="flex-row">
            ${c.orders.slice(0, 4).map(o => `
              <button class="btn btn-secondary btn-sm" data-open-order="${escapeHtml(o.id)}" type="button">
                ${escapeHtml(o.id)} · ${formatShortDate(o.orderDate)} · ${escapeHtml(o.stage)}
              </button>
            `).join('')}
          </div>
          <div class="flex-row">
            <button class="btn btn-secondary btn-sm" data-dpdp-export="${escapeHtml(c.contact !== '—' ? c.contact : c.name)}" type="button" title="DPDP Act Section 11: Export customer data">⬇ DPDP Export</button>
            <button class="btn btn-danger btn-sm" data-dpdp-erase="${escapeHtml(c.contact !== '—' ? c.contact : c.name)}" type="button" title="DPDP Act Section 12: Erase PII while keeping GST totals">🗑 Erase PII</button>
          </div>
        </div>
      </div>
    `).join('')}
  `;
}

// --- VIEW 7: PROCUREMENT ---
function renderProcurement() {
  const purchases = appState.purchases || [];
  const curMonth = new Date().toISOString().slice(0, 7);
  const monthSpent = purchases.filter(p => (p.purchaseDate || '').startsWith(curMonth)).reduce((s, p) => s + (Number(p.totalPaid) || 0), 0);
  const tillSpent = purchases.reduce((s, p) => s + (Number(p.totalPaid) || 0), 0);

  const months = Array.from(new Set(purchases.map(p => (p.purchaseDate || '').slice(0, 7)).filter(Boolean))).sort().reverse();
  const filtered = purchases.filter(p => {
    if (procMonth !== 'all' && !(p.purchaseDate || '').startsWith(procMonth)) return false;
    if (procSearch.trim()) {
      const q = procSearch.trim().toLowerCase();
      if (!`${p.materialName} ${p.supplier} ${p.notes}`.toLowerCase().includes(q)) return false;
    }
    return true;
  });

  return `
    <div class="grid-3 mb-3">
      <div class="card">
        <div class="field-label">Spent this month</div>
        <div class="kpi-big" style="margin:4px 0">${formatINR(monthSpent)}</div>
      </div>
      <div class="card">
        <div class="field-label">Till date</div>
        <div class="kpi-big" style="margin:4px 0">${formatINR(tillSpent)}</div>
      </div>
      <div class="card">
        <div class="field-label">Purchases</div>
        <div class="kpi-big" style="margin:4px 0">${purchases.length}</div>
      </div>
    </div>

    <div class="flex-between mb-3">
      <div class="flex-row" style="flex:1">
        <input class="input" id="proc-search" aria-label="Search procurement by material or supplier" style="max-width:300px" placeholder="Search material or supplier..." value="${escapeHtml(procSearch)}" />
        <select class="select" id="proc-month" aria-label="Filter purchases by month" style="width:175px">
          <option value="all">All months</option>
          ${months.map(m => `<option value="${m}" ${procMonth === m ? 'selected' : ''}>${escapeHtml(monthTitle(m))}</option>`).join('')}
        </select>
      </div>
      <button class="btn btn-primary" id="btn-add-purchase" type="button">+ Add purchase</button>
    </div>

    <div class="card" style="padding:0; overflow:auto">
      <table class="data-table">
        <thead>
          <tr>
            <th>Date</th>
            <th>Material</th>
            <th>Qty</th>
            <th>Total Paid</th>
            <th>Supplier</th>
            <th>Notes</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          ${filtered.map(p => {
            const perUnit = Number(p.quantity) > 0 ? Math.round(Number(p.totalPaid) / Number(p.quantity)) : 0;
            return `
              <tr>
                <td><strong>${formatFullDate(p.purchaseDate)}</strong><div class="text-xs text-muted">${escapeHtml(p.id)}</div></td>
                <td><strong>${escapeHtml(p.materialName)}</strong></td>
                <td>${Number(p.quantity)} ${escapeHtml(p.unit)}</td>
                <td><strong>${formatINR(p.totalPaid)}</strong><div class="text-xs text-muted">${formatINR(perUnit)} / ${escapeHtml(p.unit)}</div></td>
                <td>${escapeHtml(p.supplier || '—')}</td>
                <td class="text-muted text-sm">${escapeHtml(p.notes || '')}</td>
                <td>
                  <button class="btn btn-ghost btn-sm" data-del-purchase="${escapeHtml(p.id)}" type="button" aria-label="Delete purchase ${escapeHtml(p.materialName)}">🗑</button>
                </td>
              </tr>
            `;
          }).join('')}
        </tbody>
      </table>
    </div>
  `;
}

// --- VIEW 8: SETTINGS ---
function renderSettings() {
  const s = appState.settings;
  const ap = s.appearance || { mode: 'light', palette: 'graphite', accent: 'purple' };
  const backups = appState.backups || [];

  return `
    <div class="card mb-3">
      <strong style="font-size:15px">Expected days per status</strong>
      <div class="text-muted text-sm mb-2">How long an order normally stays in each status. Used for Delayed and At risk warnings.</div>
      <div class="grid-4">
        ${['Order Placed', 'Material Receipt', 'Work in Progress', 'Ready to Dispatch'].map(st => `
          <div>
            <label class="field-label">${escapeHtml(st)}</label>
            <input class="input" type="number" min="1" max="90" data-sla-stage="${escapeHtml(st)}" value="${Number(s.expectedDays?.[st] || 1)}" />
          </div>
        `).join('')}
      </div>
      <div class="mt-2">
        <button class="btn btn-primary btn-sm" id="btn-save-sla" type="button">✓ Save expected days</button>
      </div>
    </div>

    <div class="card mb-3">
      <strong style="font-size:15px">Appearance</strong>
      <div class="field-label mt-2">Mode</div>
      <div class="flex-row mb-2">
        <button class="btn btn-sm ${ap.mode === 'light' ? 'btn-primary' : 'btn-secondary'}" data-set-mode="light" aria-pressed="${ap.mode === 'light'}" type="button">☀ Light</button>
        <button class="btn btn-sm ${ap.mode === 'dark' ? 'btn-primary' : 'btn-secondary'}" data-set-mode="dark" aria-pressed="${ap.mode === 'dark'}" type="button">🌙 Dark</button>
      </div>

      <div class="field-label mt-2">Colour palette (5 presets)</div>
      <div class="palette-grid mb-2">
        ${PALETTES.map(p => `
          <button class="palette-card ${ap.palette === p.id ? 'active' : ''}" data-set-palette="${p.id}" aria-pressed="${ap.palette === p.id}" type="button">
            <div class="pal-bar pal-${p.id}"></div>
            <div class="fw-bold text-sm">${p.name}</div>
            <div class="text-xs text-muted">${p.desc}</div>
          </button>
        `).join('')}
      </div>

      <div class="field-label mt-2">Accent colour (6 swatches)</div>
      <div class="accent-row">
        ${ACCENTS.map(ac => `
          <button class="accent-swatch accent-${ac} ${ap.accent === ac ? 'active' : ''}" data-set-accent="${ac}" aria-label="Accent colour: ${ac}" aria-pressed="${ap.accent === ac}" type="button" title="${ac}"></button>
        `).join('')}
      </div>
    </div>

    <div class="grid-2 mb-3">
      <div class="card">
        <strong style="font-size:15px">UPI & Payment Defaults</strong>
        <div class="mt-2">
          <label class="field-label">Merchant UPI ID (for payment reminders)</label>
          <input class="input mb-2" id="set-upi-id" value="${escapeHtml(s.upiId || '')}" />
          <label class="field-label">Business WhatsApp Number</label>
          <input class="input mb-2" id="set-biz-phone" value="${escapeHtml(s.businessPhone || '')}" />
          <button class="btn btn-primary btn-sm" id="btn-save-biz" type="button">Save payment defaults</button>
        </div>
      </div>

      <div class="card">
        <strong style="font-size:15px">Your Excel File & Daily Backups</strong>
        <div class="text-muted text-sm mt-1">Export multi-sheet <code>.xlsx</code> workbook anytime. Local backups keep the last 14 daily snapshots.</div>
        <div class="flex-row mt-2">
          <button class="btn btn-primary btn-sm" id="btn-download-xlsx" type="button">⬇ Download Excel (.xlsx)</button>
          <button class="btn btn-secondary btn-sm" id="btn-backup-now" type="button">💾 Back up now</button>
        </div>
        <div class="mt-2 text-xs text-muted">
          ${backups.length ? backups.slice(0, 5).map(b => `
            <div class="flex-between mt-1">
              <span>${escapeHtml(b.fileName)} (${(b.sizeBytes / 1024).toFixed(1)} KB)</span>
              <button class="btn btn-ghost btn-sm" data-restore-backup="${escapeHtml(b.fileName)}" type="button">Restore</button>
            </div>
          `).join('') : 'Automatic browser/local snapshots active.'}
        </div>
      </div>
    </div>

    <div class="card mb-3">
      <strong style="font-size:15px">Order pipeline</strong>
      <div class="stepper mt-2">
        ${STAGES.map((st, idx) => `
          <div class="step-btn current" style="cursor:default">${idx + 1}. ${escapeHtml(st)}</div>
        `).join('')}
      </div>
    </div>

    <div class="card mb-3">
      <div class="flex-between mb-2">
        <div>
          <strong style="font-size:15px">🇮🇳 India Data Residency & DPDP Act 2023 Compliance</strong>
          <div class="text-muted text-sm mt-1">All customer PII is stored strictly on-device in India (zero foreign cloud storage or third-party trackers).</div>
        </div>
        <span class="badge badge-profit">DPDP 2023 Ready</span>
      </div>
      <div class="grid-3 mb-2">
        <div>
          <label class="field-label">Data Residency</label>
          <input class="input" value="${escapeHtml(s.compliance?.dataResidency || 'India (On-Device / Local Server Only)')}" readonly />
        </div>
        <div>
          <label class="field-label">Business Legal Name</label>
          <input class="input" id="comp-biz-name" value="${escapeHtml(s.compliance?.businessLegalName || 'DE VIBE')}" />
        </div>
        <div>
          <label class="field-label">GSTIN (Optional)</label>
          <input class="input" id="comp-gstin" placeholder="e.g. 24ABCDE1234F1Z5" value="${escapeHtml(s.compliance?.businessGstin || '')}" />
        </div>
      </div>
      <div class="grid-4 mb-2">
        <div>
          <label class="field-label">Grievance Officer Name</label>
          <input class="input" id="comp-go-name" value="${escapeHtml(s.compliance?.grievanceOfficerName || 'Data Protection Officer')}" />
        </div>
        <div>
          <label class="field-label">Grievance Email</label>
          <input class="input" id="comp-go-email" placeholder="privacy@yourbusiness.in" value="${escapeHtml(s.compliance?.grievanceOfficerEmail || '')}" />
        </div>
        <div>
          <label class="field-label">Grievance Phone</label>
          <input class="input" id="comp-go-phone" value="${escapeHtml(s.compliance?.grievanceOfficerPhone || s.businessPhone || '')}" />
        </div>
        <div>
          <label class="field-label">PII Retention (Days)</label>
          <input class="input" type="number" min="30" max="2920" id="comp-retention" value="${Number(s.compliance?.retentionDays || 365)}" />
        </div>
      </div>
      <div class="mb-2">
        <label class="field-label">Customer Consent Notice (DPDP Section 5)</label>
        <textarea class="textarea" id="comp-consent-text">${escapeHtml(s.compliance?.consentNoticeText || '')}</textarea>
      </div>
      <div class="flex-row">
        <button class="btn btn-primary btn-sm" id="btn-save-compliance" type="button">✓ Save Compliance & GST Settings</button>
        <button class="btn btn-secondary btn-sm" id="btn-copy-consent" type="button">📋 Copy Privacy Notice</button>
      </div>
    </div>

    <div class="card">
      <div class="flex-between">
        <div>
          <strong>🌍 Open Source (MIT License) & Marketing Promo Kit</strong>
          <div class="text-muted text-sm mt-1">
            Open-source software built for Indian small businesses & hosted free on GitHub Pages. Share or deploy freely under the MIT License.
          </div>
        </div>
        <div class="flex-row">
          <button class="btn btn-secondary btn-sm" id="btn-copy-promo" type="button">📣 Copy WhatsApp Promo Post</button>
          <span class="badge badge-info">MIT Open Source</span>
        </div>
      </div>
    </div>
  `;
}

// --- MODALS: NEW / EDIT ORDER ---
function openOrderFormModal(existingOrder = null, prefill = null) {
  const isEdit = Boolean(existingOrder);
  const data = existingOrder || prefill || {
    channel: 'WhatsApp',
    customerName: '',
    contact: '',
    socialHandle: '',
    orderDate: todayIso(),
    deliveryDate: (() => { const d = new Date(); d.setDate(d.getDate() + 5); return d.toISOString().slice(0, 10); })(),
    urgent: false,
    items: [{ product: '', size: '', qty: 1, unitPrice: 0 }],
    paymentStatus: 'Pending',
    advancePaid: 0,
    paymentMode: 'UPI',
    courierPartner: '',
    trackingNumber: '',
    notes: ''
  };

  const html = `
    <form id="order-form">
      ${!isEdit ? `
        <div class="card mb-2" style="padding:10px 12px; background:var(--bg-subtle)">
          <div class="flex-between">
            <span class="text-sm fw-bold">✨ Smart Paste (WhatsApp / IG / FB Chat)</span>
            <button class="btn btn-secondary btn-sm" id="btn-run-inline-parse" type="button">Auto-fill from text</button>
          </div>
          <textarea class="textarea mt-1" id="of-paste-text" placeholder="Paste customer message here e.g. 'Hi! Need 3 Soy Candle 300g by 12 Dec, urgent. Paid 500 advance.'">${escapeHtml(prefill?._rawText || '')}</textarea>
        </div>
      ` : ''}

      <div class="grid-3 mb-2">
        <div>
          <label class="field-label">Channel</label>
          <select class="select" id="of-channel">
            ${CHANNELS.map(c => `<option value="${c}" ${data.channel === c ? 'selected' : ''}>${c}</option>`).join('')}
          </select>
        </div>
        <div>
          <label class="field-label">Contact number *</label>
          <input class="input" id="of-contact" placeholder="e.g. 9825011204" value="${escapeHtml(data.contact || '')}" />
        </div>
        <div>
          <label class="field-label">Customer name *</label>
          <input class="input" id="of-name" required placeholder="e.g. Nina Kapoor" value="${escapeHtml(data.customerName || '')}" />
        </div>
      </div>

      <div id="of-returning-box"></div>

      <div class="grid-3 mb-2">
        <div>
          <label class="field-label">Social Handle (IG/FB/WA)</label>
          <input class="input" id="of-handle" placeholder="@handle or +91..." value="${escapeHtml(data.socialHandle || '')}" />
        </div>
        <div>
          <label class="field-label">Order date</label>
          <input class="input" type="date" id="of-order-date" value="${escapeHtml(data.orderDate || todayIso())}" />
        </div>
        <div>
          <label class="field-label">Delivery date</label>
          <input class="input" type="date" id="of-delivery-date" value="${escapeHtml(data.deliveryDate || todayIso())}" />
        </div>
      </div>

      <label class="flex-row mb-2" style="cursor:pointer">
        <input type="checkbox" id="of-urgent" ${data.urgent ? 'checked' : ''} />
        <span class="fw-bold text-sm">Mark as urgent</span>
      </label>

      <div class="field-label">Items</div>
      <div id="of-items-list"></div>
      <button class="btn btn-secondary btn-sm mb-3" id="btn-add-item-row" type="button">+ Add another item</button>

      <div class="grid-3 mb-2">
        <div>
          <label class="field-label">Payment status</label>
          <select class="select" id="of-pay-status">
            <option value="Pending" ${data.paymentStatus === 'Pending' ? 'selected' : ''}>Pending</option>
            <option value="Partial" ${data.paymentStatus === 'Partial' ? 'selected' : ''}>Partial (Advance)</option>
            <option value="Paid" ${data.paymentStatus === 'Paid' ? 'selected' : ''}>Received (Paid)</option>
          </select>
        </div>
        <div id="of-advance-wrap">
          <label class="field-label">Advance received (₹)</label>
          <input class="input" type="number" min="0" id="of-advance" value="${Number(data.advancePaid) || 0}" />
        </div>
        <div>
          <label class="field-label">Payment mode</label>
          <select class="select" id="of-pay-mode">
            ${PAYMENT_MODES.map(pm => `<option value="${pm}" ${data.paymentMode === pm ? 'selected' : ''}>${pm}</option>`).join('')}
          </select>
        </div>
      </div>

      <div class="grid-2 mb-2">
        <div>
          <label class="field-label">Courier partner</label>
          <input class="input" id="of-courier" placeholder="Delhivery, BlueDart, DTDC..." value="${escapeHtml(data.courierPartner || '')}" />
        </div>
        <div>
          <label class="field-label">Tracking ID</label>
          <input class="input" id="of-tracking" placeholder="AWB / tracking number" value="${escapeHtml(data.trackingNumber || '')}" />
        </div>
      </div>

      <div class="mb-2">
        <label class="field-label">Notes</label>
        <textarea class="textarea" id="of-notes" placeholder="Colours, theme, names to write, anything to remember...">${escapeHtml(data.notes || '')}</textarea>
      </div>

      <label class="flex-row mb-3" style="cursor:pointer">
        <input type="checkbox" id="of-dpdp-consent" ${data.dpdpConsent !== false ? 'checked' : ''} />
        <span class="text-xs text-muted">Customer consented to order & delivery processing (DPDP Act 2023 — India Local Storage)</span>
      </label>

      <div class="flex-between" style="border-top:1px solid var(--border); padding-top:14px">
        <div>
          <span class="text-muted text-sm">Order total</span>
          <div class="fw-bold" style="font-size:20px" id="of-total-preview">₹0</div>
        </div>
        <div class="flex-row">
          <button class="btn btn-secondary" id="of-cancel" type="button">Cancel</button>
          <button class="btn btn-primary" type="submit">✓ ${isEdit ? 'Update order' : 'Save order'}</button>
        </div>
      </div>
    </form>
  `;

  openModal(isEdit ? `Edit ${existingOrder.id}` : 'New order', html);

  let formItems = JSON.parse(JSON.stringify(data.items || [{ product: '', size: '', qty: 1, unitPrice: 0 }]));

  function renderItemRows() {
    const container = document.getElementById('of-items-list');
    container.innerHTML = formItems.map((it, idx) => `
      <div class="grid-4 mb-1" style="align-items:end">
        <div>
          <input class="input" data-it-field="product" data-idx="${idx}" aria-label="Product name, item ${idx + 1}" placeholder="Product *" value="${escapeHtml(it.product)}" required />
        </div>
        <div>
          <input class="input" data-it-field="size" data-idx="${idx}" aria-label="Size or variant, item ${idx + 1}" placeholder="Size (e.g. 300 g)" value="${escapeHtml(it.size || '')}" />
        </div>
        <div>
          <input class="input" type="number" min="1" data-it-field="qty" data-idx="${idx}" aria-label="Quantity, item ${idx + 1}" placeholder="Qty" value="${Number(it.qty) || 1}" required />
        </div>
        <div class="flex-row">
          <input class="input" type="number" min="0" data-it-field="unitPrice" data-idx="${idx}" aria-label="Unit price in rupees, item ${idx + 1}" placeholder="₹ Price" value="${Number(it.unitPrice) || 0}" required />
          ${formItems.length > 1 ? `<button class="icon-btn" data-rm-item="${idx}" type="button" aria-label="Remove item ${idx + 1}">✕</button>` : ''}
        </div>
      </div>
    `).join('');

    container.querySelectorAll('[data-it-field]').forEach(inp => {
      inp.addEventListener('input', e => {
        const i = Number(e.target.dataset.idx);
        const f = e.target.dataset.itField;
        formItems[i][f] = (f === 'qty' || f === 'unitPrice') ? Number(e.target.value) : e.target.value;
        updateTotalPreview();
      });
    });
    container.querySelectorAll('[data-rm-item]').forEach(btn => {
      btn.addEventListener('click', () => {
        formItems.splice(Number(btn.dataset.rmItem), 1);
        renderItemRows();
        updateTotalPreview();
      });
    });
    updateTotalPreview();
  }

  function updateTotalPreview() {
    const tot = formItems.reduce((s, i) => s + (Number(i.qty) || 0) * (Number(i.unitPrice) || 0), 0);
    document.getElementById('of-total-preview').textContent = formatINR(tot);
    const paySt = document.getElementById('of-pay-status').value;
    document.getElementById('of-advance-wrap').style.opacity = paySt === 'Partial' ? '1' : '0.45';
  }

  function checkReturningCustomer() {
    const contactVal = document.getElementById('of-contact').value.trim().toLowerCase();
    const box = document.getElementById('of-returning-box');
    if (contactVal.length < 4) { box.innerHTML = ''; return; }
    const past = (appState.orders || []).filter(o =>
      (o.contact || '').toLowerCase().includes(contactVal) && (!existingOrder || o.id !== existingOrder.id)
    );
    if (!past.length) { box.innerHTML = ''; return; }
    const custName = past[0].customerName;
    if (!document.getElementById('of-name').value.trim()) {
      document.getElementById('of-name').value = custName;
    }
    const spent = past.reduce((s, o) => s + orderTotal(o), 0);
    box.innerHTML = `
      <div class="returning-banner">
        <strong>Returning customer: ${escapeHtml(custName)}</strong> · ${past.length} past order(s) · ${formatINR(spent)} total
        <div class="text-xs text-muted mt-1">
          ${past.slice(0, 3).map(p => `${escapeHtml(p.id)} (${formatShortDate(p.orderDate)}): ${(p.items || []).map(i => `${i.qty}× ${i.product}`).join(', ')}`).join(' · ')}
        </div>
      </div>
    `;
  }

  renderItemRows();
  checkReturningCustomer();

  document.getElementById('of-contact').addEventListener('input', checkReturningCustomer);
  document.getElementById('of-pay-status').addEventListener('change', updateTotalPreview);
  document.getElementById('btn-add-item-row').addEventListener('click', () => {
    formItems.push({ product: '', size: '', qty: 1, unitPrice: 0 });
    renderItemRows();
  });
  document.getElementById('of-cancel').addEventListener('click', closeModal);

  const parseBtn = document.getElementById('btn-run-inline-parse');
  if (parseBtn) {
    parseBtn.addEventListener('click', async () => {
      const text = document.getElementById('of-paste-text').value.trim();
      if (!text) return;
      const parsed = await api('/api/parse-chat', {
        method: 'POST',
        body: JSON.stringify({ text, channel: document.getElementById('of-channel').value })
      });
      if (parsed.customerName) document.getElementById('of-name').value = parsed.customerName;
      if (parsed.contact) document.getElementById('of-contact').value = parsed.contact;
      if (parsed.socialHandle) document.getElementById('of-handle').value = parsed.socialHandle;
      if (parsed.deliveryDate) document.getElementById('of-delivery-date').value = parsed.deliveryDate;
      if (parsed.urgent) document.getElementById('of-urgent').checked = true;
      if (parsed.paymentStatus) document.getElementById('of-pay-status').value = parsed.paymentStatus;
      if (parsed.advancePaid) document.getElementById('of-advance').value = parsed.advancePaid;
      if (parsed.notes) document.getElementById('of-notes').value = parsed.notes;
      if (Array.isArray(parsed.items) && parsed.items.length) {
        formItems = parsed.items;
        renderItemRows();
      }
      checkReturningCustomer();
      showToast(`Auto-filled via ${parsed.parserMode === 'gemini_ai_extractor' ? 'Gemini AI' : 'Smart Parser'}`);
    });
  }

  document.getElementById('order-form').addEventListener('submit', async e => {
    e.preventDefault();
    const payload = {
      channel: document.getElementById('of-channel').value,
      contact: document.getElementById('of-contact').value.trim(),
      customerName: document.getElementById('of-name').value.trim(),
      socialHandle: document.getElementById('of-handle').value.trim(),
      orderDate: document.getElementById('of-order-date').value,
      deliveryDate: document.getElementById('of-delivery-date').value,
      urgent: document.getElementById('of-urgent').checked,
      items: formItems,
      paymentStatus: document.getElementById('of-pay-status').value,
      advancePaid: Number(document.getElementById('of-advance').value) || 0,
      paymentMode: document.getElementById('of-pay-mode').value,
      courierPartner: document.getElementById('of-courier').value.trim(),
      trackingNumber: document.getElementById('of-tracking').value.trim(),
      notes: document.getElementById('of-notes').value.trim(),
      dpdpConsent: document.getElementById('of-dpdp-consent')?.checked ?? true,
      inboxMessageId: prefill?.inboxMessageId || null
    };

    try {
      const res = isEdit
        ? await api(`/api/orders/${encodeURIComponent(existingOrder.id)}`, { method: 'PATCH', body: JSON.stringify(payload) })
        : await api('/api/orders', { method: 'POST', body: JSON.stringify(payload) });
      appState = res.state;
      closeModal();
      render();
      showToast(isEdit ? `Updated ${existingOrder.id}` : `Created order ${res.order.id}`);
    } catch (err) {
      showToast(err.message);
    }
  });
}

// --- MODAL: ORDER DETAIL ---
function openOrderDetailModal(orderId) {
  const o = (appState.orders || []).find(x => x.id === orderId);
  if (!o) return;
  const h = getOrderHealth(o);
  const total = orderTotal(o);
  const paid = orderPaid(o);
  const bal = orderBalance(o);
  const curIdx = STAGES.indexOf(o.stage);
  const nextStage = curIdx < STAGES.length - 1 ? STAGES[curIdx + 1] : null;

  const html = `
    <div class="flex-between mb-2">
      <div>
        <div class="text-xs text-muted fw-bold">${escapeHtml(o.id)} · ${channelBadgeHtml(o.channel)}</div>
        <h3 style="margin:4px 0">${escapeHtml(o.customerName)}</h3>
      </div>
      <div class="flex-row">
        <span class="badge ${h.isOverdue ? 'badge-urgent' : 'badge-neutral'}">${h.deliveryLabel}</span>
        <span class="badge ${bal === 0 ? 'badge-profit' : 'badge-warn'}">${o.paymentStatus}</span>
      </div>
    </div>

    <div class="next-step-box">→ Next: ${escapeHtml(STAGE_NEXT_HINTS[o.stage] || '')}</div>

    <div class="flex-row mt-2 mb-2">
      ${nextStage ? `<button class="btn btn-primary btn-sm" id="od-move-next" type="button">Move to ${escapeHtml(nextStage)} →</button>` : ''}
      ${o.undoSnapshot ? `<button class="btn btn-secondary btn-sm" id="od-undo" type="button">↩ Undo last status change</button>` : ''}
      ${bal > 0 ? `<button class="btn btn-success btn-sm" id="od-mark-paid" type="button">✓ Mark Fully Paid</button>` : ''}
    </div>

    <div class="stepper">
      ${STAGES.map((st, idx) => `
        <button class="step-btn ${idx < curIdx ? 'done' : idx === curIdx ? 'current' : ''}" data-od-stage="${escapeHtml(st)}" type="button">
          ${idx + 1}. ${escapeHtml(st)}
        </button>
      `).join('')}
    </div>

    <div class="card mb-2" style="background:var(--bg-subtle)">
      <div class="field-label">Send Customer Update via ${escapeHtml(o.channel)}</div>
      <div class="flex-row">
        <button class="btn btn-secondary btn-sm" data-send-tpl="confirm" type="button">📩 Confirm Order</button>
        <button class="btn btn-secondary btn-sm" data-send-tpl="payment" type="button">💳 Payment Reminder</button>
        <button class="btn btn-secondary btn-sm" data-send-tpl="progress" type="button">🔨 Status Update</button>
        <button class="btn btn-secondary btn-sm" data-send-tpl="dispatched" type="button">🚚 Dispatched + Tracking</button>
      </div>
    </div>

    <div class="card mb-2">
      <div class="field-label">Details</div>
      <div class="kpi-rows" style="border:none; padding:0">
        <div class="kpi-row"><span>Contact / Handle</span><strong>${escapeHtml(o.contact)} ${o.socialHandle ? `(${escapeHtml(o.socialHandle)})` : ''}</strong></div>
        <div class="kpi-row"><span>Order date</span><strong>${formatFullDate(o.orderDate)}</strong></div>
        <div class="kpi-row"><span>Delivery date</span><strong>${formatFullDate(o.deliveryDate)}</strong></div>
        <div class="kpi-row"><span>Payment</span><strong>${escapeHtml(o.paymentStatus)} · Paid ${formatINR(paid)} · Due ${formatINR(bal)} (${escapeHtml(o.paymentMode || 'UPI')})</strong></div>
        ${o.courierPartner || o.trackingNumber ? `<div class="kpi-row"><span>Courier / Tracking</span><strong>${escapeHtml(o.courierPartner)} ${escapeHtml(o.trackingNumber)}</strong></div>` : ''}
        <div class="kpi-row"><span>Last updated</span><strong>${formatDateTime(o.updatedAt)}</strong></div>
      </div>
    </div>

    <div class="card mb-2" style="padding:0; overflow:auto">
      <table class="data-table">
        <thead><tr><th>Item</th><th>Size</th><th>Qty</th><th>Price</th><th>Total</th></tr></thead>
        <tbody>
          ${(o.items || []).map(i => `
            <tr>
              <td><strong>${escapeHtml(i.product)}</strong></td>
              <td>${escapeHtml(i.size || '—')}</td>
              <td>${Number(i.qty)}</td>
              <td>${formatINR(i.unitPrice)}</td>
              <td><strong>${formatINR((Number(i.qty) || 0) * (Number(i.unitPrice) || 0))}</strong></td>
            </tr>
          `).join('')}
          <tr><td colspan="4" class="fw-bold">Order total</td><td><strong>${formatINR(total)}</strong></td></tr>
        </tbody>
      </table>
    </div>

    ${o.notes ? `<div class="card mb-2"><div class="field-label">Notes</div><div>${escapeHtml(o.notes)}</div></div>` : ''}

    <div class="card mb-3">
      <div class="field-label">Status Timeline</div>
      ${(o.timeline || []).slice().reverse().map(t => `
        <div class="text-sm mt-1">
          <strong>${t.from ? `${escapeHtml(t.from)} → ${escapeHtml(t.to)}` : escapeHtml(t.to)}</strong>
          <span class="text-muted text-xs"> · ${formatDateTime(t.at)}</span>
        </div>
      `).join('')}
    </div>

    <div class="flex-between">
      <button class="btn btn-secondary" id="od-edit" type="button">✎ Edit order</button>
      <button class="btn btn-danger" id="od-archive" type="button">${o.archived ? 'Restore order' : '🗄 Archive'}</button>
    </div>
  `;

  openModal(o.id, html);

  document.getElementById('od-move-next')?.addEventListener('click', async () => {
    const res = await api(`/api/orders/${encodeURIComponent(o.id)}/stage`, { method: 'POST', body: JSON.stringify({ stage: nextStage }) });
    appState = res.state;
    openOrderDetailModal(o.id);
    render();
    showToast(`${o.id} moved to ${nextStage}`, o.id);
  });

  document.getElementById('od-undo')?.addEventListener('click', async () => {
    const res = await api(`/api/orders/${encodeURIComponent(o.id)}/undo`, { method: 'POST' });
    appState = res.state;
    openOrderDetailModal(o.id);
    render();
    showToast(`Undid last change on ${o.id}`);
  });

  document.getElementById('od-mark-paid')?.addEventListener('click', async () => {
    const res = await api(`/api/orders/${encodeURIComponent(o.id)}/payment`, { method: 'POST', body: JSON.stringify({ paymentStatus: 'Paid' }) });
    appState = res.state;
    openOrderDetailModal(o.id);
    render();
    showToast(`Payment received for ${o.id}`, o.id);
  });

  document.querySelectorAll('[data-od-stage]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const target = btn.dataset.odStage;
      if (target === o.stage) return;
      const res = await api(`/api/orders/${encodeURIComponent(o.id)}/stage`, { method: 'POST', body: JSON.stringify({ stage: target }) });
      appState = res.state;
      openOrderDetailModal(o.id);
      render();
      showToast(`${o.id} moved to ${target}`, o.id);
    });
  });

  document.querySelectorAll('[data-send-tpl]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const res = await api(`/api/orders/${encodeURIComponent(o.id)}/send-update`, {
        method: 'POST',
        body: JSON.stringify({ template: btn.dataset.sendTpl })
      });
      if (res.sentVia === 'wa_me_link' && res.waUrl) {
        window.open(res.waUrl, '_blank', 'noopener');
        showToast('Opened WhatsApp pre-filled update!');
      } else if (res.sentVia === 'meta_cloud_api' || res.sentVia === 'meta_graph_api') {
        showToast(`Sent live via ${o.channel} API!`);
      } else {
        await navigator.clipboard?.writeText(res.messageText).catch(() => {});
        showToast(`Copied ${o.channel} update message to clipboard!`);
      }
    });
  });

  document.getElementById('od-edit').addEventListener('click', () => openOrderFormModal(o));
  document.getElementById('od-archive').addEventListener('click', async () => {
    const res = await api(`/api/orders/${encodeURIComponent(o.id)}/archive`, { method: 'POST', body: JSON.stringify({ archived: !o.archived }) });
    appState = res.state;
    closeModal();
    render();
    showToast(o.archived ? `Restored ${o.id}` : `Archived ${o.id}`);
  });
}

// --- MODAL: ADD PURCHASE (WITH MATERIAL HISTORY RECOGNITION) ---
function openPurchaseModal() {
  openModal('Add material purchase', `
    <form id="pur-form">
      <div class="mb-2">
        <label class="field-label">Material name *</label>
        <input class="input" id="pf-name" required placeholder="e.g. Soy Wax" />
      </div>
      <div id="pf-history-box"></div>
      <div class="grid-2 mb-2">
        <div>
          <label class="field-label">Quantity *</label>
          <input class="input" type="number" step="0.01" min="0.01" id="pf-qty" required placeholder="e.g. 12" />
        </div>
        <div>
          <label class="field-label">Unit</label>
          <input class="input" id="pf-unit" placeholder="kg, litre, pcs..." value="kg" />
        </div>
      </div>
      <div class="grid-2 mb-2">
        <div>
          <label class="field-label">Total paid (₹) *</label>
          <input class="input" type="number" min="0" id="pf-paid" required placeholder="e.g. 4080" />
          <div class="mt-1" id="pf-cpu-badge"></div>
        </div>
        <div>
          <label class="field-label">Purchase date</label>
          <input class="input" type="date" id="pf-date" value="${todayIso()}" />
        </div>
      </div>
      <div class="mb-2">
        <label class="field-label">Supplier</label>
        <input class="input" id="pf-supplier" placeholder="Who did you buy from?" />
      </div>
      <div class="mb-3">
        <label class="field-label">Notes</label>
        <textarea class="textarea" id="pf-notes" placeholder="Batch, colour, brand..."></textarea>
      </div>
      <div class="flex-between">
        <button class="btn btn-secondary" id="pf-cancel" type="button">Cancel</button>
        <button class="btn btn-primary" type="submit">✓ Save purchase</button>
      </div>
    </form>
  `);

  function updateMaterialRecognition() {
    const q = document.getElementById('pf-name').value.trim().toLowerCase();
    const box = document.getElementById('pf-history-box');
    if (q.length < 2) { box.innerHTML = ''; return; }
    const matches = (appState.purchases || []).filter(p => p.materialName.toLowerCase().includes(q));
    if (!matches.length) { box.innerHTML = ''; return; }
    const last = matches[0];
    const perUnit = Number(last.quantity) > 0 ? Math.round(Number(last.totalPaid) / Number(last.quantity)) : 0;
    if (!document.getElementById('pf-supplier').value.trim() && last.supplier) {
      document.getElementById('pf-supplier').value = last.supplier;
    }
    box.innerHTML = `
      <div class="returning-banner">
        <strong>Bought before (${matches.length} time${matches.length > 1 ? 's' : ''}).</strong>
        Last: ${formatFullDate(last.purchaseDate)} · ${last.quantity} ${escapeHtml(last.unit)} for ${formatINR(last.totalPaid)} (${formatINR(perUnit)} / ${escapeHtml(last.unit)}) from ${escapeHtml(last.supplier || 'supplier')}
      </div>
    `;
  }

  function updateCpu() {
    const qty = Number(document.getElementById('pf-qty').value);
    const paid = Number(document.getElementById('pf-paid').value);
    const unit = document.getElementById('pf-unit').value.trim() || 'unit';
    const badge = document.getElementById('pf-cpu-badge');
    if (qty > 0 && paid > 0) {
      badge.innerHTML = `<span class="badge badge-profit">${formatINR(Math.round(paid / qty))} per ${escapeHtml(unit)}</span>`;
    } else {
      badge.innerHTML = '';
    }
  }

  document.getElementById('pf-name').addEventListener('input', updateMaterialRecognition);
  document.getElementById('pf-qty').addEventListener('input', updateCpu);
  document.getElementById('pf-paid').addEventListener('input', updateCpu);
  document.getElementById('pf-unit').addEventListener('input', updateCpu);
  document.getElementById('pf-cancel').addEventListener('click', closeModal);

  document.getElementById('pur-form').addEventListener('submit', async e => {
    e.preventDefault();
    const res = await api('/api/procurement', {
      method: 'POST',
      body: JSON.stringify({
        materialName: document.getElementById('pf-name').value.trim(),
        quantity: Number(document.getElementById('pf-qty').value),
        unit: document.getElementById('pf-unit').value.trim() || 'pcs',
        totalPaid: Number(document.getElementById('pf-paid').value),
        purchaseDate: document.getElementById('pf-date').value,
        supplier: document.getElementById('pf-supplier').value.trim(),
        notes: document.getElementById('pf-notes').value.trim()
      })
    });
    appState = res.state;
    closeModal();
    render();
    showToast('Purchase recorded');
  });
}

// --- MODAL: INSTAGRAM / FACEBOOK LOGIN ---
function openSocialLoginModal(provider) {
  const isIg = provider === 'instagram';
  openModal(isIg ? 'Login with Instagram Business' : 'Login with Facebook Page', `
    <form id="social-login-form">
      <div class="text-muted text-sm mb-3">
        Connect your ${isIg ? 'Instagram Business / Creator account' : 'Facebook Page'} to receive DMs & Messenger orders on your OrderFlow dashboard.
      </div>
      <div class="mb-2">
        <label class="field-label">${isIg ? 'Instagram Handle *' : 'Facebook Page Name *'}</label>
        <input class="input" id="sl-primary" required placeholder="${isIg ? '@your.studio' : 'Your Business Page'}" />
      </div>
      <div class="mb-2">
        <label class="field-label">${isIg ? 'IG Business Account ID (optional for local mode)' : 'Facebook Page ID (optional for local mode)'}</label>
        <input class="input" id="sl-account-id" placeholder="e.g. 17841400..." />
      </div>
      <div class="mb-3">
        <label class="field-label">Meta Page Access Token (optional — needed only for live Meta Graph API)</label>
        <input class="input" type="password" id="sl-token" placeholder="EAA..." />
      </div>
      <div class="flex-between">
        <button class="btn btn-secondary" id="sl-cancel" type="button">Cancel</button>
        <button class="btn btn-primary" type="submit">✓ Connect ${isIg ? 'Instagram' : 'Facebook'}</button>
      </div>
    </form>
  `);
  document.getElementById('sl-cancel').addEventListener('click', closeModal);
  document.getElementById('social-login-form').addEventListener('submit', async e => {
    e.preventDefault();
    const val = document.getElementById('sl-primary').value.trim();
    const res = await api('/api/channels/connect', {
      method: 'POST',
      body: JSON.stringify({
        provider,
        handle: isIg ? val : '',
        pageName: !isIg ? val : '',
        accountId: document.getElementById('sl-account-id').value.trim(),
        accessToken: document.getElementById('sl-token').value.trim()
      })
    });
    appState.channels = res.channels;
    closeModal();
    render();
    showToast(`${isIg ? 'Instagram' : 'Facebook'} connected!`);
  });
}

// --- MODAL: QUICK PASTE CHAT ---
function openQuickPasteModal() {
  openModal('Paste WhatsApp / Instagram / Facebook Chat', `
    <div class="mb-2">
      <label class="field-label">Channel</label>
      <select class="select" id="qp-channel">
        ${CHANNELS.map(c => `<option value="${c}">${c}</option>`).join('')}
      </select>
    </div>
    <div class="mb-3">
      <label class="field-label">Customer message</label>
      <textarea class="textarea" id="qp-text" placeholder="Paste chat here e.g. 'Hi, need 3 Soy Candle 300g and 2 Gift Hamper Medium in 4 days. Urgent! My number 9825011204'"></textarea>
    </div>
    <div class="flex-between">
      <button class="btn btn-secondary" id="qp-cancel" type="button">Cancel</button>
      <button class="btn btn-primary" id="qp-extract" type="button">✨ Extract & Review Order</button>
    </div>
  `);
  document.getElementById('qp-cancel').addEventListener('click', closeModal);
  document.getElementById('qp-extract').addEventListener('click', async () => {
    const channel = document.getElementById('qp-channel').value;
    const text = document.getElementById('qp-text').value.trim();
    if (!text) return;
    const parsed = await api('/api/parse-chat', { method: 'POST', body: JSON.stringify({ text, channel }) });
    parsed._rawText = text;
    openOrderFormModal(null, parsed);
  });
}

// --- EVENT WIRING AFTER RENDER ---
function bindViewEvents() {
  const container = document.getElementById('view-container');

  // Common order card openers & quick actions (click + Enter/Space keyboard support)
  container.querySelectorAll('[data-open-order]').forEach(el => {
    const activate = e => {
      if (e.target.closest('[data-stop-prop="true"]')) return;
      openOrderDetailModal(el.dataset.openOrder);
    };
    el.addEventListener('click', activate);
    el.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') {
        if (e.target.closest('[data-stop-prop="true"]')) return;
        e.preventDefault();
        openOrderDetailModal(el.dataset.openOrder);
      }
    });
  });

  container.querySelectorAll('[data-move-next]').forEach(btn => {
    btn.addEventListener('click', async e => {
      e.stopPropagation();
      const id = btn.dataset.moveNext;
      const nextStage = btn.dataset.nextStage;
      const res = await api(`/api/orders/${encodeURIComponent(id)}/stage`, { method: 'POST', body: JSON.stringify({ stage: nextStage }) });
      appState = res.state;
      render();
      showToast(`${id} moved to ${nextStage}`, id);
    });
  });

  container.querySelectorAll('[data-mark-paid]').forEach(btn => {
    btn.addEventListener('click', async e => {
      e.stopPropagation();
      const id = btn.dataset.markPaid;
      const res = await api(`/api/orders/${encodeURIComponent(id)}/payment`, { method: 'POST', body: JSON.stringify({ paymentStatus: 'Paid' }) });
      appState = res.state;
      render();
      showToast(`Payment received for ${id}`, id);
    });
  });

  // Dashboard
  document.getElementById('dash-prev-month')?.addEventListener('click', () => { dashboardMonth = shiftMonth(dashboardMonth, -1); render(); });
  document.getElementById('dash-next-month')?.addEventListener('click', () => { dashboardMonth = shiftMonth(dashboardMonth, 1); render(); });
  const unpaidBanner = document.getElementById('dash-unpaid-banner');
  if (unpaidBanner) {
    const openUnpaid = () => {
      orderFilters.quickChip = 'unpaid';
      switchView('orders');
    };
    unpaidBanner.addEventListener('click', openUnpaid);
    unpaidBanner.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openUnpaid(); }
    });
  }

  // Inbox & Channels
  document.getElementById('btn-wa-send-otp')?.addEventListener('click', async () => {
    try {
      const phone = document.getElementById('wa-phone-input').value.trim();
      const businessName = document.getElementById('wa-biz-input').value.trim();
      const res = await api('/api/channels/whatsapp/request-otp', { method: 'POST', body: JSON.stringify({ phone, businessName }) });
      appState.channels = res.channels;
      render();
      showToast(res.previewOtp ? `OTP ready (Local Sandbox Code: ${res.previewOtp})` : 'OTP sent to WhatsApp!');
    } catch (err) {
      showToast(err.message);
    }
  });

  document.getElementById('btn-wa-verify-otp')?.addEventListener('click', async () => {
    try {
      const otp = document.getElementById('wa-otp-input').value.trim();
      const res = await api('/api/channels/whatsapp/verify-otp', { method: 'POST', body: JSON.stringify({ otp }) });
      appState.channels = res.channels;
      render();
      showToast('WhatsApp Business verified & connected!');
    } catch (err) {
      showToast(err.message);
    }
  });

  document.getElementById('btn-ig-login-open')?.addEventListener('click', () => openSocialLoginModal('instagram'));
  document.getElementById('btn-fb-login-open')?.addEventListener('click', () => openSocialLoginModal('facebook'));

  container.querySelectorAll('[data-disconnect]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const res = await api('/api/channels/disconnect', { method: 'POST', body: JSON.stringify({ provider: btn.dataset.disconnect }) });
      appState.channels = res.channels;
      render();
      showToast(`Disconnected ${btn.dataset.disconnect}`);
    });
  });

  container.querySelectorAll('[data-sim-channel]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const res = await api('/api/inbox/simulate', { method: 'POST', body: JSON.stringify({ channel: btn.dataset.simChannel }) });
      appState = res.state;
      render();
      showToast(`Simulated incoming ${btn.dataset.simChannel} order message!`);
    });
  });

  container.querySelectorAll('[data-inbox-filter]').forEach(btn => {
    btn.addEventListener('click', () => { inboxFilter = btn.dataset.inboxFilter; render(); });
  });

  container.querySelectorAll('[data-convert-msg]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const msg = (appState.inbox || []).find(m => m.id === btn.dataset.convertMsg);
      if (!msg) return;
      const parsed = await api('/api/parse-chat', {
        method: 'POST',
        body: JSON.stringify({
          text: msg.message,
          channel: msg.channel,
          senderName: msg.senderName,
          contact: msg.contact,
          socialHandle: msg.socialHandle
        })
      });
      parsed.inboxMessageId = msg.id;
      parsed._rawText = msg.message;
      openOrderFormModal(null, parsed);
    });
  });

  container.querySelectorAll('[data-reply-msg]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const msg = (appState.inbox || []).find(m => m.id === btn.dataset.replyMsg);
      if (!msg) return;
      const text = prompt(`Reply to ${msg.senderName} (${msg.channel}):`, `Hi ${msg.senderName}! Thanks for reaching out. Sharing order details shortly!`);
      if (!text) return;
      const res = await api(`/api/inbox/${encodeURIComponent(msg.id)}/reply`, { method: 'POST', body: JSON.stringify({ text }) });
      if (res.state) appState = res.state;
      if (res.waUrl) window.open(res.waUrl, '_blank', 'noopener');
      else await navigator.clipboard?.writeText(text).catch(() => {});
      render();
      showToast(res.waUrl ? 'Opened WhatsApp reply!' : 'Reply logged & copied!');
    });
  });

  // Orders filters
  document.getElementById('ord-search')?.addEventListener('input', e => {
    orderFilters.search = e.target.value;
    const pos = e.target.selectionStart;
    render();
    const nextInp = document.getElementById('ord-search');
    if (nextInp) { nextInp.focus(); nextInp.setSelectionRange(pos, pos); }
  });
  document.getElementById('ord-sort')?.addEventListener('change', e => { orderFilters.sort = e.target.value; render(); });
  document.getElementById('ord-status-filter')?.addEventListener('change', e => { orderFilters.status = e.target.value; render(); });
  document.getElementById('ord-pay-filter')?.addEventListener('change', e => { orderFilters.payment = e.target.value; render(); });
  document.getElementById('ord-from')?.addEventListener('change', e => { orderFilters.from = e.target.value; render(); });
  document.getElementById('ord-to')?.addEventListener('change', e => { orderFilters.to = e.target.value; render(); });
  document.getElementById('ord-archived')?.addEventListener('change', e => { orderFilters.archived = e.target.checked; render(); });
  document.getElementById('ord-clear')?.addEventListener('click', () => {
    Object.assign(orderFilters, { search: '', quickChip: 'all', channel: 'all', status: 'all', payment: 'all', from: '', to: '', archived: false });
    render();
  });
  container.querySelectorAll('[data-quick-chip]').forEach(btn => {
    btn.addEventListener('click', () => { orderFilters.quickChip = btn.dataset.quickChip; render(); });
  });
  container.querySelectorAll('[data-ch-chip]').forEach(btn => {
    btn.addEventListener('click', () => { orderFilters.channel = btn.dataset.chChip; render(); });
  });

  // Kanban drag-and-drop
  container.querySelectorAll('[data-drag-order]').forEach(card => {
    card.addEventListener('dragstart', () => { draggedOrderId = card.dataset.dragOrder; });
  });
  container.querySelectorAll('[data-kanban-stage]').forEach(col => {
    col.addEventListener('dragover', e => { e.preventDefault(); col.classList.add('drag-over'); });
    col.addEventListener('dragleave', () => col.classList.remove('drag-over'));
    col.addEventListener('drop', async e => {
      e.preventDefault();
      col.classList.remove('drag-over');
      if (!draggedOrderId) return;
      const targetStage = col.dataset.kanbanStage;
      const id = draggedOrderId;
      draggedOrderId = null;
      const res = await api(`/api/orders/${encodeURIComponent(id)}/stage`, { method: 'POST', body: JSON.stringify({ stage: targetStage }) });
      appState = res.state;
      render();
      showToast(`${id} moved to ${targetStage}`, id);
    });
  });

  // Calendar
  document.getElementById('cal-prev')?.addEventListener('click', () => { calendarMonth = shiftMonth(calendarMonth, -1); render(); });
  document.getElementById('cal-next')?.addEventListener('click', () => { calendarMonth = shiftMonth(calendarMonth, 1); render(); });
  container.querySelectorAll('[data-cal-day]').forEach(cell => {
    const selectDay = () => { selectedCalendarDay = cell.dataset.calDay; render(); };
    cell.addEventListener('click', selectDay);
    cell.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); selectDay(); }
    });
  });

  // Customers
  document.getElementById('cust-search')?.addEventListener('input', e => {
    custSearch = e.target.value;
    const pos = e.target.selectionStart;
    render();
    const nextInp = document.getElementById('cust-search');
    if (nextInp) { nextInp.focus(); nextInp.setSelectionRange(pos, pos); }
  });

  container.querySelectorAll('[data-dpdp-export]').forEach(btn => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.dpdpExport;
      if (runtimeMode === 'server') {
        window.location.href = `/api/customers/export?key=${encodeURIComponent(key)}`;
      } else {
        const lower = key.toLowerCase();
        const exportObj = {
          exportedAt: new Date().toISOString(),
          complianceAct: 'Digital Personal Data Protection Act, 2023 (India) — Section 11',
          dataResidency: 'India (Browser Local Storage)',
          orders: (appState.orders || []).filter(o => [o.contact, o.socialHandle, o.customerName].some(v => String(v || '').toLowerCase() === lower)),
          inboxMessages: (appState.inbox || []).filter(m => [m.contact, m.socialHandle, m.senderName].some(v => String(v || '').toLowerCase() === lower))
        };
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([JSON.stringify(exportObj, null, 2)], { type: 'application/json' }));
        a.download = `DPDP_Customer_Export_${Date.now()}.json`;
        a.click();
      }
      showToast('DPDP customer data export downloaded');
    });
  });

  container.querySelectorAll('[data-dpdp-erase]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const key = btn.dataset.dpdpErase;
      if (!confirm(`DPDP Right to Erasure: Scrub personal details (name, phone, handle, notes) for "${key}"? Financial order totals are kept anonymized for Indian GST compliance.`)) return;
      const res = await api('/api/customers/erase', { method: 'POST', body: JSON.stringify({ key }) });
      appState = res.state;
      render();
      showToast('Personal data erased per DPDP Act 2023');
    });
  });

  // Procurement
  document.getElementById('proc-search')?.addEventListener('input', e => {
    procSearch = e.target.value;
    const pos = e.target.selectionStart;
    render();
    const nextInp = document.getElementById('proc-search');
    if (nextInp) { nextInp.focus(); nextInp.setSelectionRange(pos, pos); }
  });
  document.getElementById('proc-month')?.addEventListener('change', e => { procMonth = e.target.value; render(); });
  document.getElementById('btn-add-purchase')?.addEventListener('click', openPurchaseModal);
  container.querySelectorAll('[data-del-purchase]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const res = await api(`/api/procurement/${encodeURIComponent(btn.dataset.delPurchase)}`, { method: 'DELETE' });
      appState = res.state;
      render();
      showToast('Purchase deleted');
    });
  });

  // Settings
  document.getElementById('btn-save-sla')?.addEventListener('click', async () => {
    const expectedDays = {};
    container.querySelectorAll('[data-sla-stage]').forEach(inp => {
      expectedDays[inp.dataset.slaStage] = Number(inp.value) || 1;
    });
    const res = await api('/api/settings', { method: 'PATCH', body: JSON.stringify({ expectedDays }) });
    appState = res.state;
    render();
    showToast('SLA expected days saved');
  });

  container.querySelectorAll('[data-set-mode]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const res = await api('/api/settings', { method: 'PATCH', body: JSON.stringify({ appearance: { mode: btn.dataset.setMode } }) });
      appState = res.state;
      applyAppearance();
      render();
    });
  });
  container.querySelectorAll('[data-set-palette]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const res = await api('/api/settings', { method: 'PATCH', body: JSON.stringify({ appearance: { palette: btn.dataset.setPalette } }) });
      appState = res.state;
      applyAppearance();
      render();
    });
  });
  container.querySelectorAll('[data-set-accent]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const res = await api('/api/settings', { method: 'PATCH', body: JSON.stringify({ appearance: { accent: btn.dataset.setAccent } }) });
      appState = res.state;
      applyAppearance();
      render();
    });
  });

  document.getElementById('btn-save-biz')?.addEventListener('click', async () => {
    const res = await api('/api/settings', {
      method: 'PATCH',
      body: JSON.stringify({
        upiId: document.getElementById('set-upi-id').value.trim(),
        businessPhone: document.getElementById('set-biz-phone').value.trim()
      })
    });
    appState = res.state;
    showToast('Payment defaults saved');
  });

  document.getElementById('btn-save-compliance')?.addEventListener('click', async () => {
    const res = await api('/api/settings', {
      method: 'PATCH',
      body: JSON.stringify({
        compliance: {
          businessLegalName: document.getElementById('comp-biz-name').value.trim(),
          businessGstin: document.getElementById('comp-gstin').value.trim(),
          grievanceOfficerName: document.getElementById('comp-go-name').value.trim(),
          grievanceOfficerEmail: document.getElementById('comp-go-email').value.trim(),
          grievanceOfficerPhone: document.getElementById('comp-go-phone').value.trim(),
          retentionDays: Number(document.getElementById('comp-retention').value) || 365,
          consentNoticeText: document.getElementById('comp-consent-text').value.trim()
        }
      })
    });
    appState = res.state;
    render();
    showToast('India DPDP & GST compliance settings saved');
  });

  document.getElementById('btn-copy-consent')?.addEventListener('click', async () => {
    const txt = document.getElementById('comp-consent-text')?.value || appState.settings?.compliance?.consentNoticeText || '';
    await navigator.clipboard?.writeText(txt).catch(() => {});
    showToast('DPDP privacy notice copied to clipboard');
  });

  document.getElementById('btn-copy-promo')?.addEventListener('click', async () => {
    const promo = `🚀 *Tired of Managing Orders, Customers & Procurement Manually?*\n\nRunning a small business is challenging enough. Managing orders, tracking customers, and handling procurement shouldn't add to your stress!\n\n*We have the digital solution for you!* 💡\n\nIntroducing a smart, fast, attractive, and easy-to-use *Order Management Software*, specially designed for small businesses.\n\n✅ Easy Order Management\n✅ Customer Management\n✅ Procurement Tracking\n✅ Fast & User-Friendly Interface\n✅ Affordable Pricing\n✅ Customised to Match Your Business Requirements\n\n*Your Business. Your Requirements. Our Digital Solution.*\n\nMake your business operations simpler, smarter, and more efficient!`;
    await navigator.clipboard?.writeText(promo).catch(() => {});
    showToast('WhatsApp/Insta promo message copied!');
  });

  document.getElementById('btn-download-xlsx')?.addEventListener('click', () => {
    if (runtimeMode === 'server') {
      window.location.href = '/api/export/xlsx';
    } else {
      // Static CSV export fallback
      const rows = [['Order ID', 'Channel', 'Customer', 'Contact', 'Order Date', 'Delivery Date', 'Stage', 'Total', 'Payment']];
      for (const o of appState.orders) {
        rows.push([o.id, o.channel, o.customerName, o.contact, o.orderDate, o.deliveryDate, o.stage, orderTotal(o), o.paymentStatus]);
      }
      const csv = rows.map(r => r.map(v => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
      a.download = `OrderFlow_DE_VIBE_${todayIso()}.csv`;
      a.click();
    }
  });

  document.getElementById('btn-backup-now')?.addEventListener('click', async () => {
    const res = await api('/api/backups/now', { method: 'POST' });
    if (res.backups) appState.backups = res.backups;
    render();
    showToast('Local backup created!');
  });

  container.querySelectorAll('[data-restore-backup]').forEach(btn => {
    btn.addEventListener('click', async () => {
      if (!confirm(`Restore database from ${btn.dataset.restoreBackup}?`)) return;
      const res = await api('/api/backups/restore', { method: 'POST', body: JSON.stringify({ fileName: btn.dataset.restoreBackup }) });
      appState = res.state;
      applyAppearance();
      render();
      showToast('Backup restored');
    });
  });
}

function switchView(view) {
  currentView = view;
  document.querySelectorAll('.nav-item').forEach(btn => {
    const isActive = btn.dataset.view === view;
    btn.classList.toggle('active', isActive);
    if (isActive) btn.setAttribute('aria-current', 'page');
    else btn.removeAttribute('aria-current');
  });
  render();
}

function render() {
  if (!appState) return;
  updateSidebarBadges();

  const titles = {
    dashboard: ['Dashboard', 'Profit, orders, and payments at a glance'],
    inbox: ['Social Inbox & Channels', 'WhatsApp OTP · Instagram Login · Facebook Login'],
    orders: ['Orders', 'Countdowns, SLA warnings, and 1-click updates'],
    board: ['Board', 'Drag orders across stages'],
    calendar: ['Calendar', 'Plan deliveries around deadlines'],
    customers: ['Customers', 'Auto-built order history and balances'],
    procurement: ['Procurement', 'Raw material costs and unit price history'],
    settings: ['Settings', 'SLA rules, themes, Excel export, and DE VIBE license']
  };

  const [t, sub] = titles[currentView] || ['OrderFlow', ''];
  document.getElementById('page-title').textContent = t;
  document.getElementById('page-subtitle').textContent = sub;

  const container = document.getElementById('view-container');
  if (currentView === 'dashboard') container.innerHTML = renderDashboard();
  else if (currentView === 'inbox') container.innerHTML = renderInbox();
  else if (currentView === 'orders') container.innerHTML = renderOrders();
  else if (currentView === 'board') container.innerHTML = renderBoard();
  else if (currentView === 'calendar') container.innerHTML = renderCalendar();
  else if (currentView === 'customers') container.innerHTML = renderCustomers();
  else if (currentView === 'procurement') container.innerHTML = renderProcurement();
  else if (currentView === 'settings') container.innerHTML = renderSettings();

  bindViewEvents();
}

// --- BOOTSTRAP ---
async function init() {
  try {
    const res = await fetch('./api/state');
    const ctype = res.headers.get('content-type') || '';
    if (!res.ok || !ctype.includes('application/json')) throw new Error('No backend');
    appState = await res.json();
    runtimeMode = 'server';
  } catch {
    runtimeMode = 'static';
    const saved = localStorage.getItem(STATIC_STORAGE_KEY);
    appState = saved ? JSON.parse(saved) : buildStaticSeed();
    saveStaticState();
  }

  applyAppearance();
  render();

  document.querySelectorAll('.nav-item').forEach(btn => {
    btn.addEventListener('click', () => switchView(btn.dataset.view));
  });

  document.getElementById('btn-new-order').addEventListener('click', () => openOrderFormModal());
  document.getElementById('btn-paste-chat').addEventListener('click', openQuickPasteModal);
  document.getElementById('modal-close').addEventListener('click', closeModal);
  document.getElementById('modal-backdrop').addEventListener('click', e => {
    if (e.target.id === 'modal-backdrop') closeModal();
  });

  document.getElementById('sidebar-dark-toggle').addEventListener('click', async () => {
    const cur = appState.settings?.appearance?.mode || 'light';
    const next = cur === 'dark' ? 'light' : 'dark';
    const res = await api('/api/settings', { method: 'PATCH', body: JSON.stringify({ appearance: { mode: next } }) });
    appState = res.state;
    applyAppearance();
    render();
  });
}

init();
