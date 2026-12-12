/* Checkout demo cleanup. AIRTABLE_TOKEN stays on the server.
   orderid and payment are cleared on AIRTABLE_ID_TABLE. Total demo cleanup also sets
   optin to unknown on that row. abcuserid is updated on AIRTABLE_TABLE.
   The order table defaults to the Cinemark orders table and can be overridden
   with AIRTABLE_ORDER_TABLE. */

const PHONE = /^\+[1-9]\d{7,14}$/;
const RECORD_ID = /^rec[A-Za-z0-9]{14}$/;
const TABLE_ID = /^tbl[A-Za-z0-9]{14}$/;
const ORDER_TABLE = "tblFtJRoHVChsY3FO";
const ACTIONS = new Set(["order-cleanup", "clear-apple-id", "force-rcs", "set-optin-unknown"]);

function cleanSecret(value) {
  let text = String(value || "").replace(/^\uFEFF/, "").trim();
  if (
    (text.startsWith('"') && text.endsWith('"'))
    || (text.startsWith("'") && text.endsWith("'"))
  ) {
    text = text.slice(1, -1).trim();
  }
  if (text.toLowerCase().startsWith("bearer ")) text = text.slice(7).trim();
  return text;
}

function json(statusCode, payload) {
  return {
    statusCode,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  };
}

function requestBody(event) {
  if (event.body == null) return {};
  const text = event.isBase64Encoded
    ? Buffer.from(event.body, "base64").toString("utf8")
    : event.body;
  try {
    const data = JSON.parse(text || "{}");
    return data && typeof data === "object" && !Array.isArray(data) ? data : {};
  } catch {
    return {};
  }
}

function publicError(message) {
  return String(message || "")
    .replace(/bearer\s+\S+/ig, "[redacted]")
    .replace(/pat[A-Za-z0-9]{10,}\.[A-Za-z0-9._-]{10,}/g, "[redacted]")
    .replace(/[\u0000-\u001F]/g, " ")
    .trim()
    .slice(0, 240);
}

async function airtableError(response) {
  const text = await response.text();
  let message = "";
  try {
    const data = JSON.parse(text);
    message = data?.error?.message || data?.error?.type || "";
  } catch {
    message = "";
  }
  return publicError(message) || `Airtable request failed (${response.status}).`;
}

function airtableHeaders(token, jsonBody) {
  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: "application/json"
  };
  if (jsonBody) headers["Content-Type"] = "application/json";
  return headers;
}

function tableUrl(base, table) {
  return `https://api.airtable.com/v0/${encodeURIComponent(base)}/${encodeURIComponent(table)}`;
}

function orderTableId() {
  const override = cleanSecret(process.env.AIRTABLE_ORDER_TABLE);
  if (!override) return ORDER_TABLE;
  return TABLE_ID.test(override) ? override : "";
}

async function findRecord(token, base, table, phone) {
  if (!table) return { ok: false, status: 500, error: "Identity table is not configured." };
  const formula = `{phone}='${phone.replace(/'/g, "''")}'`;
  const url = tableUrl(base, table);
  const lookup = await fetch(`${url}?filterByFormula=${encodeURIComponent(formula)}&maxRecords=1`, {
    method: "GET",
    headers: airtableHeaders(token)
  });
  if (!lookup.ok) return { ok: false, status: 502, error: await airtableError(lookup) };
  const data = await lookup.json();
  const record = Array.isArray(data.records) && data.records.length ? data.records[0] : null;
  const recordId = record && RECORD_ID.test(record.id) ? record.id : "";
  if (!recordId) return { ok: false, status: 404, error: "No identity row for this phone." };
  return { ok: true, url, recordId };
}

async function patchFields(token, url, recordId, fields) {
  const update = await fetch(url, {
    method: "PATCH",
    headers: airtableHeaders(token, true),
    body: JSON.stringify({ records: [{ id: recordId, fields }] })
  });
  if (!update.ok) return { ok: false, status: 502, error: await airtableError(update) };
  return { ok: true };
}

async function deleteAllOrders(token, base, table) {
  if (!table) return { ok: false, status: 500, error: "Order table is not configured." };
  const url = tableUrl(base, table);
  for (let page = 0; page < 50; page += 1) {
    const list = await fetch(`${url}?pageSize=100`, {
      method: "GET",
      headers: airtableHeaders(token)
    });
    if (!list.ok) return { ok: false, status: 502, error: await airtableError(list) };
    const data = await list.json();
    const ids = (Array.isArray(data.records) ? data.records : [])
      .map((record) => record && record.id)
      .filter((id) => RECORD_ID.test(id));
    if (!ids.length) return { ok: true };
    for (let index = 0; index < ids.length; index += 10) {
      const search = new URLSearchParams();
      ids.slice(index, index + 10).forEach((id) => search.append("records[]", id));
      const deleted = await fetch(`${url}?${search.toString()}`, {
        method: "DELETE",
        headers: airtableHeaders(token)
      });
      if (!deleted.ok) return { ok: false, status: 502, error: await airtableError(deleted) };
    }
  }
  return { ok: false, status: 502, error: "Order table is too large to clear in one request." };
}

exports.handler = async (event) => {
  try {
    if (event.httpMethod === "OPTIONS") return { statusCode: 204 };
    if (event.httpMethod !== "POST") return json(405, { error: "Method not allowed" });

    const body = requestBody(event);
    const action = String(body.action || "");
    const phone = String(body.phone || "").trim();
    if (!ACTIONS.has(action)) return json(400, { error: "Unknown demo action." });
    if (!PHONE.test(phone)) return json(400, { error: "Select a phone number." });

    const token = cleanSecret(process.env.AIRTABLE_TOKEN);
    const base = cleanSecret(process.env.AIRTABLE_BASE);
    if (!token || !base) return json(500, { error: "Identity table is not configured." });

    if (action === "order-cleanup") {
      const cleared = await deleteAllOrders(token, base, orderTableId());
      if (!cleared.ok) return json(cleared.status, { error: cleared.error });
      const identity = await findRecord(token, base, cleanSecret(process.env.AIRTABLE_ID_TABLE), phone);
      if (!identity.ok) return json(identity.status, { error: identity.error });
      const updated = await patchFields(token, identity.url, identity.recordId, { orderid: null, payment: null });
      if (!updated.ok) return json(updated.status, { error: updated.error });
      return json(200, { ok: true });
    }

    if (action === "set-optin-unknown") {
      const identity = await findRecord(token, base, cleanSecret(process.env.AIRTABLE_ID_TABLE), phone);
      if (!identity.ok) return json(identity.status, { error: identity.error });
      const updated = await patchFields(token, identity.url, identity.recordId, { optin: "unknown" });
      if (!updated.ok) return json(updated.status, { error: updated.error });
      return json(200, { ok: true });
    }

    const identity = await findRecord(token, base, cleanSecret(process.env.AIRTABLE_TABLE), phone);
    if (!identity.ok) return json(identity.status, { error: identity.error });
    const fields = action === "force-rcs" ? { abcuserid: "rcs" } : { abcuserid: null };
    const updated = await patchFields(token, identity.url, identity.recordId, fields);
    if (!updated.ok) return json(updated.status, { error: updated.error });
    return json(200, { ok: true });
  } catch {
    return json(500, { error: "Demo cleanup failed." });
  }
};
