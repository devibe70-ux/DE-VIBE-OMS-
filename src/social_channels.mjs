import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { hashSecret } from './db.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const SECRETS_FILE = path.join(ROOT_DIR, 'data', 'channel_secrets.json');

export function loadEnvConfig() {
  const env = { ...process.env };
  const candidates = [
    path.join(ROOT_DIR, '.env.local'),
    path.resolve(ROOT_DIR, '..', '.env.local')
  ];
  for (const file of candidates) {
    if (fs.existsSync(file)) {
      const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;
        const eq = trimmed.indexOf('=');
        if (eq > 0) {
          const k = trimmed.slice(0, eq).trim();
          const v = trimmed.slice(eq + 1).trim();
          if (!env[k]) env[k] = v;
        }
      }
    }
  }
  return env;
}

function readSecrets() {
  if (!fs.existsSync(SECRETS_FILE)) {
    return {
      whatsappAccessToken: '',
      instagramAccessToken: '',
      facebookPageAccessToken: '',
      metaAppSecret: ''
    };
  }
  try {
    return JSON.parse(fs.readFileSync(SECRETS_FILE, 'utf8'));
  } catch {
    return {
      whatsappAccessToken: '',
      instagramAccessToken: '',
      facebookPageAccessToken: '',
      metaAppSecret: ''
    };
  }
}

function writeSecrets(nextSecrets) {
  const dir = path.dirname(SECRETS_FILE);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(SECRETS_FILE, JSON.stringify(nextSecrets, null, 2), 'utf8');
}

export function getPublicChannelView(db) {
  const secrets = readSecrets();
  const env = loadEnvConfig();
  const ch = db.channels || {};
  return {
    whatsapp: {
      connected: Boolean(ch.whatsapp?.connected),
      phone: ch.whatsapp?.phone || '',
      phoneNumberId: ch.whatsapp?.phoneNumberId || env.WHATSAPP_PHONE_NUMBER_ID || '',
      businessName: ch.whatsapp?.businessName || '',
      otpVerified: Boolean(ch.whatsapp?.otpVerified),
      otpPending: Boolean(ch.whatsapp?.pendingOtpHash && Date.now() < (ch.whatsapp?.pendingOtpExpiresAt || 0)),
      lastVerifiedAt: ch.whatsapp?.lastVerifiedAt || null,
      hasApiToken: Boolean(secrets.whatsappAccessToken || env.WHATSAPP_ACCESS_TOKEN)
    },
    instagram: {
      connected: Boolean(ch.instagram?.connected),
      handle: ch.instagram?.handle || '',
      accountId: ch.instagram?.accountId || env.INSTAGRAM_ACCOUNT_ID || '',
      pageName: ch.instagram?.pageName || '',
      loggedInAt: ch.instagram?.loggedInAt || null,
      hasApiToken: Boolean(secrets.instagramAccessToken || env.INSTAGRAM_ACCESS_TOKEN)
    },
    facebook: {
      connected: Boolean(ch.facebook?.connected),
      pageName: ch.facebook?.pageName || '',
      pageId: ch.facebook?.pageId || env.FACEBOOK_PAGE_ID || '',
      loggedInAt: ch.facebook?.loggedInAt || null,
      hasApiToken: Boolean(secrets.facebookPageAccessToken || env.FACEBOOK_PAGE_ACCESS_TOKEN)
    },
    webhook: {
      verifyToken: ch.webhook?.verifyToken || env.META_VERIFY_TOKEN || 'devibe_orderflow_verify_2026',
      hasAppSecret: Boolean(secrets.metaAppSecret || env.META_APP_SECRET),
      metaAppIdConfigured: Boolean(env.META_APP_ID),
      lastEventAt: ch.webhook?.lastEventAt || null,
      eventsReceived: ch.webhook?.eventsReceived || 0
    }
  };
}

export async function requestWhatsAppOtp(db, { phone, businessName, phoneNumberId, accessToken }) {
  const cleanPhone = String(phone || '').replace(/[^\d+]/g, '');
  if (cleanPhone.replace(/\D/g, '').length < 10) {
    throw new Error('Enter a valid WhatsApp Business phone number (at least 10 digits).');
  }

  const otp = String(crypto.randomInt(100000, 999999));
  const now = Date.now();

  if (accessToken || phoneNumberId) {
    const secrets = readSecrets();
    if (accessToken) secrets.whatsappAccessToken = String(accessToken).trim();
    writeSecrets(secrets);
  }

  db.channels.whatsapp = {
    ...db.channels.whatsapp,
    phone: cleanPhone,
    businessName: String(businessName || 'My Business').trim().slice(0, 80),
    phoneNumberId: String(phoneNumberId || db.channels.whatsapp?.phoneNumberId || '').trim(),
    pendingOtpHash: hashSecret(otp),
    pendingOtpExpiresAt: now + 10 * 60 * 1000,
    otpAttempts: 0
  };

  // Attempt live Meta WhatsApp Cloud API dispatch if credentials are provided
  const env = loadEnvConfig();
  const secrets = readSecrets();
  const activeToken = secrets.whatsappAccessToken || env.WHATSAPP_ACCESS_TOKEN;
  const activePhoneId = db.channels.whatsapp.phoneNumberId || env.WHATSAPP_PHONE_NUMBER_ID;

  let deliveryMode = 'local_sandbox';
  let apiStatusNote = 'Meta Cloud API token not configured yet — using local verification preview code.';

  if (activeToken && activePhoneId) {
    try {
      const targetRecipient = cleanPhone.replace(/\D/g, '');
      const resp = await fetch(`https://graph.facebook.com/v20.0/${encodeURIComponent(activePhoneId)}/messages`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${activeToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          to: targetRecipient,
          type: 'text',
          text: {
            body: `OrderFlow by DE VIBE verification code: ${otp}. Valid for 10 minutes.`
          }
        }),
        signal: AbortSignal.timeout(8000)
      });
      if (resp.ok) {
        deliveryMode = 'meta_cloud_api';
        apiStatusNote = 'OTP dispatched via WhatsApp Cloud API.';
      } else {
        const errBody = await resp.json().catch(() => ({}));
        apiStatusNote = `Cloud API returned ${resp.status}: ${errBody.error?.message || 'Fallback local verification active.'}`;
      }
    } catch (err) {
      apiStatusNote = `Cloud API unreachable (${err.message}). Fallback local verification active.`;
    }
  }

  return {
    success: true,
    deliveryMode,
    apiStatusNote,
    // Expose OTP preview ONLY when live Cloud API did not deliver it
    previewOtp: deliveryMode === 'local_sandbox' ? otp : undefined
  };
}

export function verifyWhatsAppOtp(db, { otp }) {
  const wa = db.channels.whatsapp || {};
  if (!wa.pendingOtpHash || !wa.pendingOtpExpiresAt) {
    throw new Error('No pending OTP found. Request a new OTP first.');
  }
  if (Date.now() > wa.pendingOtpExpiresAt) {
    throw new Error('OTP expired. Please request a fresh OTP.');
  }
  if ((wa.otpAttempts || 0) >= 5) {
    throw new Error('Too many failed attempts. Please request a new OTP.');
  }

  const submitted = String(otp || '').trim();
  if (hashSecret(submitted) !== wa.pendingOtpHash) {
    wa.otpAttempts = (wa.otpAttempts || 0) + 1;
    throw new Error(`Invalid OTP (${5 - wa.otpAttempts} attempts remaining).`);
  }

  wa.connected = true;
  wa.otpVerified = true;
  wa.pendingOtpHash = null;
  wa.pendingOtpExpiresAt = null;
  wa.otpAttempts = 0;
  wa.lastVerifiedAt = new Date().toISOString();
  db.channels.whatsapp = wa;

  return { success: true };
}

export function connectSocialChannel(db, { provider, handle, pageName, accountId, accessToken }) {
  const secrets = readSecrets();
  const now = new Date().toISOString();

  if (provider === 'instagram') {
    if (!handle && !accountId) throw new Error('Instagram handle or Business Account ID is required.');
    if (accessToken) secrets.instagramAccessToken = String(accessToken).trim();
    writeSecrets(secrets);
    db.channels.instagram = {
      connected: true,
      handle: String(handle || '').trim().replace(/^@?/, '@'),
      accountId: String(accountId || '').trim(),
      pageName: String(pageName || '').trim(),
      loggedInAt: now
    };
    return { success: true };
  }

  if (provider === 'facebook') {
    if (!pageName && !accountId) throw new Error('Facebook Page name or Page ID is required.');
    if (accessToken) secrets.facebookPageAccessToken = String(accessToken).trim();
    writeSecrets(secrets);
    db.channels.facebook = {
      connected: true,
      pageName: String(pageName || '').trim(),
      pageId: String(accountId || '').trim(),
      loggedInAt: now
    };
    return { success: true };
  }

  throw new Error('Unsupported channel provider.');
}

export function disconnectChannel(db, provider) {
  const secrets = readSecrets();
  if (provider === 'whatsapp') {
    secrets.whatsappAccessToken = '';
    db.channels.whatsapp = {
      connected: false,
      phone: '',
      phoneNumberId: '',
      businessName: '',
      otpVerified: false,
      pendingOtpHash: null,
      pendingOtpExpiresAt: null,
      otpAttempts: 0,
      lastVerifiedAt: null
    };
  } else if (provider === 'instagram') {
    secrets.instagramAccessToken = '';
    db.channels.instagram = { connected: false, handle: '', accountId: '', pageName: '', loggedInAt: null };
  } else if (provider === 'facebook') {
    secrets.facebookPageAccessToken = '';
    db.channels.facebook = { connected: false, pageName: '', pageId: '', loggedInAt: null };
  } else {
    throw new Error('Unknown channel provider.');
  }
  writeSecrets(secrets);
  return { success: true };
}

export function verifyMetaSignature(rawBody, signatureHeader) {
  const env = loadEnvConfig();
  const secrets = readSecrets();
  const appSecret = secrets.metaAppSecret || env.META_APP_SECRET;
  if (!appSecret) return true; // Local testing mode when no App Secret is set
  if (!signatureHeader || !signatureHeader.startsWith('sha256=')) return false;
  const expected = 'sha256=' + crypto.createHmac('sha256', appSecret).update(rawBody).digest('hex');
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(signatureHeader, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * Normalizes Meta Webhook payloads (WhatsApp Cloud API, Instagram Messaging, Facebook Messenger)
 * into clean OrderFlow Social Inbox entries.
 */
export function extractMetaWebhookMessages(payload) {
  const messages = [];
  if (!payload || typeof payload !== 'object') return messages;

  const objectType = payload.object;

  if (objectType === 'whatsapp_business_account') {
    for (const entry of payload.entry || []) {
      for (const change of entry.changes || []) {
        const value = change.value || {};
        const contacts = value.contacts || [];
        for (const msg of value.messages || []) {
          const sender = contacts.find(c => c.wa_id === msg.from) || contacts[0];
          const textBody = msg.text?.body || msg.button?.text || `[${msg.type || 'media'} message]`;
          messages.push({
            id: `MSG-${msg.id || crypto.randomUUID().slice(0, 8)}`,
            channel: 'WhatsApp',
            senderName: sender?.profile?.name || `WhatsApp ${msg.from}`,
            contact: msg.from || '',
            socialHandle: msg.from ? `+${msg.from}` : '',
            message: textBody,
            receivedAt: msg.timestamp ? new Date(Number(msg.timestamp) * 1000).toISOString() : new Date().toISOString(),
            status: 'unread',
            linkedOrderId: null
          });
        }
      }
    }
  } else if (objectType === 'instagram' || objectType === 'page') {
    const channel = objectType === 'instagram' ? 'Instagram' : 'Facebook';
    for (const entry of payload.entry || []) {
      for (const event of entry.messaging || []) {
        if (!event.message || event.message.is_echo) continue;
        const senderId = event.sender?.id || 'unknown';
        messages.push({
          id: `MSG-${event.message.mid || crypto.randomUUID().slice(0, 8)}`,
          channel,
          senderName: event.sender?.name || `${channel} User ${String(senderId).slice(-4)}`,
          contact: senderId,
          socialHandle: channel === 'Instagram' ? `@ig_${String(senderId).slice(-6)}` : `fb_${String(senderId).slice(-6)}`,
          message: event.message.text || '[Attachment / Media]',
          receivedAt: event.timestamp ? new Date(Number(event.timestamp)).toISOString() : new Date().toISOString(),
          status: 'unread',
          linkedOrderId: null
        });
      }
    }
  }

  return messages;
}

const CATALOG_HINTS = [
  { pattern: /soy\s*candles?|candles?/i, product: 'Soy Candle', defaultSize: '200 g', defaultPrice: 450 },
  { pattern: /handmade\s*soaps?|soaps?/i, product: 'Handmade Soap', defaultSize: 'Set of 4', defaultPrice: 380 },
  { pattern: /gift\s*hampers?|hampers?/i, product: 'Gift Hamper', defaultSize: 'Medium', defaultPrice: 1200 },
  { pattern: /resin\s*(?:photo\s*)?frames?|photo\s*frames?|frames?/i, product: 'Resin Photo Frame', defaultSize: '8 x 10 in', defaultPrice: 950 }
];

function heuristicParseChat({ text, channel, senderName, contact, socialHandle }) {
  const raw = String(text || '').trim();
  const phoneMatch = raw.match(/(?:\+?91[\s-]?)?([6-9]\d{9})/);
  const handleMatch = raw.match(/@([a-zA-Z0-9._]{2,30})/);
  const urgent = /\b(urgent|asap|tomorrow|today|rush|fast)\b/i.test(raw);

  // Delivery date detection: "in N days" or "DD Mon"
  let deliveryDate = '';
  const inDays = raw.match(/\bin\s+(\d{1,2})\s+days?\b/i);
  if (inDays) {
    const d = new Date();
    d.setDate(d.getDate() + Number(inDays[1]));
    deliveryDate = d.toISOString().slice(0, 10);
  } else {
    const dayMon = raw.match(/\b(\d{1,2})\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\b/i);
    if (dayMon) {
      const months = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
      const year = new Date().getFullYear();
      const d = new Date(year, months[dayMon[2].toLowerCase()], Number(dayMon[1]));
      if (!Number.isNaN(d.getTime())) {
        deliveryDate = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      }
    }
  }
  if (!deliveryDate) {
    const d = new Date();
    d.setDate(d.getDate() + 5);
    deliveryDate = d.toISOString().slice(0, 10);
  }

  // Payment detection
  let paymentStatus = 'Pending';
  let advancePaid = 0;
  const advMatch = raw.match(/(?:paid|advance|sent)\s*(?:rs\.?|₹)?\s*(\d{2,6})/i);
  if (advMatch) {
    advancePaid = Number(advMatch[1]);
    paymentStatus = 'Partial';
  } else if (/\b(full\s*paid|paid\s*full|payment\s*done)\b/i.test(raw)) {
    paymentStatus = 'Paid';
  }

  // Extract items
  const items = [];
  const qtyProductRegex = /(\d+)\s*(?:x\s*)?(soy\s*candles?|candles?|handmade\s*soaps?|soaps?|gift\s*hampers?|hampers?|resin\s*(?:photo\s*)?frames?|photo\s*frames?|frames?)(?:\s*\(?\s*(300\s*g|200\s*g|large|medium|small|set\s*of\s*4|8\s*x\s*10\s*in|12\s*x\s*12)\s*\)?)?/gi;
  let m;
  while ((m = qtyProductRegex.exec(raw)) !== null) {
    const qty = Math.max(1, Number(m[1]) || 1);
    const prodText = m[2];
    const sizeText = m[3] ? m[3].trim() : '';
    const catalog = CATALOG_HINTS.find(c => c.pattern.test(prodText));
    if (catalog) {
      let price = catalog.defaultPrice;
      if (/300\s*g/i.test(sizeText)) price = 620;
      if (/large/i.test(sizeText)) price = 1800;
      items.push({
        product: catalog.product,
        size: sizeText || catalog.defaultSize,
        qty,
        unitPrice: price
      });
    }
  }

  if (items.length === 0) {
    items.push({ product: 'Custom Order', size: '', qty: 1, unitPrice: 0 });
  }

  return {
    channel: channel || (handleMatch ? 'Instagram' : 'WhatsApp'),
    customerName: senderName || (handleMatch ? handleMatch[1] : 'New Customer'),
    contact: contact || (phoneMatch ? phoneMatch[1] : ''),
    socialHandle: socialHandle || (handleMatch ? `@${handleMatch[1]}` : ''),
    deliveryDate,
    urgent,
    items,
    paymentStatus,
    advancePaid,
    paymentMode: 'UPI',
    notes: raw.slice(0, 300),
    parserMode: 'smart_local_extractor'
  };
}

export async function parseChatToOrder({ text, channel, senderName, contact, socialHandle }) {
  const fallback = heuristicParseChat({ text, channel, senderName, contact, socialHandle });
  const env = loadEnvConfig();
  const apiKey = env.GEMINI_API_KEY || env.GOOGLE_API_KEY;
  if (!apiKey || apiKey === 'your_gemini_api_key_here') {
    return fallback;
  }

  const sanitizedText = String(text || '').trim().slice(0, 1000);
  const prompt = `Extract an e-commerce order JSON from this social chat message.
Return ONLY valid JSON with keys: customerName (string), contact (string), socialHandle (string), deliveryDate (YYYY-MM-DD, today is ${new Date().toISOString().slice(0, 10)}), urgent (boolean), paymentStatus ("Pending"|"Partial"|"Paid"), advancePaid (number), notes (string), items (array of {product, size, qty, unitPrice}).
Message: """${sanitizedText}"""`;

  try {
    const resp = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${apiKey}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0.1, responseMimeType: 'application/json' }
        }),
        signal: AbortSignal.timeout(8000)
      }
    );
    const data = await resp.json();
    const rawJson = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!rawJson) return fallback;
    const parsed = JSON.parse(rawJson);
    return {
      ...fallback,
      ...parsed,
      channel: channel || fallback.channel,
      items: Array.isArray(parsed.items) && parsed.items.length > 0 ? parsed.items : fallback.items,
      parserMode: 'gemini_ai_extractor'
    };
  } catch {
    return fallback;
  }
}

export function buildCustomerStatusMessage(order, templateType, upiId = 'devibe@upi') {
  const total = (order.items || []).reduce((s, i) => s + (Number(i.qty) || 0) * (Number(i.unitPrice) || 0), 0);
  const paid = order.paymentStatus === 'Paid' ? total : (order.paymentStatus === 'Partial' ? Number(order.advancePaid) || 0 : 0);
  const due = Math.max(0, total - paid);
  const itemsText = (order.items || []).map(i => `• ${i.qty} x ${i.product}${i.size ? ` (${i.size})` : ''}`).join('\n');

  switch (templateType) {
    case 'confirm':
      return `Hi ${order.customerName}! Thank you for your order *${order.id}* via ${order.channel}.\n\n*Items:*\n${itemsText}\n\n*Total:* ₹${total.toLocaleString('en-IN')}\n*Expected Delivery:* ${order.deliveryDate}\n\nWe will keep you updated at every step!`;
    case 'payment':
      return `Hi ${order.customerName}! Friendly reminder for order *${order.id}*.\nTotal: ₹${total.toLocaleString('en-IN')}${paid > 0 ? ` | Paid: ₹${paid.toLocaleString('en-IN')}` : ''}\n*Balance Due:* ₹${due.toLocaleString('en-IN')}\n\nPlease pay via UPI: *${upiId}* and share a screenshot here.`;
    case 'progress':
      return `Hi ${order.customerName}! Quick update on your order *${order.id}* — it is now in *${order.stage}*! Expected delivery: ${order.deliveryDate}.`;
    case 'dispatched':
      return `Great news ${order.customerName}! Your order *${order.id}* has been *Dispatched*${order.courierPartner ? ` via *${order.courierPartner}*` : ''}${order.trackingNumber ? `\nTracking ID: *${order.trackingNumber}*` : ''}.\nThank you for shopping with us!`;
    default:
      return `Hi ${order.customerName}, update regarding your order *${order.id}* (Status: ${order.stage}).`;
  }
}

export async function sendChannelReply(db, { channel, recipient, text }) {
  const env = loadEnvConfig();
  const secrets = readSecrets();

  if (channel === 'WhatsApp') {
    const token = secrets.whatsappAccessToken || env.WHATSAPP_ACCESS_TOKEN;
    const phoneId = db.channels?.whatsapp?.phoneNumberId || env.WHATSAPP_PHONE_NUMBER_ID;
    if (token && phoneId) {
      const resp = await fetch(`https://graph.facebook.com/v20.0/${encodeURIComponent(phoneId)}/messages`, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          to: String(recipient).replace(/\D/g, ''),
          type: 'text',
          text: { body: text }
        }),
        signal: AbortSignal.timeout(8000)
      });
      if (resp.ok) return { sentVia: 'meta_cloud_api' };
    }
    const cleanPhone = String(recipient || '').replace(/\D/g, '');
    const waNum = cleanPhone.length === 10 ? `91${cleanPhone}` : cleanPhone;
    return {
      sentVia: 'wa_me_link',
      waUrl: `https://wa.me/${waNum}?text=${encodeURIComponent(text)}`
    };
  }

  if (channel === 'Instagram' || channel === 'Facebook') {
    const token = channel === 'Instagram'
      ? (secrets.instagramAccessToken || env.INSTAGRAM_ACCESS_TOKEN)
      : (secrets.facebookPageAccessToken || env.FACEBOOK_PAGE_ACCESS_TOKEN);
    if (token && recipient && /^\d+$/.test(String(recipient))) {
      const resp = await fetch(`https://graph.facebook.com/v20.0/me/messages?access_token=${encodeURIComponent(token)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          recipient: { id: String(recipient) },
          message: { text }
        }),
        signal: AbortSignal.timeout(8000)
      });
      if (resp.ok) return { sentVia: 'meta_graph_api' };
    }
    return { sentVia: 'clipboard_ready' };
  }

  return { sentVia: 'clipboard_ready' };
}
