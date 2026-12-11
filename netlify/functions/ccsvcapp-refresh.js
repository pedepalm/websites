/* Refreshes the Contact Center Service App token. Invoked by the Sunday Netlify schedule. */
const { refreshStoredToken } = require("../lib/ccsvcapp-store");

function json(statusCode, payload) {
  return {
    statusCode,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store"
    },
    body: JSON.stringify(payload)
  };
}

exports.handler = async (event) => {
  try {
    const result = await refreshStoredToken(event);
    if (!result.ok || !result.record?.access_token) {
      console.log(JSON.stringify({ service: "ccsvcapp-refresh", ok: false }));
      return json(503, { ok: false, error: "Refresh failed." });
    }
    console.log(JSON.stringify({
      service: "ccsvcapp-refresh",
      ok: true,
      expires_at: result.record.expires_at
    }));
    return json(200, {
      ok: true,
      expires_at: result.record.expires_at,
      scope: result.record.scope || ""
    });
  } catch {
    console.log(JSON.stringify({ service: "ccsvcapp-refresh", ok: false }));
    return json(503, { ok: false, error: "Refresh failed." });
  }
};
