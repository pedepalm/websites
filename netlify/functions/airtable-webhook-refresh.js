/* Keeps each demo's Airtable webhook alive. Invoked by the daily Netlify schedule.
   Refreshing extends the 7-day expiration, and notifications that Airtable switched off are turned back on. */
const { DEMOS, demoConfig, airtableFetch } = require("../lib/airtable-demos");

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

async function keepAlive(config) {
  const webhooks = `/v0/bases/${config.base}/webhooks`;
  const refreshed = await airtableFetch(config.token, `${webhooks}/${config.webhookId}/refresh`, { method: "POST" });
  const result = {
    demo: config.name,
    refreshed: refreshed.ok,
    expirationTime: refreshed.data?.expirationTime || "",
    notifications: "unknown"
  };

  const list = await airtableFetch(config.token, webhooks);
  const found = Array.isArray(list.data?.webhooks)
    ? list.data.webhooks.find((hook) => hook && hook.id === config.webhookId)
    : null;
  if (!found) return result;
  if (found.areNotificationsEnabled) {
    result.notifications = "on";
    return result;
  }
  const enabled = await airtableFetch(config.token, `${webhooks}/${config.webhookId}/enableNotifications`, {
    method: "POST",
    body: { enable: true }
  });
  result.notifications = enabled.ok ? "turned back on" : "off";
  return result;
}

exports.handler = async () => {
  const results = [];
  for (const name of Object.keys(DEMOS)) {
    const config = demoConfig(name);
    if (!config.configured || !config.webhookId) {
      results.push({ demo: name, refreshed: false, notifications: "not configured" });
      continue;
    }
    try {
      results.push(await keepAlive(config));
    } catch {
      results.push({ demo: name, refreshed: false, notifications: "unknown" });
    }
  }
  const ok = results.every((item) => item.refreshed && (item.notifications === "on" || item.notifications === "turned back on"));
  console.log(JSON.stringify({ service: "airtable-webhook-refresh", ok, results }));
  return json(ok ? 200 : 503, { ok, results });
};
