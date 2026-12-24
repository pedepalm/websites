/* Public past-due dates and payments for the RAC payment page.
   A payment returns the updated past-due balances and any past-due dates cleared
   because that agreement is fully paid. The Airtable token stays on the server. */
const { demoConfig } = require("../lib/airtable-demos");

const AGREEMENT = /^[A-Za-z0-9-]{1,40}$/;
const RECORD = /^rec[A-Za-z0-9]{14}$/;
const OFFSET = /^[A-Za-z0-9+/_.-]{1,200}$/;
const READ_TIMEOUT_MS = 3500;
const WRITE_TIMEOUT_MS = 8000;
const MAX_PAYMENT = 100000;
const EVENT_URL = "https://api.us.webexconnect.io/resources/v1/events/externalevent/";
const EVENT_ID = "25546";
const TRANS_ID = /^[\w.~:/+-]{1,100}$/;
const LOG_URL = "https://pedepalm.netlify.app/webhook/racpaylog";
const LOG_TIMEOUT_MS = 1500;

const ALIASES = {
  agreement1: ["agreementnumber1", "agreement1"],
  agreement2: ["agreementnumber2", "agreement2"],
  date1: ["agree1pastbaldate", "agree1pastduedate"],
  date2: ["agree2pastbaldate", "agree2pastduedate"],
  balance1: ["agree1pastbalance", "agreement1pastbalance"],
  balance2: ["agree2pastbalance", "agreement2pastbalance"]
};

function json(statusCode, payload) {
  return {
    statusCode,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
    body: JSON.stringify(payload)
  };
}

function norm(value) {
  return String(value || "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

function pickKey(keys, aliases) {
  const wanted = new Set(aliases.map(norm));
  return keys.find((key) => wanted.has(norm(key))) || "";
}

function plain(value) {
  if (value == null || value === "") return "";
  if (Array.isArray(value)) return plain(value[0]);
  if (typeof value === "object") return plain(value.name || value.text || "");
  return String(value).replace(/[\u0000-\u001F]/g, "").trim().slice(0, 40);
}

function same(left, right) {
  return norm(left) !== "" && norm(left) === norm(right);
}

function moneyNumber(value) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  const match = String(value || "").replace(/,/g, "").match(/-?\d+(\.\d+)?/);
  return match ? Number(match[0]) : 0;
}

function cents(value) {
  return Math.round(Number(value) * 100) / 100;
}

function storedMoney(current, next) {
  const amount = cents(Math.max(0, next));
  return typeof current === "number" ? amount : amount.toFixed(2);
}

function applyPayment(balances, amount) {
  let left = cents(amount);
  return balances.map((balance) => {
    const due = cents(Math.max(0, balance));
    const pay = Math.min(due, left);
    left = cents(left - pay);
    return cents(due - pay);
  });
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
  console.error("collections-pay connect event url rejected");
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
    if (url.protocol === "https:" && url.hostname === "pedepalm.netlify.app" && (url.pathname === "/rac/collectionspay.html" || url.pathname === "/rac/racpay.html")) {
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
    if (!key) console.error("collections-pay connect missing service key");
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
    if (!response.ok) console.error("collections-pay connect", response.status);
    return { ok: response.ok, url, sent, status: response.status, body, skipped: "" };
  } catch (error) {
    console.error("collections-pay connect", (error && error.message) || "");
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
    console.error("collections-pay airtable", method, (error && error.message) || "");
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
  if (!response.ok) console.error("collections-pay airtable", method, response.status);
  return { ok: response.ok, status: response.status, data };
}

async function listCustomers(token, base, table) {
  const records = [];
  let offset = "";
  const root = `https://api.airtable.com/v0/${encodeURIComponent(base)}/${encodeURIComponent(table)}`;
  for (let page = 0; page < 20; page += 1) {
    const params = new URLSearchParams();
    params.set("pageSize", "100");
    if (offset) params.set("offset", offset);
    const result = await airtable(token, `${root}?${params.toString()}`);
    if (!result.ok || !result.data) return { ok: false, records: [] };
    (Array.isArray(result.data.records) ? result.data.records : []).forEach((record) => {
      if (record && RECORD.test(record.id) && record.fields && typeof record.fields === "object") {
        records.push({ id: record.id, fields: record.fields });
      }
    });
    const next = typeof result.data.offset === "string" ? result.data.offset : "";
    if (!next || !OFFSET.test(next)) break;
    offset = next;
  }
  return { ok: true, records };
}

function mapFields(records) {
  const keys = new Set();
  records.forEach((record) => Object.keys(record.fields).forEach((key) => keys.add(key)));
  const mapped = {};
  Object.entries(ALIASES).forEach(([name, choices]) => {
    mapped[name] = pickKey([...keys], choices);
  });
  return mapped;
}

function owns(record, mapped, number) {
  return same(record.fields[mapped.agreement1], number) || same(record.fields[mapped.agreement2], number);
}

function balanceKey(record, mapped, number) {
  return same(record.fields[mapped.agreement1], number) ? mapped.balance1 : mapped.balance2;
}

function dateKey(record, mapped, number) {
  return same(record.fields[mapped.agreement1], number) ? mapped.date1 : mapped.date2;
}

function paymentFields(slots, amount) {
  const allocated = applyPayment(slots.map((slot) => moneyNumber(slot.current)), amount);
  const fields = {};
  const balances = {};
  const dates = {};
  slots.forEach((slot, index) => {
    const nextBalance = cents(allocated[index]);
    fields[slot.key] = storedMoney(slot.current, nextBalance);
    balances[slot.number] = nextBalance.toFixed(2);
    if (nextBalance === 0 && slot.dateField && slot.dateField !== slot.key) {
      fields[slot.dateField] = null;
      dates[slot.number] = "";
    }
  });
  return { fields, balances, dates };
}

exports.handler = async (event) => {
  try {
    if (event.httpMethod === "OPTIONS") return { statusCode: 204, headers: { "Cache-Control": "no-store" } };
    if (event.httpMethod !== "GET" && event.httpMethod !== "POST") return json(405, { error: "Method not allowed" });
    const config = demoConfig("rac");
    if (!config || !config.configured) return json(503, { error: "Payments are not available." });

    const customers = await listCustomers(config.token, config.base, config.tables.customers);
    if (!customers.ok) return json(502, { error: "Could not load the payment." });
    const mapped = mapFields(customers.records);

    if (event.httpMethod === "GET") {
      const query = event.queryStringParameters || {};
      const wanted = [...new Set(String(query.agreements || "").split(",").map((item) => item.trim()).filter((item) => AGREEMENT.test(item)))].slice(0, 2);
      if (!wanted.length) return json(400, { error: "Enter an agreement number." });
      const dates = {};
      wanted.forEach((number) => {
        const row = customers.records.find((record) => owns(record, mapped, number));
        if (!row) {
          dates[number] = "";
          return;
        }
        const dateKey = same(row.fields[mapped.agreement1], number) ? mapped.date1 : mapped.date2;
        dates[number] = plain(row.fields[dateKey]);
      });
      return json(200, { dates });
    }

    const body = readBody(event);
    const agreements = body && Array.isArray(body.agreements)
      ? body.agreements.map((item) => String(item || "").trim()).filter((item) => AGREEMENT.test(item)).slice(0, 2)
      : [];
    const amount = body ? cents(moneyNumber(body.amount)) : 0;
    if (!agreements.length || new Set(agreements).size !== agreements.length || !(amount > 0) || amount > MAX_PAYMENT) {
      return json(400, { error: "Enter the agreement and the amount." });
    }

    const row = customers.records.find((record) => agreements.every((number) => owns(record, mapped, number)));
    if (!row) return json(404, { error: "That agreement was not found." });

    const slots = agreements.map((number) => {
      const key = balanceKey(row, mapped, number);
      return { number, key, current: row.fields[key], dateField: dateKey(row, mapped, number) };
    });
    if (slots.some((slot) => !slot.key) || new Set(slots.map((slot) => slot.key)).size !== slots.length) {
      return json(502, { error: "Could not load the payment." });
    }

    const payment = paymentFields(slots, amount);
    const url = `https://api.airtable.com/v0/${encodeURIComponent(config.base)}/${encodeURIComponent(config.tables.customers)}/${row.id}`;
    const pageUrl = cleanPageUrl(body.pageUrl);
    const saved = await airtable(config.token, url, { method: "PATCH", body: { fields: payment.fields } });
    const transId = cleanTransId(body.transId);
    const connect = saved.ok && transId
      ? await notifyConnect(transId)
      : { ok: false, url: eventUrl() || EVENT_URL, sent: null, status: 0, body: "", skipped: saved.ok ? "no transId" : "payment was not saved" };
    await report({
      pageUrl,
      airtable: { url, sent: payment.fields, ok: saved.ok, status: saved.status || 0 },
      connect,
      notified: Boolean(connect.ok)
    });
    if (!saved.ok) return json(502, { error: "Could not save the payment." });
    return json(200, { balances: payment.balances, dates: payment.dates, notified: Boolean(connect.ok) });
  } catch (error) {
    console.error("collections-pay", (error && error.message) || "failed");
    return json(502, { error: "Could not load the payment." });
  }
};
