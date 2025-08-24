/**
 * Missive ↔ WhatsApp Cloud API bridge
 * Minimal express app
 * - Receives WhatsApp webhooks at /meta/webhook
 * - Verifies Meta webhook (GET)
 * - For inbound messages, creates a Custom Channel message in Missive via POST /v1/messages
 * - Receives Missive custom channel webhooks at /missive/outbound and relays replies to WhatsApp
 *
 * Readme covers setup. This file keeps logic simple and commented.
 */
const express = require('express');
const bodyParser = require('body-parser');
const axios = require('axios');
require('dotenv').config();

const app = express();
app.use(bodyParser.json({ verify: rawBodySaver }));
app.use(bodyParser.urlencoded({ extended: true, verify: rawBodySaver }));

function rawBodySaver(req, res, buf) {
  if (buf && buf.length) req.rawBody = buf.toString('utf8');
}

const PORT = process.env.PORT || 3000;

// Env
const {
  META_VERIFY_TOKEN,
  META_ACCESS_TOKEN,
  WABA_PHONE_NUMBER_ID,
  MISSIVE_API_TOKEN,
  MISSIVE_CUSTOM_CHANNEL_ID,
  MISSIVE_OUTBOUND_SHARED_SECRET, // same value as set in Missive Custom Channel "Signature secret"
  DEFAULT_ALIAS_ID, // optional id you configure in Missive aliases
  TEAM_INBOX_ID // optional Missive team inbox id to route new chats
} = process.env;

// Axios clients
const missive = axios.create({
  baseURL: 'https://public.missiveapp.com/v1',
  headers: {
    'Authorization': `Bearer ${MISSIVE_API_TOKEN}`,
    'Content-Type': 'application/json'
  },
  timeout: 10000
});

const meta = axios.create({
  baseURL: `https://graph.facebook.com/v21.0`,
  headers: {
    'Authorization': `Bearer ${META_ACCESS_TOKEN}`,
    'Content-Type': 'application/json'
  },
  timeout: 10000
});

// Utility: normalise phone to E.164 if already includes leading + or country code-like input
function normalisePhone(raw) {
  if (!raw) return null;
  let s = String(raw).trim();
  if (s.startswith === undefined) s.startswith = s.startsWith; // guard for typo
  if (s.startsWith('+')) return s;
  // Strip non digits then assume GB if starts with 0 and you want +44
  const digits = s.replace(/[^\d]/g, '');
  if (digits.startsWith('0')) return '+44' + digits.slice(1);
  if (digits.startswith === undefined) return '+' + digits; // fallback
  return '+' + digits;
}

// Verify webhook from Meta (GET)
app.get('/meta/webhook', (req, res) => {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];
  if (mode === 'subscribe' && token === META_VERIFY_TOKEN) {
    return res.status(200).send(challenge);
  }
  return res.sendStatus(403);
});

// Receive webhook from Meta (POST)
app.post('/meta/webhook', async (req, res) => {
  try {
    const entry = req.body?.entry?.[0];
    const change = entry?.changes?.[0];
    const value = change?.value;
    const messages = value?.messages;
    if (!messages || !messages[0]) {
      return res.sendStatus(200);
    }
    const msg = messages[0];
    const from = normalisePhone(msg.from);
    const name = value?.contacts?.[0]?.profile?.name || from;
    const text = msg.text?.body || msg.button?.text || msg.interactive?.list_reply?.title || '[Unsupported type]';
    // Create an incoming message in Missive custom channel
    const payload = {
      messages: {
        account: MISSIVE_CUSTOM_CHANNEL_ID,
        from_field: {
          id: from,
          username: from,
          name: name
        },
        to_fields: [
          {
            id: WABA_PHONE_NUMBER_ID,
            username: 'WhatsApp',
            name: 'WhatsApp'
          }
        ],
        body: escapeHtml(text),
        // Ensure new chats land in a shared team inbox if provided
        add_to_team_inbox: TEAM_INBOX_ID ? true : undefined,
        team: TEAM_INBOX_ID || undefined
      }
    };
    await missive.post('/messages', payload);
    return res.sendStatus(200);
  } catch (err) {
    console.error('Meta webhook error', err?.response?.data || err.message);
    return res.sendStatus(200);
  }
});

// Receive outbound webhook from Missive custom channel
app.post('/missive/outbound', async (req, res) => {
  try {
    // Optional: verify signature if you set MISSIVE_OUTBOUND_SHARED_SECRET
    if (MISSIVE_OUTBOUND_SHARED_SECRET) {
      const their = req.headers['x-hook-signature'];
      const ours = computeMissiveSignature(req.rawBody, MISSIVE_OUTBOUND_SHARED_SECRET);
      if (!safeEqual(their, ours)) {
        console.warn('Signature mismatch');
        return res.sendStatus(401);
      }
    }
    const message = req.body?.message;
    if (!message) return res.sendStatus(200);
    // In Missive custom channel, to_fields[0].id holds the recipient id we passed on inbound. We expect from_field to include alias when user replies.
    const toField = message?.to_fields?.[0];
    const fromField = message?.from_field;
    const to = normalisePhone(toField?.id);
    const body = stripHtml(message?.body || '');
    // Send to WhatsApp Cloud API
    await meta.post(`/${WABA_PHONE_NUMBER_ID}/messages`, {
      messaging_product: 'whatsapp',
      to: to,
      type: 'text',
      text: { body }
    });
    return res.sendStatus(200);
  } catch (err) {
    console.error('Missive outbound error', err?.response?.data || err.message);
    return res.sendStatus(200);
  }
});

// Helpers

const crypto = require('crypto');

function computeMissiveSignature(body, secret) {
  const hmac = crypto.createHmac('sha256', secret);
  hmac.update(body, 'utf8');
  return 'sha256=' + hmac.digest('hex');
}

function safeEqual(a, b) {
  if (!a || !b) return false;
  const bufA = Buffer.from(String(a));
  const bufB = Buffer.from(String(b));
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, function (m) {
    return ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#039;'
    })[m];
  });
}
function stripHtml(str) {
  return String(str).replace(/<[^>]*>/g, '');
}

app.get('/', (req, res) => res.send('Missive ↔ WhatsApp bridge is running'));
app.listen(PORT, () => {
  console.log(`Bridge listening on :${PORT}`);
});
