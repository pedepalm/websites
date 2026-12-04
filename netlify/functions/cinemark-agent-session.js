/* Looks up AI agent sessions for a Connect webhook transid.
   Uses the signed-in Webex OAuth token. The browser sends only the transid. */

const { resolveAccessToken } = require("../lib/wxcc-session");

const SEARCH = "https://api.wxcc-us1.cisco.com/search";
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

function publicError(message) {
  return String(message || "")
    .replace(/bearer\s+\S+/ig, "[redacted]")
    .replace(/[\u0000-\u001F]/g, " ")
    .trim()
    .slice(0, 240);
}

function searchQuery(transid, from, to) {
  return `{
    contactAIAgentSession(
      from: ${from}
      to: ${to}
      filter: { interactionId: { equals: "${transid}" } }
    ) {
      contactAIAgentSessions {
        sessionId
        agentType
      }
    }
  }`;
}

function sessionRows(payload) {
  const block = payload && payload.data && payload.data.contactAIAgentSession;
  const rows = block && Array.isArray(block.contactAIAgentSessions) ? block.contactAIAgentSessions : null;
  return rows;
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
    const response = await fetch(SEARCH, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ query: searchQuery(transid, from, to) })
    });
    const text = await response.text();
    let payload = {};
    try { payload = JSON.parse(text || "{}"); } catch { payload = {}; }

    if (!response.ok) {
      const message = payload.error || payload.message || (payload.errors && payload.errors[0] && payload.errors[0].message);
      return json(response.status, { error: publicError(message) || `Search failed (${response.status}).` });
    }
    if (Array.isArray(payload.errors) && payload.errors.length) {
      return json(502, { error: publicError(payload.errors[0].message) || "Search failed." });
    }
    const rows = sessionRows(payload);
    if (!rows) return json(502, { error: "Search did not return an AI agent session." });
    const sessions = rows.map(cleanSession).filter(Boolean).slice(0, 10);
    return json(200, { sessions });
  } catch {
    return json(500, { error: "AI session search failed." });
  }
};
