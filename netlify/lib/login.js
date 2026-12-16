/* Shared username/password login used by demo-login.js and site-login.js. Passwords stay in Netlify env vars. */
const crypto = require("crypto");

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

function header(event, name) {
  const headers = event.headers || {};
  const match = Object.keys(headers).find((key) => key.toLowerCase() === name.toLowerCase());
  const value = match ? headers[match] : "";
  return Array.isArray(value) ? value.join("; ") : value;
}

function cookieValue(event, name) {
  const raw = header(event, "cookie");
  if (!raw) return "";
  for (const part of String(raw).split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key !== name) continue;
    const value = rest.join("=");
    try {
      return decodeURIComponent(value);
    } catch {
      return value;
    }
  }
  return "";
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

function json(statusCode, payload, cookies) {
  const headers = { "Content-Type": "application/json", "Cache-Control": "no-store" };
  const response = { statusCode, headers, body: JSON.stringify(payload) };
  if (!cookies) return response;
  const list = (Array.isArray(cookies) ? cookies : [cookies]).filter(Boolean);
  if (list.length === 1) headers["Set-Cookie"] = list[0];
  else if (list.length > 1) response.multiValueHeaders = { "Set-Cookie": list };
  return response;
}

function sameText(left, right) {
  const a = Buffer.from(String(left));
  const b = Buffer.from(String(right));
  if (a.length !== b.length) {
    crypto.timingSafeEqual(a, a);
    return false;
  }
  return crypto.timingSafeEqual(a, b);
}

function passwordStamp(password) {
  return crypto.createHash("sha256").update(String(password)).digest("hex");
}

function splitStamp(stamp) {
  if (typeof stamp !== "string") return null;
  if (/^[a-f0-9]{64}$/.test(stamp)) return { role: "", hash: stamp };
  const match = /^(admin|demo):([a-f0-9]{64})$/.exec(stamp);
  if (!match) return null;
  return { role: match[1], hash: match[2] };
}

// A prefixed stamp has to match that role's password. An older bare hash matches
// whichever password it belongs to, and the administrator password wins if both match.
function roleFromStamp(stamp, demoPassword, adminPassword) {
  const parts = splitStamp(stamp);
  if (!parts) return "";
  const demoHash = demoPassword ? passwordStamp(demoPassword) : "";
  const adminHash = adminPassword ? passwordStamp(adminPassword) : "";
  const adminOk = Boolean(adminHash) && sameText(parts.hash, adminHash);
  const demoOk = Boolean(demoHash) && sameText(parts.hash, demoHash);
  if (parts.role === "admin") return adminOk ? "admin" : "";
  if (parts.role === "demo") return demoOk ? "demo" : "";
  if (adminOk) return "admin";
  if (demoOk) return "demo";
  return "";
}

function withTimeout(promise, ms) {
  let timer;
  const timeout = new Promise((resolve, reject) => {
    timer = setTimeout(() => reject(new Error("timed out")), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function blobStore(event, name) {
  try {
    const { getStore, connectLambda } = require("@netlify/blobs");
    if (event && typeof connectLambda === "function") {
      try {
        connectLambda(event);
      } catch {
        // already initialized for this invocation
      }
    }
    return getStore(name);
  } catch {
    return null;
  }
}

const ADMIN_ONLY = "You must be an administrator to do those functions";

/*
 * options.userEnv / passwordEnv: env var names holding the credentials
 * options.adminUserEnv / adminPasswordEnv: optional second pair. A match is an administrator.
 * options.cookie / cookiePath: session cookie name and path
 * options.store: Blob store for sessions (keys are "session:<token>")
 * options.flag: Blob key for the Login Required switch, or "" when login is always required
 * options.logout: allow this handler to end its own session
 * options.relayCookie: { name, path } second cookie so a function outside cookiePath can read the session
 */
function createLoginHandler(options) {
  const {
    userEnv,
    passwordEnv,
    adminUserEnv,
    adminPasswordEnv,
    cookie,
    cookiePath,
    store: storeName,
    flag,
    label,
    logout,
    relayCookie
  } = options;

  function pair(nameEnv, secretEnv) {
    if (!nameEnv || !secretEnv) return { user: "", password: "" };
    return {
      user: cleanSecret(process.env[nameEnv]),
      password: cleanSecret(process.env[secretEnv])
    };
  }

  function cookieHeader(name, value, path, clear) {
    const stored = clear ? "" : encodeURIComponent(value);
    const base = `${name}=${stored}; Path=${path}; HttpOnly; Secure; SameSite=Lax`;
    return clear ? `${base}; Max-Age=0` : base;
  }

  function sessionCookies(token) {
    const cookies = [cookieHeader(cookie, token, cookiePath, false)];
    if (relayCookie) cookies.push(cookieHeader(relayCookie.name, token, relayCookie.path, false));
    return cookies;
  }

  function clearCookies() {
    const cookies = [cookieHeader(cookie, "", cookiePath, true)];
    if (relayCookie) cookies.push(cookieHeader(relayCookie.name, "", relayCookie.path, true));
    return cookies;
  }

  async function sessionState(event) {
    const presented = cookieValue(event, cookie);
    if (!/^[a-f0-9]{64}$/.test(presented)) return { loggedIn: false, admin: false };
    const store = blobStore(event, storeName);
    if (!store) return { loggedIn: false, admin: false };
    let stamp = "";
    try {
      const value = await store.get(`session:${presented}`);
      stamp = typeof value === "string" ? value : "";
    } catch {
      return { loggedIn: false, admin: false };
    }
    const demo = pair(userEnv, passwordEnv);
    if (!adminUserEnv) {
      const ok = Boolean(demo.password) && stamp.length === 64 && sameText(stamp, passwordStamp(demo.password));
      return { loggedIn: ok, admin: false };
    }
    const admin = pair(adminUserEnv, adminPasswordEnv);
    const role = roleFromStamp(stamp, demo.password, admin.password);
    return { loggedIn: role === "admin" || role === "demo", admin: role === "admin" };
  }

  function statusPayload(state, required) {
    const payload = { loggedIn: state.loggedIn, required };
    if (adminUserEnv) payload.admin = state.admin;
    return payload;
  }

  async function loginRequired(event) {
    if (!flag) return true;
    const store = blobStore(event, storeName);
    if (!store) return true;
    try {
      const value = await withTimeout(store.get(flag), 3000);
      if (value == null || value === "") return true;
      return String(value) !== "0";
    } catch {
      return true;
    }
  }

  return async (event) => {
    try {
      if (event.httpMethod === "OPTIONS") return { statusCode: 204, headers: { "Cache-Control": "no-store" } };
      if (event.httpMethod === "GET") {
        const state = await sessionState(event);
        return json(200, statusPayload(state, await loginRequired(event)));
      }
      if (event.httpMethod !== "POST") return json(405, { error: "Method not allowed" });

      const body = requestBody(event);
      // Logging out of the site login must not clear a Cinemark session. Cinemark opts in.
      if (body.logout === true) {
        if (cookie !== SITE_LOGIN.cookie && !logout) return json(400, { error: "Could not log out." });
        const presented = cookieValue(event, cookie);
        if (/^[a-f0-9]{64}$/.test(presented)) {
          const store = blobStore(event, storeName);
          if (!store) return json(503, { error: "Could not log out." });
          try {
            await store.delete(`session:${presented}`);
          } catch {
            return json(503, { error: "Could not log out." });
          }
        }
        const required = await loginRequired(event);
        return json(200, { ok: true, ...statusPayload({ loggedIn: false, admin: false }, required) }, clearCookies());
      }
      if (Object.prototype.hasOwnProperty.call(body, "required")) {
        if (!flag) return json(400, { error: `${label} cannot be turned off.` });
        const state = await sessionState(event);
        if (!state.loggedIn) return json(401, { error: `${label} required.` });
        if (adminUserEnv && !state.admin) return json(403, { error: ADMIN_ONLY });
        const store = blobStore(event, storeName);
        if (!store) return json(503, { error: "Login switch is not available." });
        const required = Boolean(body.required);
        await store.set(flag, required ? "1" : "0");
        return json(200, { ok: true, ...statusPayload({ loggedIn: true, admin: true }, required) });
      }

      const demo = pair(userEnv, passwordEnv);
      const admin = pair(adminUserEnv, adminPasswordEnv);
      const demoReady = Boolean(demo.user && demo.password);
      const adminReady = Boolean(admin.user && admin.password);
      if (!demoReady && !adminReady) return json(503, { error: `${label} is not configured.` });
      const username = String(body.username || "");
      const submitted = String(body.password || "");
      if (username.length > 200 || submitted.length > 200) {
        return json(401, { error: "Incorrect username or password." });
      }
      const adminMatch = adminReady && sameText(username, admin.user) && sameText(submitted, admin.password);
      const demoMatch = demoReady && sameText(username, demo.user) && sameText(submitted, demo.password);
      if (!adminMatch && !demoMatch) return json(401, { error: "Incorrect username or password." });
      const store = blobStore(event, storeName);
      if (!store) return json(503, { error: `${label} is not available.` });
      const role = adminMatch ? "admin" : "demo";
      const secret = role === "admin" ? admin.password : demo.password;
      const token = crypto.randomBytes(32).toString("hex");
      const stamp = adminUserEnv ? `${role}:${passwordStamp(secret)}` : passwordStamp(secret);
      await store.set(`session:${token}`, stamp);
      const required = await loginRequired(event);
      return json(
        200,
        { ok: true, ...statusPayload({ loggedIn: true, admin: role === "admin" }, required) },
        sessionCookies(token)
      );
    } catch {
      return json(500, { error: `${label} failed.` });
    }
  };
}

const SITE_LOGIN = {
  label: "Login",
  userEnv: "LOGIN_USER",
  passwordEnv: "LOGIN_PASSWORD",
  cookie: "site_login",
  cookiePath: "/",
  store: "site-login",
  flag: ""
};

// Admin is a site_login session stamped with the hash of LOGIN_PASSWORD.
// A demo_login session is stamped with the hash of DEMO_LOGIN_PASSWORD, so it does not match.
async function siteLoggedIn(event) {
  const password = cleanSecret(process.env[SITE_LOGIN.passwordEnv]);
  if (!password) return false;
  const presented = cookieValue(event, SITE_LOGIN.cookie);
  if (!/^[a-f0-9]{64}$/.test(presented)) return false;
  const store = blobStore(event, SITE_LOGIN.store);
  if (!store) return false;
  try {
    const stamp = await withTimeout(store.get(`session:${presented}`), 3000);
    return typeof stamp === "string" && stamp.length === 64 && sameText(stamp, passwordStamp(password));
  } catch {
    return false;
  }
}

// RACPad uses the site login and its sessions, with its own Login Required switch stored beside them.
const RAC_LOGIN = { ...SITE_LOGIN, label: "RACPad login", flag: "rac-required" };

async function racLoginRequired(event) {
  const store = blobStore(event, RAC_LOGIN.store);
  if (!store) return true;
  try {
    const value = await withTimeout(store.get(RAC_LOGIN.flag), 3000);
    if (value == null || value === "") return true;
    return String(value) !== "0";
  } catch {
    return true;
  }
}

async function racAllowed(event) {
  if (!(await racLoginRequired(event))) return true;
  return siteLoggedIn(event);
}

// "" means no Cinemark session cookie. "admin" and "demo" are the two Cinemark logins.
// "deny" means a cookie was presented and the session could not be verified.
async function cinemarkRole(event) {
  const presented = cookieValue(event, "cinemark_session") || cookieValue(event, "demo_login");
  if (!/^[a-f0-9]{64}$/.test(presented)) return "";
  const store = blobStore(event, "demo-login");
  if (!store) return "deny";
  try {
    const stamp = await withTimeout(store.get(`session:${presented}`), 3000);
    if (typeof stamp !== "string" || !stamp) return "deny";
    const role = roleFromStamp(
      stamp,
      cleanSecret(process.env.DEMO_LOGIN_PASSWORD),
      cleanSecret(process.env.LOGIN_PASSWORD)
    );
    return role || "deny";
  } catch {
    return "deny";
  }
}

module.exports = {
  createLoginHandler,
  siteLoggedIn,
  cinemarkRole,
  ADMIN_ONLY,
  SITE_LOGIN,
  RAC_LOGIN,
  racAllowed,
  blobStore,
  withTimeout
};
