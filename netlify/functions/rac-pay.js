/* On-time next payment for one agreement. Moves each product's next payment
   date forward one month and subtracts that product's nextPaymentAmt from its
   balance. The Airtable token stays on the server. */
const { demoConfig } = require("../lib/airtable-demos");

const AGREEMENT = /^[A-Za-z0-9-]{1,40}$/;
const RECORD = /^rec[A-Za-z0-9]{14}$/;
const OFFSET = /^[A-Za-z0-9+/_.-]{1,200}$/;
const DATE_TEXT = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/;
const READ_TIMEOUT_MS = 3500;
const WRITE_TIMEOUT_MS = 8000;
const MAX_PAYMENT = 100000;
const MAX_LINES = 20;
const EVENT_URL = "https://api.us.webexconnect.io/resources/v1/events/externalevent/";
const EVENT_ID = "25546";
const TRANS_ID = /^[\w.~:/+-]{1,100}$/;
const LOG_URL = "https://pedepalm.netlify.app/webhook/racpaylog";
const LOG_TIMEOUT_MS = 1500;

function json(statusCode, payload) {
  return {
    statusCode,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
    body: JSON.stringify(payload)
  };
}

function moneyNumber(value) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  const match = String(value || "").replace(/,/g, "").match(/-?\d+(\.\d+)?/);
  return match ? Number(match[0]) : 0;
}

function cents(value) {
  return Math.round(Number(value) * 100) / 100;
}

function pad(value) {
  return String(value).padStart(2, "0");
}

function lastDay(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function parseDate(value) {
  const match = String(value || "").trim().match(DATE_TEXT);
  if (!match) return null;
  const month = Number(match[1]);
  const day = Number(match[2]);
  const year = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || year < 1900 || year > 9999) return null;
  if (day > lastDay(year, month)) return null;
  return { month, day, year };
}

function addOneMonth(value) {
  const parsed = parseDate(value);
  if (!parsed) return "";
  let month = parsed.month + 1;
  let year = parsed.year;
  if (month > 12) {
    month = 1;
    year += 1;
  }
  const day = Math.min(parsed.day, lastDay(year, month));
  return pad(month) + "/" + pad(day) + "/" + year;
}

function reducedBalance(balance, payment) {
  return cents(Math.max(0, cents(moneyNumber(balance)) - cents(moneyNumber(payment))));
}

function storedMoney(current, next) {
  const amount = cents(Math.max(0, next));
  return typeof current === "number" ? amount : amount.toFixed(2);
}

function serviceKey() {
  return String(process.env.WXCONNECT_MAIN_SVC_KEY || "").replace(/^\uFEFF/, "").trim();
}

function eventUrl() {
  const raw = String(process.env.WEBEX_CONNECT_CUSTOM_EVENT_URL || "").trim();
  if (!raw) return EVENT_URL;
  try {
    const url = new URL(raw);
    const host = url.hostname.toLowerCase();
    const allowed = host === "webexconnect.io" || host.endsWith(".webexconnect.io");
    if (url.protocol === "https:" && allowed) return url.toString();
  } catch {}
  console.error("rac-pay connect event url rejected");
  return "";
}

function cleanTransId(value) {
  const text = String(value || "").replace(/[\u0000-\u001F]/g, "").trim();
  return TRANS_ID.test(text) ? text : "";
}

function cleanPageUrl(value) {
  const text = String(value || "").replace(/[\u0000-\u001F]/g, "").trim().slice(0, 500);
  try {
    const url = new URL(text);
    if (url.protocol === "https:" && url.hostname === "pedepalm.netlify.app" && url.pathname === "/rac/racpay.html") {
      return url.toString();
    }
  } catch {}
  return "";
}

function clip(value) {
  return String(value || "").replace(/[\u0000-\u001F]/g, "").slice(0, 500);
}

async function notifyConnect(transId) {
  const key = serviceKey();
  const url = eventUrl();
  const sent = { events: [{ evtid: EVENT_ID, correlationid: transId, parameters: { transId } }] };
  if (!key || !url) {
    if (!key) console.error("rac-pay connect missing service key");
    return { ok: false, url: url || EVENT_URL, sent, status: 0, body: "", skipped: key ? "event url rejected" : "missing service key" };
  }
  try {
    const response = await fetch(url, {
      method: "POST",
      redirect: "error",
      headers: { Accept: "application/json", "Content-Type": "application/json", key },
      body: JSON.stringify(sent),
      signal: AbortSignal.timeout(WRITE_TIMEOUT_MS)
    });
    const body = clip(await response.text().catch(() => ""));
    if (!response.ok) console.error("rac-pay connect", response.status);
    return { ok: response.ok, url, sent, status: response.status, body, skipped: "" };
  } catch (error) {
    console.error("rac-pay connect", (error && error.message) || "");
    return { ok: false, url, sent, status: 0, body: clip(error && error.message), skipped: "" };
  }
}

async function report(payload) {
  try {
    await fetch(LOG_URL, {
      method: "POST",
      redirect: "error",
      headers: { Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(LOG_TIMEOUT_MS)
    });
  } catch {}
}

function readBody(event) {
  if (event.body == null) return null;
  const text = event.isBase64Encoded
    ? Buffer.from(event.body, "base64").toString("utf8")
    : String(event.body);
  if (text.length > 4000) return null;
  try {
    const data = JSON.parse(text || "{}");
    return data && typeof data === "object" && !Array.isArray(data) ? data : null;
  } catch {
    return null;
  }
}

async function airtable(token, url, options = {}, attempt = 0) {
  const method = options.method || "GET";
  let response;
  try {
    response = await fetch(url, {
      method,
      redirect: "error",
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
        ...(options.body ? { "Content-Type": "application/json" } : {})
      },
      body: options.body ? JSON.stringify(options.body) : undefined,
      signal: AbortSignal.timeout(method === "GET" ? READ_TIMEOUT_MS : WRITE_TIMEOUT_MS)
    });
  } catch (error) {
    if (method === "GET" && attempt < 1) return airtable(token, url, options, attempt + 1);
    console.error("rac-pay airtable", method, (error && error.message) || "");
    return { ok: false, status: 0, data: null };
  }
  if (method === "GET" && response.status >= 500 && attempt < 1) return airtable(token, url, options, attempt + 1);
  const text = await response.text().catch(() => "");
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!response.ok) console.error("rac-pay airtable", method, response.status);
  return { ok: response.ok, status: response.status, data };
}

async function listLines(token, base, table, number) {
  const records = [];
  let offset = "";
  const root = `https://api.airtable.com/v0/${encodeURIComponent(base)}/${encodeURIComponent(table)}`;
  for (let page = 0; page < 3; page += 1) {
    const params = new URLSearchParams();
    params.set("pageSize", "100");
    params.set("filterByFormula", `{agreementNumber}="${number}"`);
    if (offset) params.set("offset", offset);
    const result = await airtable(token, `${root}?${params.toString()}`);
    if (!result.ok || !result.data) return { ok: false, records: [] };
    (Array.isArray(result.data.records) ? result.data.records : []).forEach((record) => {
      const fields = record && record.fields;
      if (!record || !RECORD.test(record.id) || !fields || typeof fields !== "object") return;
      if (String(fields.agreementNumber || "").trim() !== number) return;
      records.push({ id: record.id, fields });
    });
    const next = typeof result.data.offset === "string" ? result.data.offset : "";
    if (!next || !OFFSET.test(next) || records.length >= MAX_LINES) break;
    offset = next;
  }
  return { ok: true, records: records.slice(0, MAX_LINES) };
}

function lineUpdates(records) {
  let shown = "";
  const recordsOut = records.map((record) => {
    const fields = {};
    const currentDate = record.fields.nextPaymentDate;
    const nextDate = addOneMonth(currentDate);
    if (nextDate) {
      fields.nextPaymentDate = nextDate;
      if (!shown) shown = nextDate;
    }
    fields.balance = storedMoney(record.fields.balance, reducedBalance(record.fields.balance, record.fields.nextPaymentAmt));
    return { id: record.id, fields };
  });
  return { records: recordsOut, date: shown };
}

async function saveLines(token, base, table, records) {
  const url = `https://api.airtable.com/v0/${encodeURIComponent(base)}/${encodeURIComponent(table)}`;
  for (let index = 0; index < records.length; index += 10) {
    const chunk = records.slice(index, index + 10);
    const saved = await airtable(token, url, { method: "PATCH", body: { records: chunk } });
    if (!saved.ok) return saved;
  }
  return { ok: true, status: 200 };
}

exports.addOneMonth = addOneMonth;
exports.reducedBalance = reducedBalance;

exports.handler = async (event) => {
  try {
    if (event.httpMethod === "OPTIONS") return { statusCode: 204, headers: { "Cache-Control": "no-store" } };
    if (event.httpMethod !== "GET" && event.httpMethod !== "POST") return json(405, { error: "Method not allowed" });
    const config = demoConfig("rac");
    if (!config || !config.configured) return json(503, { error: "Payments are not available." });

    if (event.httpMethod === "GET") {
      const query = event.queryStringParameters || {};
      const number = String(query.agreement || "").trim();
      if (!AGREEMENT.test(number)) return json(400, { error: "Enter an agreement number." });
      const lines = await listLines(config.token, config.base, config.tables.agreements, number);
      if (!lines.ok) return json(502, { error: "Could not load the payment." });
      const first = lines.records.find((record) => parseDate(record.fields.nextPaymentDate));
      const date = first ? String(first.fields.nextPaymentDate).trim() : "";
      return json(200, { date });
    }

    const body = readBody(event);
    const number = body ? String(body.agreement || "").trim() : "";
    const amount = body ? cents(moneyNumber(body.amount)) : 0;
    if (!AGREEMENT.test(number) || !(amount > 0) || amount > MAX_PAYMENT) {
      return json(400, { error: "Enter the agreement and the amount." });
    }

    const lines = await listLines(config.token, config.base, config.tables.agreements, number);
    if (!lines.ok) return json(502, { error: "Could not load the payment." });
    if (!lines.records.length) return json(404, { error: "That agreement was not found." });

    const update = lineUpdates(lines.records);
    const saved = await saveLines(config.token, config.base, config.tables.agreements, update.records);
    const transId = cleanTransId(body.transId);
    const connect = saved.ok && transId
      ? await notifyConnect(transId)
      : { ok: false, url: eventUrl() || EVENT_URL, sent: null, status: 0, body: "", skipped: saved.ok ? "no transId" : "payment was not saved" };
    await report({
      pageUrl: cleanPageUrl(body.pageUrl),
      agreement: number,
      lines: update.records.length,
      airtable: { ok: saved.ok, status: saved.status || 0 },
      connect,
      notified: Boolean(connect.ok)
    });
    if (!saved.ok) return json(502, { error: "Could not save the payment." });
    return json(200, { date: update.date, notified: Boolean(connect.ok) });
  } catch (error) {
    console.error("rac-pay", (error && error.message) || "failed");
    return json(502, { error: "Could not load the payment." });
  }
};
