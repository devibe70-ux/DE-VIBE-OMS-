import assert from 'assert';
import fs from 'fs';
import path from 'path';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const TEST_PORT = 4499;

async function waitForServer(url, timeoutMs = 6000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(url);
      if (r.ok) return;
    } catch {}
    await new Promise(r => setTimeout(r, 150));
  }
  throw new Error('Server did not start in time');
}

async function runTests() {
  const srv = spawn(process.execPath, ['server.mjs'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(TEST_PORT) },
    stdio: 'pipe'
  });

  try {
    const base = `http://127.0.0.1:${TEST_PORT}`;
    await waitForServer(`${base}/api/state`);

    // 1. State & Open Source + DPDP info
    const stateRes = await fetch(`${base}/api/state`);
    const state = await stateRes.json();
    assert.strictEqual(state.brandLock.productName, 'OrderFlow');
    assert.strictEqual(state.brandLock.vendor, 'DE VIBE');
    assert.strictEqual(state.brandLock.rebrandAllowed, true);
    assert.ok(state.settings.compliance.dataResidency.includes('India'));
    assert.ok(Array.isArray(state.orders) && state.orders.length > 0);

    // 2. WhatsApp OTP flow
    const otpReq = await fetch(`${base}/api/channels/whatsapp/request-otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone: '+91 98250 11204', businessName: 'DE VIBE Studio' })
    }).then(r => r.json());
    assert.strictEqual(otpReq.success, true);
    assert.ok(otpReq.previewOtp && otpReq.previewOtp.length === 6);

    const otpVerify = await fetch(`${base}/api/channels/whatsapp/verify-otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ otp: otpReq.previewOtp })
    }).then(r => r.json());
    assert.strictEqual(otpVerify.verified, true);
    assert.strictEqual(otpVerify.channels.whatsapp.connected, true);

    // 3. Instagram & Facebook login
    const igRes = await fetch(`${base}/api/channels/connect`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: 'instagram', handle: '@devibe.craft', accountId: '178414001' })
    }).then(r => r.json());
    assert.strictEqual(igRes.channels.instagram.connected, true);

    const fbRes = await fetch(`${base}/api/channels/connect`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: 'facebook', pageName: 'DE VIBE Craft', accountId: '100200300' })
    }).then(r => r.json());
    assert.strictEqual(fbRes.channels.facebook.connected, true);

    // 4. Smart Chat-to-Order + Order lifecycle + Undo
    const parsed = await fetch(`${base}/api/parse-chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        channel: 'WhatsApp',
        text: 'Hi! Need 2 Soy Candle 300g and 1 Gift Hamper Large in 4 days. Urgent! Paid 500 advance. 9825099887'
      })
    }).then(r => r.json());
    assert.ok(parsed.items.length >= 2);
    assert.strictEqual(parsed.urgent, true);
    assert.strictEqual(parsed.paymentStatus, 'Partial');

    const created = await fetch(`${base}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        channel: 'WhatsApp',
        customerName: 'Smoke Test Buyer',
        contact: '9825099887',
        orderDate: '2026-12-04',
        deliveryDate: '2026-12-08',
        urgent: true,
        items: parsed.items,
        paymentStatus: 'Partial',
        advancePaid: 500,
        paymentMode: 'UPI'
      })
    }).then(r => r.json());
    assert.ok(created.order.id.startsWith('ORD-'));

    const moved = await fetch(`${base}/api/orders/${created.order.id}/stage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ stage: 'Material Receipt' })
    }).then(r => r.json());
    assert.strictEqual(moved.order.stage, 'Material Receipt');

    const undone = await fetch(`${base}/api/orders/${created.order.id}/undo`, {
      method: 'POST'
    }).then(r => r.json());
    assert.strictEqual(undone.order.stage, 'Order Placed');

    // 5. Meta Webhook verification + incoming message
    const verifyTxt = await fetch(
      `${base}/api/webhooks/meta?hub.mode=subscribe&hub.verify_token=devibe_orderflow_verify_2026&hub.challenge=CHALLENGE_OK`
    ).then(r => r.text());
    assert.strictEqual(verifyTxt, 'CHALLENGE_OK');

    const whPost = await fetch(`${base}/api/webhooks/meta`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        object: 'whatsapp_business_account',
        entry: [{
          changes: [{
            value: {
              contacts: [{ wa_id: '919825012345', profile: { name: 'Webhook Customer' } }],
              messages: [{ id: 'wamid.test1', from: '919825012345', text: { body: 'Want 3 Soy Candle 200g' } }]
            }
          }]
        }]
      })
    }).then(r => r.json());
    assert.strictEqual(whPost.received, true);
    assert.strictEqual(whPost.count, 1);

    // 6. XLSX export check (PK zip signature)
    const xlsxBuf = Buffer.from(await fetch(`${base}/api/export/xlsx`).then(r => r.arrayBuffer()));
    assert.strictEqual(xlsxBuf.slice(0, 2).toString('utf8'), 'PK');
    assert.ok(xlsxBuf.length > 1000);

    // 7. DPDP Act 2023 Right to Access & Right to Erasure
    const dpdpExport = await fetch(`${base}/api/customers/export?key=9825099887`).then(r => r.json());
    assert.ok(dpdpExport.orders.length >= 1);
    assert.ok(dpdpExport.complianceAct.includes('2023'));

    const dpdpErase = await fetch(`${base}/api/customers/erase`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: '9825099887' })
    }).then(r => r.json());
    assert.strictEqual(dpdpErase.erased, true);
    assert.ok(dpdpErase.scrubbedOrders >= 1);
    const erasedOrder = dpdpErase.state.orders.find(o => o.id === created.order.id);
    assert.strictEqual(erasedOrder.customerName, 'Erased Customer (DPDP)');
    assert.strictEqual(erasedOrder.contact, '');
    assert.ok(erasedOrder.items.length >= 2); // Financial items preserved for GST

    console.log('ALL ORDERFLOW SMOKE TESTS PASSED');
  } finally {
    srv.kill();
    // Clean up test DB artifacts created during test if needed
    const dataDir = path.join(ROOT, 'data');
    if (fs.existsSync(dataDir)) {
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  }
}

runTests().catch(err => {
  console.error('SMOKE TEST FAILED:', err);
  process.exit(1);
});
