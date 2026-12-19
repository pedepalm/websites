/* Agree on the signature page resumes the waiting flow.
   The event carries only the transaction id. The flow already has the agreement.
   The service key stays on the server. */
const EVENT_URL = "https://api.us.webexconnect.io/resources/v1/events/externalevent/";
const EVENT_ID = "25546";
const LOG_URL = "https://pedepalm.netlify.app/webhook/racpaylog";
const TRANS_ID = /^[\w.~:/+-]{1,100}$/;
const WRITE_TIMEOUT_MS = 8000;
const LOG_TIMEOUT_MS = 1500;

function json(statusCode, payload) {
  return {
    statusCode,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
    body: JSON.stringify(payload)
  };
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
  console.error("rac-sign connect event url rejected");
  return "";
}

function cleanTransId(value) {
  const text = String(value || "").replace(/[\u0000-\u001F]/g, "").trim();
  return TRANS_ID.test(text) ? text : "";
}

function cleanPageUrl(value) {
  const text = String(value || "").replace(/[\u0000-\u001F]/g, "").trim().slice(0, 800);
  try {
    const url = new URL(text);
    if (url.protocol !== "https:" || url.hostname !== "pedepalm.netlify.app") return "";
    if (url.pathname !== "/rac/penalties-sig.html") return "";
    url.hash = "";
    return url.toString();
  } catch {
    return "";
  }
}

function clip(value) {
  return String(value || "").replace(/[\u0000-\u001F]/g, "").slice(0, 500);
}

function readBody(event) {
  if (event.body == null) return null;
  const text = event.isBase64Encoded
    ? Buffer.from(event.body, "base64").toString("utf8")
    : String(event.body);
  if (text.length > 2000) return null;
  try {
    const data = JSON.parse(text || "{}");
    return data && typeof data === "object" && !Array.isArray(data) ? data : null;
  } catch {
    return null;
  }
}

async function notifyConnect(transId) {
  const key = serviceKey();
  const url = eventUrl();
  const sent = { events: [{ evtid: EVENT_ID, correlationid: transId, parameters: { transId } }] };
  if (!key || !url) {
    if (!key) console.error("rac-sign connect missing service key");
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
    if (!response.ok) console.error("rac-sign connect", response.status);
    return { ok: response.ok, url, sent, status: response.status, body, skipped: "" };
  } catch (error) {
    console.error("rac-sign connect", (error && error.message) || "");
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

exports.handler = async (event) => {
  if (event.httpMethod !== "POST") return json(405, { error: "Use POST." });
  const body = readBody(event);
  const transId = cleanTransId(body && body.transId);
  const pageUrl = cleanPageUrl(body && body.pageUrl);
  if (!transId) {
    await report({
      source: "penalties-sig",
      pageUrl,
      transId: "",
      connect: { ok: false, url: eventUrl() || EVENT_URL, sent: null, status: 0, body: "", skipped: "missing transId" },
      notified: false
    });
    return json(400, { error: "The link is missing the transaction." });
  }
  try {
    const connect = await notifyConnect(transId);
    await report({
      source: "penalties-sig",
      pageUrl,
      transId,
      connect,
      notified: Boolean(connect.ok)
    });
    if (!connect.ok) return json(502, { error: "The agreement did not go through." });
    return json(200, { notified: true });
  } catch (error) {
    console.error("rac-sign", (error && error.message) || "failed");
    return json(502, { error: "The agreement did not go through." });
  }
};
