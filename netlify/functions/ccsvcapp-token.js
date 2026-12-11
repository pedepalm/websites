/* Returns the current Contact Center Service App access token to a caller holding the static broker bearer. */
const { authorized, brokerConfigured, getUsableToken, publicToken } = require("../lib/ccsvcapp-store");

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
  if (event.httpMethod !== "GET") return json(405, { error: "Method not allowed" });
  if (!brokerConfigured()) {
    console.log(JSON.stringify({ service: "ccsvcapp-token", ok: false, reason: "broker" }));
    return json(503, { error: "Token is not available." });
  }
  if (!authorized(event)) {
    console.log(JSON.stringify({ service: "ccsvcapp-token", ok: false, reason: "unauthorized" }));
    return json(401, { error: "Unauthorized" });
  }

  try {
    const result = await getUsableToken(event);
    if (!result.ok || !result.record?.access_token) {
      console.log(JSON.stringify({ service: "ccsvcapp-token", ok: false, reason: "unavailable" }));
      return json(503, { error: "Token is not available." });
    }
    console.log(JSON.stringify({
      service: "ccsvcapp-token",
      ok: true,
      expires_at: result.record.expires_at
    }));
    return json(200, publicToken(result.record));
  } catch {
    console.log(JSON.stringify({ service: "ccsvcapp-token", ok: false, reason: "unavailable" }));
    return json(503, { error: "Token is not available." });
  }
};
