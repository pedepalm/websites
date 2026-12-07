/* Static demo gate for /cinemark. The password stays in Netlify env vars. */
const crypto = require("crypto");

const COOKIE = "demo_login";
const STORE = "demo-login";
const FLAG = "required";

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

function credentials() {
  return {
    user: cleanSecret(process.env.DEMO_LOGIN_USER),
    password: cleanSecret(process.env.DEMO_LOGIN_PASSWORD)
  };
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

function newSessionToken() {
  return crypto.randomBytes(32).toString("hex");
}

function passwordStamp(password) {
  return crypto.createHash("sha256").update(String(password)).digest("hex");
}

async function loggedIn(event) {
  const { password } = credentials();
  if (!password) return false;
  const presented = cookieValue(event, COOKIE);
  if (!/^[a-f0-9]{64}$/.test(presented)) return false;
  const store = flagStore(event);
  if (!store) return false;
  try {
    const stamp = await store.get(`session:${presented}`);
    return typeof stamp === "string" && stamp.length === 64 && sameText(stamp, passwordStamp(password));
  } catch {
    return false;
  }
}

function sessionCookie(token) {
  return `${COOKIE}=${encodeURIComponent(token)}; Path=/cinemark; HttpOnly; Secure; SameSite=Lax`;
}

function flagStore(event) {
  try {
    const { getStore, connectLambda } = require("@netlify/blobs");
    if (event && typeof connectLambda === "function") {
      try {
        connectLambda(event);
      } catch {
        // already initialized for this invocation
      }
    }
    return getStore(STORE);
  } catch {
    return null;
  }
}

async function loginRequired(event) {
  const store = flagStore(event);
  if (!store) return true;
  try {
    const value = await store.get(FLAG);
    if (value == null || value === "") return true;
    return String(value) !== "0";
  } catch {
    return true;
  }
}

exports.handler = async (event) => {
  try {
    if (event.httpMethod === "OPTIONS") return { statusCode: 204, headers: { "Cache-Control": "no-store" } };
    if (event.httpMethod === "GET") {
      return json(200, { loggedIn: await loggedIn(event), required: await loginRequired(event) });
    }
    if (event.httpMethod !== "POST") return json(405, { error: "Method not allowed" });

    const body = requestBody(event);
    if (Object.prototype.hasOwnProperty.call(body, "required")) {
      if (!(await loggedIn(event))) return json(401, { error: "Demo login required." });
      const store = flagStore(event);
      if (!store) return json(503, { error: "Login switch is not available." });
      const required = Boolean(body.required);
      await store.set(FLAG, required ? "1" : "0");
      return json(200, { ok: true, loggedIn: true, required });
    }

    const { user, password } = credentials();
    if (!user || !password) return json(503, { error: "Demo login is not configured." });
    const username = String(body.username || "");
    const submitted = String(body.password || "");
    if (username.length > 200 || submitted.length > 200) {
      return json(401, { error: "Incorrect username or password." });
    }
    if (!sameText(username, user) || !sameText(submitted, password)) {
      return json(401, { error: "Incorrect username or password." });
    }
    const store = flagStore(event);
    if (!store) return json(503, { error: "Demo login is not available." });
    const token = newSessionToken();
    await store.set(`session:${token}`, passwordStamp(password));
    return json(200, { ok: true, loggedIn: true, required: await loginRequired(event) }, sessionCookie(token));
  } catch {
    return json(500, { error: "Demo login failed." });
  }
};
