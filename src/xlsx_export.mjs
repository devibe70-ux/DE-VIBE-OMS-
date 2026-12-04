import zlib from 'zlib';
import {
  computeOrderTotal,
  computeAmountReceived,
  computeBalanceDue
} from './db.mjs';

/**
 * Pure Node.js Office Open XML (.xlsx) workbook generator with zero external dependencies.
 * Builds a valid multi-sheet Excel file (Orders, Line Items, Customers, Procurement).
 */

function escapeXml(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function colLetter(indexZero) {
  let n = indexZero + 1;
  let letters = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    letters = String.fromCharCode(65 + rem) + letters;
    n = Math.floor((n - 1) / 26);
  }
  return letters;
}

function buildWorksheetXml(rows) {
  const lines = [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">',
    '<sheetData>'
  ];

  rows.forEach((row, rIdx) => {
    const rowNum = rIdx + 1;
    const styleAttr = rIdx === 0 ? ' s="1"' : '';
    lines.push(`<row r="${rowNum}">`);
    row.forEach((cellVal, cIdx) => {
      const ref = `${colLetter(cIdx)}${rowNum}`;
      if (typeof cellVal === 'number' && Number.isFinite(cellVal)) {
        lines.push(`<c r="${ref}"${styleAttr}><v>${cellVal}</v></c>`);
      } else {
        lines.push(
          `<c r="${ref}" t="inlineStr"${styleAttr}><is><t>${escapeXml(cellVal)}</t></is></c>`
        );
      }
    });
    lines.push('</row>');
  });

  lines.push('</sheetData></worksheet>');
  return Buffer.from(lines.join(''), 'utf8');
}

// CRC32 table for standard ZIP container
const CRC_TABLE = (() => {
  const tbl = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    tbl[i] = c >>> 0;
  }
  return tbl;
})();

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function buildZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const rawData = entry.data;
    const compressed = zlib.deflateRawSync(rawData);
    const crc = crc32(rawData);

    // Local file header (30 bytes + name)
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4); // version needed
    localHeader.writeUInt16LE(0, 6); // flags
    localHeader.writeUInt16LE(8, 8); // deflate
    localHeader.writeUInt16LE(0, 10); // mod time
    localHeader.writeUInt16LE(0x5421, 12); // mod date
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(rawData.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, compressed);

    // Central directory header (46 bytes + name)
    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0, 8);
    centralHeader.writeUInt16LE(8, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0x5421, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(compressed.length, 20);
    centralHeader.writeUInt32LE(rawData.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compressed.length;
  }

  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralBuf, eocd]);
}

export function buildWorkbookBuffer(db) {
  const orderRows = [
    [
      'Order ID',
      'Channel',
      'Customer Name',
      'Contact / Phone',
      'Social Handle',
      'Order Date',
      'Delivery Date',
      'Urgent',
      'Stage',
      'Items Summary',
      'Order Total (INR)',
      'Payment Status',
      'Amount Received (INR)',
      'Balance Due (INR)',
      'Payment Mode',
      'Courier',
      'Tracking No',
      'Notes',
      'Archived'
    ]
  ];

  const itemRows = [
    ['Order ID', 'Order Date', 'Channel', 'Customer Name', 'Product', 'Size', 'Qty', 'Unit Price (INR)', 'Line Total (INR)']
  ];

  const customerMap = new Map();

  for (const o of db.orders || []) {
    const total = computeOrderTotal(o);
    const received = computeAmountReceived(o);
    const balance = computeBalanceDue(o);
    const summary = (o.items || [])
      .map(i => `${i.qty} x ${i.product}${i.size ? ` (${i.size})` : ''}`)
      .join(', ');

    orderRows.push([
      o.id,
      o.channel || 'WhatsApp',
      o.customerName,
      o.contact,
      o.socialHandle || '',
      o.orderDate,
      o.deliveryDate,
      o.urgent ? 'Yes' : 'No',
      o.stage,
      summary,
      total,
      o.paymentStatus,
      received,
      balance,
      o.paymentMode || 'UPI',
      o.courierPartner || '',
      o.trackingNumber || '',
      o.notes || '',
      o.archived ? 'Yes' : 'No'
    ]);

    for (const item of o.items || []) {
      const qty = Number(item.qty) || 0;
      const unitPrice = Number(item.unitPrice) || 0;
      itemRows.push([
        o.id,
        o.orderDate,
        o.channel || 'WhatsApp',
        o.customerName,
        item.product,
        item.size || '',
        qty,
        unitPrice,
        qty * unitPrice
      ]);
    }

    if (!o.archived) {
      const key = (o.contact || o.customerName || '').toLowerCase();
      if (!customerMap.has(key)) {
        customerMap.set(key, {
          name: o.customerName,
          contact: o.contact,
          channels: new Set(),
          orders: 0,
          inProgress: 0,
          totalSpent: 0,
          unpaid: 0
        });
      }
      const c = customerMap.get(key);
      c.channels.add(o.channel || 'WhatsApp');
      c.orders += 1;
      if (o.stage !== 'Dispatched') c.inProgress += 1;
      c.totalSpent += total;
      c.unpaid += balance;
    }
  }

  const customerRows = [
    ['Customer Name', 'Contact', 'Channels', 'Total Orders', 'In Progress', 'Total Value (INR)', 'Unpaid Balance (INR)']
  ];
  for (const c of customerMap.values()) {
    customerRows.push([
      c.name,
      c.contact,
      Array.from(c.channels).join(', '),
      c.orders,
      c.inProgress,
      c.totalSpent,
      c.unpaid
    ]);
  }

  const procurementRows = [
    ['Purchase ID', 'Purchase Date', 'Material Name', 'Quantity', 'Unit', 'Total Paid (INR)', 'Cost Per Unit (INR)', 'Supplier', 'Notes']
  ];
  for (const p of db.purchases || []) {
    const qty = Number(p.quantity) || 0;
    const paid = Number(p.totalPaid) || 0;
    procurementRows.push([
      p.id,
      p.purchaseDate,
      p.materialName,
      qty,
      p.unit || '',
      paid,
      qty > 0 ? Math.round((paid / qty) * 100) / 100 : 0,
      p.supplier || '',
      p.notes || ''
    ]);
  }

  const sheets = [
    { name: 'Orders', rows: orderRows },
    { name: 'Order Items', rows: itemRows },
    { name: 'Customers', rows: customerRows },
    { name: 'Procurement', rows: procurementRows }
  ];

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
  ${sheets.map((_, idx) => `<Override PartName="/xl/worksheets/sheet${idx + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}
</Types>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    ${sheets.map((s, idx) => `<sheet name="${escapeXml(s.name)}" sheetId="${idx + 1}" r:id="rId${idx + 1}"/>`).join('')}
  </sheets>
</workbook>`;

  const workbookRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${sheets.map((_, idx) => `<Relationship Id="rId${idx + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${idx + 1}.xml"/>`).join('')}
  <Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="2">
    <font><sz val="11"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><name val="Calibri"/></font>
  </fonts>
  <fills count="2">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFEDE9FE"/><bgColor indexed="64"/></patternFill></fill>
  </fills>
  <borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="2">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="1" fillId="1" borderId="0" xfId="0" applyFont="1" applyFill="1"/>
  </cellXfs>
</styleSheet>`;

  const entries = [
    { name: '[Content_Types].xml', data: Buffer.from(contentTypesXml, 'utf8') },
    { name: '_rels/.rels', data: Buffer.from(rootRelsXml, 'utf8') },
    { name: 'xl/workbook.xml', data: Buffer.from(workbookXml, 'utf8') },
    { name: 'xl/_rels/workbook.xml.rels', data: Buffer.from(workbookRelsXml, 'utf8') },
    { name: 'xl/styles.xml', data: Buffer.from(stylesXml, 'utf8') },
    ...sheets.map((s, idx) => ({
      name: `xl/worksheets/sheet${idx + 1}.xml`,
      data: buildWorksheetXml(s.rows)
    }))
  ];

  return buildZip(entries);
}
