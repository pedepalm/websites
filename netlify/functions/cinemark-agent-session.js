/* Looks up AI agent sessions for a Connect webhook transid.
   Uses the signed-in Webex OAuth token. The browser sends only the transid. */

const { resolveAccessToken } = require("../lib/wxcc-session");

const ORG_ID = "d06af121-6f1c-4724-822e-f602a2748cb9";
const SEARCH = `https://api.wxcc-us1.cisco.com/search?orgId=${ORG_ID}`;
const TRANSID = /^[A-Za-z0-9_-]{8,80}$/;
const SESSION_ID = /^[A-Za-z0-9_.:-]{8,200}$/;
const DAY_MS = 24 * 60 * 60 * 1000;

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

function errorText(value, depth) {
  if (value == null || depth > 5) return "";
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) {
    return value.map((item) => errorText(item, depth + 1)).filter(Boolean).join("; ");
  }
  if (typeof value === "object") {
    return errorText(value.description, depth + 1)
      || errorText(value.message, depth + 1)
      || errorText(value.error, depth + 1);
  }
  return "";
}

function publicError(message) {
  return errorText(message, 0)
    .replace(/bearer\s+\S+/ig, "[redacted]")
    .replace(/[\u0000-\u001F]/g, " ")
    .trim()
    .slice(0, 240);
}

const FIELD_NAME = /^[A-Za-z][A-Za-z0-9]{0,40}$/;
const LIST_FIELDS = ["sessions", "aiAgentSessions", "contactSessions", "items", "records", "data"];

function fieldName(value) {
  return FIELD_NAME.test(value) ? value : "";
}

function searchQuery(transid, from, to, listField) {
  return `{
    contactAIAgentSession(
      from: ${from}
      to: ${to}
      filter: { interactionId: { equals: "${transid}" } }
      pagination: { cursor: "0" }
    ) {
      ${listField} {
        sessionId
        agentType
      }
    }
  }`;
}

function typeKinds(type) {
  const kinds = [];
  let current = type;
  while (current && current.kind && kinds.length < 6) {
    kinds.push(current.kind);
    current = current.ofType;
  }
  return kinds;
}

function listFieldFromType(payload) {
  const fields = payload && payload.data && payload.data.__type && payload.data.__type.fields;
  if (!Array.isArray(fields)) return "";
  const lists = fields.filter((field) => typeKinds(field && field.type).includes("LIST"));
  const named = lists.find((field) => /session/i.test(field.name)) || lists[0];
  return fieldName(named && named.name);
}

function sessionRows(payload) {
  const block = payload && payload.data && payload.data.contactAIAgentSession;
  if (!block || typeof block !== "object") return null;
  const rows = Object.values(block).find((value) => Array.isArray(value));
  return rows || null;
}

function failureMessage(payload) {
  return publicError(payload && payload.error)
    || publicError(payload && payload.message)
    || publicError(payload && payload.errors);
}

function undefinedField(message) {
  return /FieldUndefined|is undefined|Cannot query field/i.test(message);
}

function cleanSession(row) {
  const sessionId = String(row && row.sessionId || "").trim();
  if (!SESSION_ID.test(sessionId)) return null;
  const agentType = String(row && row.agentType || "").replace(/[\u0000-\u001F]/g, "").trim().slice(0, 40);
  return agentType ? { sessionId, agentType } : { sessionId };
}

exports.handler = async (event) => {
  try {
    if (event.httpMethod === "OPTIONS") return { statusCode: 204 };
    if (event.httpMethod !== "POST") return json(405, { error: "Method not allowed" });

    const transid = String(requestBody(event).transid || "").trim();
    if (!TRANSID.test(transid)) return json(400, { error: "Missing transaction id." });

    const token = await resolveAccessToken(event);
    if (!token) return json(401, { error: "Connect Webex Contact Center first." });

    const to = Date.now();
    const from = to - DAY_MS;
    const headers = {
      Authorization: `Bearer ${token}`,
      Accept: "application/json",
      "Content-Type": "application/json"
    };
    const postQuery = async (query) => {
      const response = await fetch(SEARCH, {
        method: "POST",
        headers,
        body: JSON.stringify({ query })
      });
      const text = await response.text();
      let payload = {};
      try { payload = JSON.parse(text || "{}"); } catch { payload = {}; }
      return { response, payload };
    };

    const schema = await postQuery(`{
      __type(name: "ContactAIAgentSessionList") {
        fields { name type { kind ofType { kind ofType { kind name } } } }
      }
    }`);
    const discovered = schema.response.ok ? listFieldFromType(schema.payload) : "";
    const candidates = [...new Set([discovered, ...LIST_FIELDS].filter(Boolean))];
    let lastError = "";
    let lastStatus = 502;

    for (const listField of candidates) {
      const { response, payload } = await postQuery(searchQuery(transid, from, to, listField));
      const message = failureMessage(payload);
      const failed = !response.ok || (Array.isArray(payload.errors) && payload.errors.length);
      if (failed) {
        lastError = message || `Search failed (${response.status}).`;
        lastStatus = response.ok ? 502 : response.status;
        if (undefinedField(lastError)) continue;
        return json(lastStatus, { error: lastError });
      }
      const rows = sessionRows(payload);
      if (!rows) return json(502, { error: "Search did not return an AI agent session." });
      const sessions = rows.map(cleanSession).filter(Boolean).slice(0, 10);
      return json(200, { sessions });
    }
    return json(lastStatus, { error: lastError || "Search failed." });
  } catch {
    return json(500, { error: "AI session search failed." });
  }
};
