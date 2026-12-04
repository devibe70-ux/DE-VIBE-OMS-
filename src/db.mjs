import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT_DIR, 'data');
const BACKUPS_DIR = path.join(DATA_DIR, 'backups');
const DB_FILE = path.join(DATA_DIR, 'oms_database.json');

export const STAGES = [
  'Order Placed',
  'Material Receipt',
  'Work in Progress',
  'Ready to Dispatch',
  'Dispatched'
];

export const STAGE_NEXT_HINTS = {
  'Order Placed': 'buy material from supplier',
  'Material Receipt': 'start work',
  'Work in Progress': 'finish, let it cure, then mark ready',
  'Ready to Dispatch': 'pack and book courier',
  'Dispatched': 'confirm delivery with customer'
};

export const CHANNELS = ['WhatsApp', 'Instagram', 'Facebook', 'Direct'];
export const PAYMENT_MODES = ['UPI', 'Bank Transfer', 'Cash', 'COD', 'Card'];

export const BRAND_LOCK = Object.freeze({
  productName: 'OrderFlow',
  vendor: 'DE VIBE',
  tagline: 'Manage your orders better.',
  licenseType: 'Open Source — MIT License (DE VIBE)',
  dpdpMode: 'India Local-First Storage (DPDP Act 2023 Compliant)',
  dataResidency: 'India (On-Device / Local Server Only)',
  rebrandAllowed: true
});

function ensureDirs() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(BACKUPS_DIR)) fs.mkdirSync(BACKUPS_DIR, { recursive: true });
}

function isoDateOffset(daysOffset) {
  const d = new Date();
  d.setDate(d.getDate() + daysOffset);
  return d.toISOString().slice(0, 10);
}

function isoDateTimeOffset(daysOffset, hour = 10, min = 30) {
  const d = new Date();
  d.setDate(d.getDate() + daysOffset);
  d.setHours(hour, min, 0, 0);
  return d.toISOString();
}

function monthDate(monthsAgo, day) {
  const d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() - monthsAgo);
  const maxDay = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  d.setDate(Math.min(day, maxDay));
  return d.toISOString().slice(0, 10);
}

function buildSeedData() {
  const today = isoDateOffset(0);

  const orders = [
    {
      id: 'ORD-2026-12-001',
      channel: 'WhatsApp',
      customerName: 'Asha Verma',
      contact: '9825011204',
      socialHandle: '+91 98250 11204',
      orderDate: isoDateOffset(-12),
      deliveryDate: isoDateOffset(-2),
      urgent: true,
      stage: 'Work in Progress',
      stageEnteredAt: isoDateTimeOffset(-9, 11, 15),
      items: [
        { product: 'Gift Hamper', size: 'Large', qty: 1, unitPrice: 1760 },
        { product: 'Soy Candle', size: '200 g', qty: 2, unitPrice: 470 }
      ],
      paymentStatus: 'Pending',
      advancePaid: 0,
      paymentMode: 'UPI',
      courierPartner: '',
      trackingNumber: '',
      notes: 'Gold ribbon. Anniversary gift, add a name card for Rohan & Meera.',
      archived: false,
      updatedAt: isoDateTimeOffset(-1, 16, 40),
      timeline: [
        { from: null, to: 'Order Placed', at: isoDateTimeOffset(-12, 10, 15), note: 'Received on WhatsApp' },
        { from: 'Order Placed', to: 'Material Receipt', at: isoDateTimeOffset(-10, 14, 20) },
        { from: 'Material Receipt', to: 'Work in Progress', at: isoDateTimeOffset(-9, 11, 15) }
      ],
      undoSnapshot: null
    },
    {
      id: 'ORD-2026-12-002',
      channel: 'Instagram',
      customerName: 'Riya Sen',
      contact: '9819204411',
      socialHandle: '@riya.sen.studio',
      orderDate: isoDateOffset(-7),
      deliveryDate: today,
      urgent: false,
      stage: 'Ready to Dispatch',
      stageEnteredAt: isoDateTimeOffset(0, 9, 10),
      items: [
        { product: 'Resin Photo Frame', size: '8 x 10 in', qty: 2, unitPrice: 950 }
      ],
      paymentStatus: 'Partial',
      advancePaid: 900,
      paymentMode: 'UPI',
      courierPartner: 'Delhivery',
      trackingNumber: '',
      notes: 'Pressed white baby breath flowers + gold flakes. Balance ₹1,000 before courier pickup.',
      archived: false,
      updatedAt: isoDateTimeOffset(0, 9, 10),
      timeline: [
        { from: null, to: 'Order Placed', at: isoDateTimeOffset(-7, 13, 0), note: 'Converted from Instagram DM' },
        { from: 'Order Placed', to: 'Material Receipt', at: isoDateTimeOffset(-5, 11, 30) },
        { from: 'Material Receipt', to: 'Work in Progress', at: isoDateTimeOffset(-4, 15, 0) },
        { from: 'Work in Progress', to: 'Ready to Dispatch', at: isoDateTimeOffset(0, 9, 10) }
      ],
      undoSnapshot: null
    },
    {
      id: 'ORD-2026-12-003',
      channel: 'Facebook',
      customerName: 'Ravi Menon',
      contact: '9745088312',
      socialHandle: 'fb.com/ravi.menon',
      orderDate: isoDateOffset(-4),
      deliveryDate: isoDateOffset(2),
      urgent: false,
      stage: 'Order Placed',
      stageEnteredAt: isoDateTimeOffset(-4, 10, 0),
      items: [
        { product: 'Gift Hamper', size: 'Large', qty: 2, unitPrice: 1800 }
      ],
      paymentStatus: 'Pending',
      advancePaid: 0,
      paymentMode: 'UPI',
      courierPartner: '',
      trackingNumber: '',
      notes: 'Corporate Diwali/New Year welcome box theme, dark green wrap.',
      archived: false,
      updatedAt: isoDateTimeOffset(-4, 10, 0),
      timeline: [
        { from: null, to: 'Order Placed', at: isoDateTimeOffset(-4, 10, 0), note: 'Facebook Marketplace inquiry' }
      ],
      undoSnapshot: null
    },
    {
      id: 'ORD-2026-12-004',
      channel: 'WhatsApp',
      customerName: 'Maya Dutta',
      contact: '9830110177',
      socialHandle: '+91 98301 10177',
      orderDate: isoDateOffset(-10),
      deliveryDate: isoDateOffset(3),
      urgent: false,
      stage: 'Work in Progress',
      stageEnteredAt: isoDateTimeOffset(-8, 12, 30),
      items: [
        { product: 'Soy Candle', size: '200 g', qty: 10, unitPrice: 450 },
        { product: 'Handmade Soap', size: 'Set of 4', qty: 3, unitPrice: 380 }
      ],
      paymentStatus: 'Partial',
      advancePaid: 2500,
      paymentMode: 'Bank Transfer',
      courierPartner: '',
      trackingNumber: '',
      notes: 'Lavender and vanilla only.',
      archived: false,
      updatedAt: isoDateTimeOffset(-2, 10, 45),
      timeline: [
        { from: null, to: 'Order Placed', at: isoDateTimeOffset(-10, 10, 30) },
        { from: 'Order Placed', to: 'Material Receipt', at: isoDateTimeOffset(-9, 11, 30) },
        { from: 'Material Receipt', to: 'Work in Progress', at: isoDateTimeOffset(-8, 12, 30) }
      ],
      undoSnapshot: null
    },
    {
      id: 'ORD-2026-12-005',
      channel: 'Instagram',
      customerName: 'Zoya Ali',
      contact: '9871145090',
      socialHandle: '@zoya.creates',
      orderDate: isoDateOffset(-6),
      deliveryDate: isoDateOffset(1),
      urgent: false,
      stage: 'Ready to Dispatch',
      stageEnteredAt: isoDateTimeOffset(0, 10, 43),
      items: [
        { product: 'Soy Candle', size: '300 g', qty: 4, unitPrice: 620 }
      ],
      paymentStatus: 'Paid',
      advancePaid: 2480,
      paymentMode: 'UPI',
      courierPartner: 'BlueDart',
      trackingNumber: '',
      notes: 'Include thank-you card.',
      archived: false,
      updatedAt: isoDateTimeOffset(0, 10, 43),
      timeline: [
        { from: null, to: 'Order Placed', at: isoDateTimeOffset(-6, 12, 10) },
        { from: 'Order Placed', to: 'Material Receipt', at: isoDateTimeOffset(-5, 16, 0) },
        { from: 'Material Receipt', to: 'Work in Progress', at: isoDateTimeOffset(-3, 10, 0) },
        { from: 'Work in Progress', to: 'Ready to Dispatch', at: isoDateTimeOffset(0, 10, 43) }
      ],
      undoSnapshot: null
    },
    {
      id: 'ORD-2026-12-006',
      channel: 'WhatsApp',
      customerName: 'Kiran Shah',
      contact: '9824055112',
      socialHandle: '+91 98240 55112',
      orderDate: isoDateOffset(-2),
      deliveryDate: isoDateOffset(6),
      urgent: false,
      stage: 'Material Receipt',
      stageEnteredAt: isoDateTimeOffset(-1, 15, 20),
      items: [
        { product: 'Soy Candle', size: '200 g', qty: 5, unitPrice: 450 }
      ],
      paymentStatus: 'Pending',
      advancePaid: 0,
      paymentMode: 'UPI',
      courierPartner: '',
      trackingNumber: '',
      notes: 'Cinnamon & sandalwood blend.',
      archived: false,
      updatedAt: isoDateTimeOffset(-1, 15, 20),
      timeline: [
        { from: null, to: 'Order Placed', at: isoDateTimeOffset(-2, 11, 0) },
        { from: 'Order Placed', to: 'Material Receipt', at: isoDateTimeOffset(-1, 15, 20) }
      ],
      undoSnapshot: null
    },
    {
      id: 'ORD-2026-12-007',
      channel: 'Instagram',
      customerName: 'Nina Kapoor',
      contact: '9810010234',
      socialHandle: '@nina_kapoor99',
      orderDate: isoDateOffset(-8),
      deliveryDate: isoDateOffset(-1),
      urgent: false,
      stage: 'Dispatched',
      stageEnteredAt: isoDateTimeOffset(-1, 17, 15),
      items: [
        { product: 'Soy Candle', size: '300 g', qty: 12, unitPrice: 600 },
        { product: 'Gift Hamper', size: 'Medium', qty: 4, unitPrice: 1200 }
      ],
      paymentStatus: 'Paid',
      advancePaid: 12000,
      paymentMode: 'UPI',
      courierPartner: 'DTDC',
      trackingNumber: 'D78451209IN',
      notes: 'Bridesmaid favor boxes with satin ribbon.',
      archived: false,
      updatedAt: isoDateTimeOffset(-1, 17, 15),
      timeline: [
        { from: null, to: 'Order Placed', at: isoDateTimeOffset(-8, 10, 0) },
        { from: 'Order Placed', to: 'Material Receipt', at: isoDateTimeOffset(-7, 12, 0) },
        { from: 'Material Receipt', to: 'Work in Progress', at: isoDateTimeOffset(-6, 9, 30) },
        { from: 'Work in Progress', to: 'Ready to Dispatch', at: isoDateTimeOffset(-2, 15, 0) },
        { from: 'Ready to Dispatch', to: 'Dispatched', at: isoDateTimeOffset(-1, 17, 15) }
      ],
      undoSnapshot: null
    },
    {
      id: 'ORD-2026-12-008',
      channel: 'Facebook',
      customerName: 'Isha Paul',
      contact: '9831199801',
      socialHandle: 'fb.com/isha.paul',
      orderDate: isoDateOffset(-3),
      deliveryDate: isoDateOffset(5),
      urgent: false,
      stage: 'Work in Progress',
      stageEnteredAt: isoDateTimeOffset(-1, 10, 0),
      items: [
        { product: 'Handmade Soap', size: 'Set of 4', qty: 6, unitPrice: 380 }
      ],
      paymentStatus: 'Paid',
      advancePaid: 2280,
      paymentMode: 'UPI',
      courierPartner: '',
      trackingNumber: '',
      notes: 'Rose clay & charcoal mix.',
      archived: false,
      updatedAt: isoDateTimeOffset(-1, 10, 0),
      timeline: [
        { from: null, to: 'Order Placed', at: isoDateTimeOffset(-3, 14, 0) },
        { from: 'Order Placed', to: 'Material Receipt', at: isoDateTimeOffset(-2, 16, 0) },
        { from: 'Material Receipt', to: 'Work in Progress', at: isoDateTimeOffset(-1, 10, 0) }
      ],
      undoSnapshot: null
    },
    {
      id: 'ORD-2026-12-009',
      channel: 'WhatsApp',
      customerName: 'Dev Malik',
      contact: '9899044110',
      socialHandle: '+91 98990 44110',
      orderDate: isoDateOffset(-9),
      deliveryDate: isoDateOffset(-3),
      urgent: false,
      stage: 'Dispatched',
      stageEnteredAt: isoDateTimeOffset(-3, 18, 0),
      items: [
        { product: 'Gift Hamper', size: 'Medium', qty: 3, unitPrice: 1200 }
      ],
      paymentStatus: 'Pending',
      advancePaid: 0,
      paymentMode: 'COD',
      courierPartner: 'Shiprocket',
      trackingNumber: 'SR90118234',
      notes: 'COD settlement pending from courier.',
      archived: false,
      updatedAt: isoDateTimeOffset(-3, 18, 0),
      timeline: [
        { from: null, to: 'Order Placed', at: isoDateTimeOffset(-9, 9, 0) },
        { from: 'Order Placed', to: 'Material Receipt', at: isoDateTimeOffset(-8, 11, 0) },
        { from: 'Material Receipt', to: 'Work in Progress', at: isoDateTimeOffset(-7, 13, 0) },
        { from: 'Work in Progress', to: 'Ready to Dispatch', at: isoDateTimeOffset(-4, 15, 0) },
        { from: 'Ready to Dispatch', to: 'Dispatched', at: isoDateTimeOffset(-3, 18, 0) }
      ],
      undoSnapshot: null
    },
    // Historical months for the 6-month Profit/Loss chart & returning customer history
    {
      id: 'ORD-2026-11-014',
      channel: 'Instagram',
      customerName: 'Nina Kapoor',
      contact: '9810010234',
      socialHandle: '@nina_kapoor99',
      orderDate: monthDate(1, 8),
      deliveryDate: monthDate(1, 18),
      urgent: false,
      stage: 'Dispatched',
      stageEnteredAt: `${monthDate(1, 17)}T16:00:00.000Z`,
      items: [
        { product: 'Gift Hamper', size: 'Large', qty: 5, unitPrice: 1800 },
        { product: 'Soy Candle', size: '200 g', qty: 8, unitPrice: 480 }
      ],
      paymentStatus: 'Paid',
      advancePaid: 12840,
      paymentMode: 'UPI',
      courierPartner: 'BlueDart',
      trackingNumber: 'BD66510291',
      notes: 'Festive repeat order.',
      archived: false,
      updatedAt: `${monthDate(1, 17)}T16:00:00.000Z`,
      timeline: [{ from: null, to: 'Dispatched', at: `${monthDate(1, 17)}T16:00:00.000Z` }],
      undoSnapshot: null
    },
    {
      id: 'ORD-2026-10-008',
      channel: 'WhatsApp',
      customerName: 'Leela Rao',
      contact: '9845010166',
      socialHandle: '+91 98450 10166',
      orderDate: monthDate(2, 7),
      deliveryDate: monthDate(2, 16),
      urgent: false,
      stage: 'Dispatched',
      stageEnteredAt: `${monthDate(2, 15)}T14:00:00.000Z`,
      items: [
        { product: 'Gift Hamper', size: 'Large', qty: 8, unitPrice: 1800 }
      ],
      paymentStatus: 'Paid',
      advancePaid: 14400,
      paymentMode: 'Bank Transfer',
      courierPartner: 'Delhivery',
      trackingNumber: 'DL3319201',
      notes: 'Housewarming return gifts.',
      archived: false,
      updatedAt: `${monthDate(2, 15)}T14:00:00.000Z`,
      timeline: [{ from: null, to: 'Dispatched', at: `${monthDate(2, 15)}T14:00:00.000Z` }],
      undoSnapshot: null
    },
    {
      id: 'ORD-2026-09-004',
      channel: 'Facebook',
      customerName: 'Omor Khan',
      contact: '9820088122',
      socialHandle: 'fb.com/omor.khan',
      orderDate: monthDate(3, 12),
      deliveryDate: monthDate(3, 20),
      urgent: false,
      stage: 'Dispatched',
      stageEnteredAt: `${monthDate(3, 19)}T11:00:00.000Z`,
      items: [
        { product: 'Soy Candle', size: '300 g', qty: 12, unitPrice: 600 }
      ],
      paymentStatus: 'Paid',
      advancePaid: 7200,
      paymentMode: 'UPI',
      courierPartner: 'DTDC',
      trackingNumber: 'DT119204',
      notes: 'Wedding table favors.',
      archived: false,
      updatedAt: `${monthDate(3, 19)}T11:00:00.000Z`,
      timeline: [{ from: null, to: 'Dispatched', at: `${monthDate(3, 19)}T11:00:00.000Z` }],
      undoSnapshot: null
    },
    {
      id: 'ORD-2026-08-002',
      channel: 'WhatsApp',
      customerName: 'Tara Bose',
      contact: '9811177204',
      socialHandle: '+91 98111 77204',
      orderDate: monthDate(4, 14),
      deliveryDate: monthDate(4, 24),
      urgent: false,
      stage: 'Dispatched',
      stageEnteredAt: `${monthDate(4, 22)}T10:00:00.000Z`,
      items: [
        { product: 'Handmade Soap', size: 'Set of 4', qty: 12, unitPrice: 380 },
        { product: 'Resin Photo Frame', size: '8 x 10 in', qty: 2, unitPrice: 950 }
      ],
      paymentStatus: 'Paid',
      advancePaid: 6460,
      paymentMode: 'UPI',
      courierPartner: 'Delhivery',
      trackingNumber: 'DL882019',
      notes: 'Bulk studio stock.',
      archived: false,
      updatedAt: `${monthDate(4, 22)}T10:00:00.000Z`,
      timeline: [{ from: null, to: 'Dispatched', at: `${monthDate(4, 22)}T10:00:00.000Z` }],
      undoSnapshot: null
    },
    {
      id: 'ORD-2026-07-001',
      channel: 'Instagram',
      customerName: 'Asha Verma',
      contact: '9825011204',
      socialHandle: '@asha.verma',
      orderDate: monthDate(5, 11),
      deliveryDate: monthDate(5, 19),
      urgent: false,
      stage: 'Dispatched',
      stageEnteredAt: `${monthDate(5, 18)}T12:00:00.000Z`,
      items: [
        { product: 'Soy Candle', size: '200 g', qty: 15, unitPrice: 450 }
      ],
      paymentStatus: 'Paid',
      advancePaid: 6750,
      paymentMode: 'UPI',
      courierPartner: 'BlueDart',
      trackingNumber: 'BD110023',
      notes: 'First batch.',
      archived: false,
      updatedAt: `${monthDate(5, 18)}T12:00:00.000Z`,
      timeline: [{ from: null, to: 'Dispatched', at: `${monthDate(5, 18)}T12:00:00.000Z` }],
      undoSnapshot: null
    }
  ];

  const purchases = [
    {
      id: 'PUR-2026-12-001',
      materialName: 'Soy Wax',
      quantity: 10,
      unit: 'kg',
      totalPaid: 3600,
      purchaseDate: isoDateOffset(-6),
      supplier: 'Candle Supply Co',
      notes: 'Natural flake grade A'
    },
    {
      id: 'PUR-2026-12-002',
      materialName: 'Fragrance Oil',
      quantity: 500,
      unit: 'ml',
      totalPaid: 2100,
      purchaseDate: isoDateOffset(-5),
      supplier: 'Aroma Mart',
      notes: 'Lavender & Vanilla'
    },
    {
      id: 'PUR-2026-12-003',
      materialName: 'Glass Jars',
      quantity: 40,
      unit: 'pcs',
      totalPaid: 2400,
      purchaseDate: isoDateOffset(-4),
      supplier: 'Jar House',
      notes: 'Amber matte 200g'
    },
    {
      id: 'PUR-2026-12-004',
      materialName: 'Gift Boxes',
      quantity: 40,
      unit: 'pcs',
      totalPaid: 2800,
      purchaseDate: isoDateOffset(-3),
      supplier: 'PackRight',
      notes: 'Rigid magnetic boxes'
    },
    {
      id: 'PUR-2026-12-005',
      materialName: 'Ribbon',
      quantity: 10,
      unit: 'rolls',
      totalPaid: 620,
      purchaseDate: isoDateOffset(-2),
      supplier: 'PackRight',
      notes: 'Satin gold & sage'
    },
    {
      id: 'PUR-2026-12-006',
      materialName: 'Soap Base',
      quantity: 6,
      unit: 'kg',
      totalPaid: 1940,
      purchaseDate: isoDateOffset(-1),
      supplier: 'Candle Supply Co',
      notes: 'Goat milk melt & pour'
    },
    {
      id: 'PUR-2026-11-001',
      materialName: 'Soy Wax',
      quantity: 12,
      unit: 'kg',
      totalPaid: 4200,
      purchaseDate: monthDate(1, 10),
      supplier: 'Candle Supply Co',
      notes: 'November restock'
    },
    {
      id: 'PUR-2026-10-001',
      materialName: 'Resin & Hardener Kit',
      quantity: 8,
      unit: 'kg',
      totalPaid: 5600,
      purchaseDate: monthDate(2, 5),
      supplier: 'CraftChem India',
      notes: '2:1 crystal clear'
    },
    {
      id: 'PUR-2026-09-001',
      materialName: 'Glass Jars',
      quantity: 160,
      unit: 'pcs',
      totalPaid: 9600,
      purchaseDate: monthDate(3, 8),
      supplier: 'Jar House',
      notes: 'Bulk quarterly stock (caused Sep dip)'
    },
    {
      id: 'PUR-2026-08-001',
      materialName: 'Soap Base',
      quantity: 10,
      unit: 'kg',
      totalPaid: 3100,
      purchaseDate: monthDate(4, 12),
      supplier: 'Candle Supply Co',
      notes: 'August batch'
    },
    {
      id: 'PUR-2026-07-001',
      materialName: 'Soy Wax',
      quantity: 8,
      unit: 'kg',
      totalPaid: 2950,
      purchaseDate: monthDate(5, 9),
      supplier: 'Candle Supply Co',
      notes: 'Starter batch'
    }
  ];

  const inbox = [
    {
      id: 'MSG-1001',
      channel: 'WhatsApp',
      senderName: 'Sneha Joshi',
      contact: '9825400192',
      socialHandle: '+91 98254 00192',
      message: 'Hi! Need 3 Soy Candle 300g lavender and 2 Handmade Soap Set of 4 by 12 Dec. Urgent wedding gift! Total kitna hoga? Please share UPI.',
      receivedAt: isoDateTimeOffset(0, 1, 15),
      status: 'unread',
      linkedOrderId: null
    },
    {
      id: 'MSG-1002',
      channel: 'Instagram',
      senderName: 'Kavya Nair',
      contact: '9845501920',
      socialHandle: '@kavya.decor',
      message: 'Hey saw your reel! Can I order 2 Resin Photo Frame 8x10 in with blue dried flowers? Need delivery in 5 days. My number is 9845501920.',
      receivedAt: isoDateTimeOffset(0, 0, 45),
      status: 'unread',
      linkedOrderId: null
    },
    {
      id: 'MSG-1003',
      channel: 'Facebook',
      senderName: 'Arjun Patel',
      contact: '9909911223',
      socialHandle: 'fb.com/arjun.patel.ahd',
      message: 'Hello, saw your FB post for Gift Hamper Medium. Want 4 hampers for family function next week. Paid 2000 advance via UPI.',
      receivedAt: isoDateTimeOffset(-1, 19, 20),
      status: 'unread',
      linkedOrderId: null
    }
  ];

  return {
    meta: {
      brand: BRAND_LOCK.productName,
      vendor: BRAND_LOCK.vendor,
      licenseKey: 'DEVIBE-OMS-LOCAL-2026',
      createdAt: new Date().toISOString(),
      lastAutoBackupDate: today
    },
    orders,
    purchases,
    inbox,
    channels: {
      whatsapp: {
        connected: false,
        phone: '',
        phoneNumberId: '',
        businessName: '',
        otpVerified: false,
        pendingOtpHash: null,
        pendingOtpExpiresAt: null,
        otpAttempts: 0,
        lastVerifiedAt: null,
        mode: 'otp_or_cloud_api'
      },
      instagram: {
        connected: false,
        handle: '',
        accountId: '',
        pageName: '',
        loggedInAt: null
      },
      facebook: {
        connected: false,
        pageName: '',
        pageId: '',
        loggedInAt: null
      },
      webhook: {
        verifyToken: process.env.META_VERIFY_TOKEN || 'devibe_orderflow_verify_2026',
        lastEventAt: null,
        eventsReceived: 0
      }
    },
    settings: {
      expectedDays: {
        'Order Placed': 2,
        'Material Receipt': 1,
        'Work in Progress': 5,
        'Ready to Dispatch': 1
      },
      appearance: {
        mode: 'light',
        palette: 'graphite',
        accent: 'purple'
      },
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
    }
  };
}

export function initDatabase() {
  ensureDirs();
  if (fs.existsSync(DB_FILE)) {
    try {
      const db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
      ensureDailyBackup(db);
      return db;
    } catch (e) {
      console.warn('[OMS DB] Corrupt JSON detected, re-seeding fresh database:', e.message);
    }
  }
  const seed = buildSeedData();
  fs.writeFileSync(DB_FILE, JSON.stringify(seed, null, 2), 'utf8');
  createBackup(seed);
  return seed;
}

export function getDb() {
  if (!fs.existsSync(DB_FILE)) return initDatabase();
  return JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
}

export function saveDb(db) {
  ensureDirs();
  db.meta = db.meta || {};
  db.meta.brand = BRAND_LOCK.productName;
  db.meta.vendor = BRAND_LOCK.vendor;
  fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2), 'utf8');
  ensureDailyBackup(db);
  return db;
}

export function ensureDailyBackup(db) {
  const today = new Date().toISOString().slice(0, 10);
  const target = path.join(BACKUPS_DIR, `OrderFlow_Backup_${today}.json`);
  if (!fs.existsSync(target)) {
    createBackup(db, today);
  }
}

export function createBackup(db, labelDate = null) {
  ensureDirs();
  const stamp = labelDate || new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const fileName = `OrderFlow_Backup_${stamp}.json`;
  const filePath = path.join(BACKUPS_DIR, fileName);
  fs.writeFileSync(filePath, JSON.stringify(db, null, 2), 'utf8');
  pruneOldBackups(14);
  const stat = fs.statSync(filePath);
  return {
    fileName,
    createdAt: stat.mtime.toISOString(),
    sizeBytes: stat.size
  };
}

function pruneOldBackups(keepCount = 14) {
  const files = fs.readdirSync(BACKUPS_DIR)
    .filter(f => f.startsWith('OrderFlow_Backup_') && f.endsWith('.json'))
    .map(f => ({
      name: f,
      full: path.join(BACKUPS_DIR, f),
      mtime: fs.statSync(path.join(BACKUPS_DIR, f)).mtimeMs
    }))
    .sort((a, b) => b.mtime - a.mtime);

  for (const extra of files.slice(keepCount)) {
    try { fs.unlinkSync(extra.full); } catch {}
  }
}

export function listBackups() {
  ensureDirs();
  return fs.readdirSync(BACKUPS_DIR)
    .filter(f => f.startsWith('OrderFlow_Backup_') && f.endsWith('.json'))
    .map(f => {
      const st = fs.statSync(path.join(BACKUPS_DIR, f));
      return {
        fileName: f,
        createdAt: st.mtime.toISOString(),
        sizeBytes: st.size
      };
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function restoreBackup(fileName) {
  ensureDirs();
  const safeName = path.basename(fileName);
  const fullPath = path.join(BACKUPS_DIR, safeName);
  if (!fs.existsSync(fullPath)) {
    throw new Error('Backup file not found.');
  }
  const restored = JSON.parse(fs.readFileSync(fullPath, 'utf8'));
  saveDb(restored);
  return restored;
}

export function computeOrderTotal(order) {
  return (order.items || []).reduce((sum, item) => {
    const qty = Number(item.qty) || 0;
    const price = Number(item.unitPrice) || 0;
    return sum + qty * price;
  }, 0);
}

export function computeAmountReceived(order) {
  const total = computeOrderTotal(order);
  if (order.paymentStatus === 'Paid') return total;
  if (order.paymentStatus === 'Partial') {
    return Math.min(total, Math.max(0, Number(order.advancePaid) || 0));
  }
  return 0;
}

export function computeBalanceDue(order) {
  const total = computeOrderTotal(order);
  const received = computeAmountReceived(order);
  return Math.max(0, total - received);
}

export function generateNextOrderId(db, orderDate) {
  const ym = (orderDate || new Date().toISOString().slice(0, 10)).slice(0, 7);
  const prefix = `ORD-${ym}-`;
  let maxSeq = 0;
  for (const o of db.orders || []) {
    if (String(o.id).startsWith(prefix)) {
      const n = parseInt(String(o.id).slice(prefix.length), 10);
      if (!Number.isNaN(n) && n > maxSeq) maxSeq = n;
    }
  }
  return `${prefix}${String(maxSeq + 1).padStart(3, '0')}`;
}

export function generateNextPurchaseId(db, purchaseDate) {
  const ym = (purchaseDate || new Date().toISOString().slice(0, 10)).slice(0, 7);
  const prefix = `PUR-${ym}-`;
  let maxSeq = 0;
  for (const p of db.purchases || []) {
    if (String(p.id).startsWith(prefix)) {
      const n = parseInt(String(p.id).slice(prefix.length), 10);
      if (!Number.isNaN(n) && n > maxSeq) maxSeq = n;
    }
  }
  return `${prefix}${String(maxSeq + 1).padStart(3, '0')}`;
}

export function hashSecret(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}
