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
  if (cookies) headers["Set-Cookie"] = cookies;
  return { statusCode, headers, body: JSON.stringify(payload) };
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

/*
 * options.userEnv / passwordEnv: env var names holding the credentials
 * options.cookie / cookiePath: session cookie name and path
 * options.store: Blob store for sessions (keys are "session:<token>")
 * options.flag: Blob key for the Login Required switch, or "" when login is always required
 */
function createLoginHandler(options) {
  const { userEnv, passwordEnv, cookie, cookiePath, store: storeName, flag, label } = options;

  function credentials() {
    return {
      user: cleanSecret(process.env[userEnv]),
      password: cleanSecret(process.env[passwordEnv])
    };
  }

  async function loggedIn(event) {
    const { password } = credentials();
    if (!password) return false;
    const presented = cookieValue(event, cookie);
    if (!/^[a-f0-9]{64}$/.test(presented)) return false;
    const store = blobStore(event, storeName);
    if (!store) return false;
    try {
      const stamp = await store.get(`session:${presented}`);
      return typeof stamp === "string" && stamp.length === 64 && sameText(stamp, passwordStamp(password));
    } catch {
      return false;
    }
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

  function sessionCookie(token) {
    return `${cookie}=${encodeURIComponent(token)}; Path=${cookiePath}; HttpOnly; Secure; SameSite=Lax`;
  }

  function clearSessionCookie() {
    return `${cookie}=; Path=${cookiePath}; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
  }

  return async (event) => {
    try {
      if (event.httpMethod === "OPTIONS") return { statusCode: 204, headers: { "Cache-Control": "no-store" } };
      if (event.httpMethod === "GET") {
        return json(200, { loggedIn: await loggedIn(event), required: await loginRequired(event) });
      }
      if (event.httpMethod !== "POST") return json(405, { error: "Method not allowed" });

      const body = requestBody(event);
      // Site admin only. demo_login is a different cookie and must stay signed in.
      if (body.logout === true) {
        if (cookie !== SITE_LOGIN.cookie) return json(400, { error: "Could not log out." });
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
        return json(200, { ok: true, loggedIn: false, required: await loginRequired(event) }, clearSessionCookie());
      }
      if (Object.prototype.hasOwnProperty.call(body, "required")) {
        if (!flag) return json(400, { error: `${label} cannot be turned off.` });
        if (!(await loggedIn(event))) return json(401, { error: `${label} required.` });
        const store = blobStore(event, storeName);
        if (!store) return json(503, { error: "Login switch is not available." });
        const required = Boolean(body.required);
        await store.set(flag, required ? "1" : "0");
        return json(200, { ok: true, loggedIn: true, required });
      }

      const { user, password } = credentials();
      if (!user || !password) return json(503, { error: `${label} is not configured.` });
      const username = String(body.username || "");
      const submitted = String(body.password || "");
      if (username.length > 200 || submitted.length > 200) {
        return json(401, { error: "Incorrect username or password." });
      }
      if (!sameText(username, user) || !sameText(submitted, password)) {
        return json(401, { error: "Incorrect username or password." });
      }
      const store = blobStore(event, storeName);
      if (!store) return json(503, { error: `${label} is not available.` });
      const token = crypto.randomBytes(32).toString("hex");
      await store.set(`session:${token}`, passwordStamp(password));
      return json(200, { ok: true, loggedIn: true, required: await loginRequired(event) }, sessionCookie(token));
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

module.exports = { createLoginHandler, siteLoggedIn, SITE_LOGIN, RAC_LOGIN, racAllowed, blobStore, withTimeout };
