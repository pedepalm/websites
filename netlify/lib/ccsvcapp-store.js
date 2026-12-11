/* Stores and refreshes the Contact Center Service App token in its own Netlify Blobs store. */
const crypto = require("crypto");

const TOKEN_URL = "https://webexapis.com/v1/access_token";
const STORE_NAME = "ccsvcapp";
const RECORD_KEY = "token";
const DAY_MS = 24 * 60 * 60 * 1000;

function cleanSecret(value) {
  let text = String(value || "").replace(/^\uFEFF/, "").trim();
  if (
    (text.startsWith('"') && text.endsWith('"'))
    || (text.startsWith("'") && text.endsWith("'"))
  ) {
    text = text.slice(1, -1).trim();
  }
  return text;
}

function envValue(name) {
  return cleanSecret(process.env[name]);
}

function tokenStore(event) {
  try {
    const { getStore, connectLambda } = require("@netlify/blobs");
    if (event && typeof connectLambda === "function") {
      try {
        connectLambda(event);
      } catch {
        // already initialized for this invocation
      }
    }
    return getStore(STORE_NAME);
  } catch {
    return null;
  }
}

function headerValue(event, name) {
  const headers = (event && event.headers) || {};
  const match = Object.keys(headers).find((key) => key.toLowerCase() === name.toLowerCase());
  const value = match ? headers[match] : "";
  return Array.isArray(value) ? value.join("; ") : String(value || "");
}

function presentedBearer(event) {
  const text = headerValue(event, "authorization").trim();
  const match = text.match(/^Bearer\s+(\S+)\s*$/i);
  return match ? match[1] : "";
}

function bearerMatches(presented, expected) {
  if (!presented || !expected) return false;
  const actual = crypto.createHash("sha256").update(presented, "utf8").digest();
  const wanted = crypto.createHash("sha256").update(expected, "utf8").digest();
  return crypto.timingSafeEqual(actual, wanted);
}

function brokerConfigured() {
  return Boolean(envValue("CCSVCAPP_BROKER_TOKEN"));
}

function authorized(event) {
  const expected = envValue("CCSVCAPP_BROKER_TOKEN");
  if (!expected) return false;
  return bearerMatches(presentedBearer(event), expected);
}

function parseRecord(raw) {
  if (!raw) return null;
  const parsed = typeof raw === "object" ? raw : (() => {
    try {
      return JSON.parse(String(raw));
    } catch {
      return null;
    }
  })();
  if (!parsed || typeof parsed !== "object") return null;
  if (!parsed.access_token && !parsed.refresh_token) return null;
  return {
    access_token: String(parsed.access_token || ""),
    refresh_token: String(parsed.refresh_token || ""),
    expires_at: Number(parsed.expires_at) || 0,
    refresh_expires_at: Number(parsed.refresh_expires_at) || 0,
    scope: String(parsed.scope || ""),
    refreshed_at: Number(parsed.refreshed_at) || 0
  };
}

function scopeFrom(data, previous) {
  if (typeof data.scope === "string" && data.scope.trim()) return data.scope.trim();
  if (Array.isArray(data.scope)) {
    const joined = data.scope.map((item) => String(item || "").trim()).filter(Boolean).join(" ");
    if (joined) return joined;
  }
  return previous?.scope || "";
}

function recordFromTokenResponse(data, previous) {
  const expiresIn = Number(data.expires_in);
  const refreshExpiresIn = Number(data.refresh_token_expires_in);
  return {
    access_token: String(data.access_token || ""),
    refresh_token: String(data.refresh_token || previous?.refresh_token || ""),
    expires_at: Date.now() + (Number.isFinite(expiresIn) && expiresIn > 0 ? expiresIn : 1209600) * 1000,
    refresh_expires_at: Number.isFinite(refreshExpiresIn) && refreshExpiresIn > 0
      ? Date.now() + refreshExpiresIn * 1000
      : Number(previous?.refresh_expires_at) || 0,
    scope: scopeFrom(data, previous),
    refreshed_at: Date.now()
  };
}

function accessStillValid(record) {
  return Boolean(record?.access_token && record.expires_at && Date.now() < record.expires_at);
}

function needsRefresh(record) {
  if (!accessStillValid(record)) return true;
  return Date.now() > record.expires_at - DAY_MS;
}

function publicToken(record) {
  const expiresIn = Math.max(0, Math.floor((Number(record.expires_at) - Date.now()) / 1000));
  return {
    access_token: record.access_token,
    token_type: "Bearer",
    expires_in: expiresIn,
    scope: record.scope || ""
  };
}

async function loadRecord(event) {
  const store = tokenStore(event);
  if (!store) return { ok: false, reason: "store" };
  try {
    return { ok: true, record: parseRecord(await store.get(RECORD_KEY)) };
  } catch {
    return { ok: false, reason: "store" };
  }
}

async function saveRecord(event, record) {
  const store = tokenStore(event);
  if (!store || !record?.access_token || !record.refresh_token) return false;
  try {
    await store.set(RECORD_KEY, JSON.stringify({
      access_token: record.access_token,
      refresh_token: record.refresh_token,
      expires_at: record.expires_at,
      refresh_expires_at: record.refresh_expires_at,
      scope: record.scope || "",
      refreshed_at: record.refreshed_at
    }));
    return true;
  } catch {
    return false;
  }
}

async function seedRecord(event) {
  const loaded = await loadRecord(event);
  if (!loaded.ok) return loaded;
  if (loaded.record) return { ok: true, record: loaded.record };
  const refreshToken = envValue("CCSVCAPP_REFRESH_TOKEN");
  if (!refreshToken) return { ok: false, reason: "seed" };
  return {
    ok: true,
    record: {
      access_token: "",
      refresh_token: refreshToken,
      expires_at: 0,
      refresh_expires_at: 0,
      scope: "",
      refreshed_at: 0
    }
  };
}

async function refreshRecord(event, record) {
  const clientId = envValue("CCSVCAPP_CLIENT_ID");
  const clientSecret = envValue("CCSVCAPP_CLIENT_SECRET");
  const refreshToken = record?.refresh_token || "";
  if (!clientId || !clientSecret || !refreshToken) return { ok: false, reason: "missing" };
  let response;
  try {
    response = await fetch(TOKEN_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json"
      },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        client_id: clientId,
        client_secret: clientSecret,
        refresh_token: refreshToken
      }).toString()
    });
  } catch {
    return { ok: false, reason: "refresh" };
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.access_token) return { ok: false, reason: "refresh" };
  const next = recordFromTokenResponse(data, record);
  if (!(await saveRecord(event, next))) return { ok: false, reason: "store" };
  return { ok: true, record: next };
}

async function refreshStoredToken(event) {
  const seeded = await seedRecord(event);
  if (!seeded.ok) return seeded;
  const before = seeded.record.refreshed_at || 0;
  const refreshed = await refreshRecord(event, seeded.record);
  if (refreshed.ok) return refreshed;
  const latest = await loadRecord(event);
  if (
    latest.ok
    && latest.record
    && latest.record.refreshed_at > before
    && accessStillValid(latest.record)
  ) {
    return { ok: true, record: latest.record };
  }
  return refreshed;
}

async function getUsableToken(event) {
  const seeded = await seedRecord(event);
  if (!seeded.ok) return seeded;
  if (!needsRefresh(seeded.record)) return seeded;
  const refreshed = await refreshStoredToken(event);
  if (refreshed.ok) return refreshed;
  if (accessStillValid(seeded.record)) return { ok: true, record: seeded.record };
  const latest = await loadRecord(event);
  if (latest.ok && accessStillValid(latest.record)) return { ok: true, record: latest.record };
  return refreshed;
}

module.exports = {
  authorized,
  brokerConfigured,
  getUsableToken,
  publicToken,
  refreshStoredToken
};
