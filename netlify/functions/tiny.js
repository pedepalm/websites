/* Personal short links. Create, list, and delete require the site login.
   Browser visits to /tiny/<code> are redirected by the tiny-redirect edge function.
   A direct GET with ?code= still redirects. */
const { siteLoggedIn } = require("../lib/login.js");

const CODE = /^[a-z]{3,32}$/;
const STORE = "tiny-urls";
const BLOCKED = new Set(["javascript:", "data:", "vbscript:", "file:", "blob:"]);

function json(statusCode, payload) {
  return {
    statusCode,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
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
    return null;
  }
}

function blobStore(event) {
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

function header(event, name) {
  const headers = event.headers || {};
  const match = Object.keys(headers).find((key) => key.toLowerCase() === name.toLowerCase());
  const value = match ? headers[match] : "";
  return Array.isArray(value) ? value.join("; ") : String(value || "");
}

function codeFrom(value) {
  const code = String(value || "").trim().toLowerCase();
  return CODE.test(code) ? code : "";
}

function destination(value) {
  const text = String(value || "").trim();
  if (!text || text.length > 2048) return "";
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`;
  let url;
  try {
    url = new URL(withScheme);
  } catch {
    return "";
  }
  if (BLOCKED.has(url.protocol.toLowerCase()) || !url.hostname) return "";
  return url.href;
}

async function listLinks(store) {
  const links = [];
  for await (const page of store.list({ paginate: true })) {
    for (const blob of page.blobs) {
      if (!CODE.test(blob.key)) continue;
      const url = await store.get(blob.key, { type: "text" });
      const target = destination(url);
      if (target) links.push({ code: blob.key, url: target });
    }
  }
  links.sort((left, right) => left.code.localeCompare(right.code));
  return links;
}

exports.handler = async (event) => {
  if (event.httpMethod === "OPTIONS") {
    return { statusCode: 204, headers: { "Cache-Control": "no-store" } };
  }

  const store = blobStore(event);
  if (!store) return json(503, { error: "Short links are not available." });

  const queryCode = event.queryStringParameters && event.queryStringParameters.code;
  const code = codeFrom(queryCode);

  if (event.httpMethod === "GET" && queryCode != null && String(queryCode).length > 0) {
    if (!code) return json(404, { error: "That short link was not found." });
    let stored = "";
    try {
      stored = await store.get(code, { type: "text" });
    } catch {
      return json(503, { error: "Short links are not available." });
    }
    const target = destination(stored);
    if (!target) return json(404, { error: "That short link was not found." });
    return {
      statusCode: 302,
      headers: { Location: target, "Cache-Control": "no-store" },
      body: ""
    };
  }

  let loggedIn = false;
  try {
    loggedIn = await siteLoggedIn(event);
  } catch {
    loggedIn = false;
  }
  if (!loggedIn) return json(401, { error: "Login required." });

  if (event.httpMethod === "GET") {
    try {
      return json(200, { links: await listLinks(store) });
    } catch {
      return json(503, { error: "Short links are not available." });
    }
  }

  const contentType = header(event, "content-type");
  if (!contentType.toLowerCase().includes("application/json")) {
    return json(415, { error: "Send JSON." });
  }
  const body = requestBody(event);
  if (!body) return json(400, { error: "Invalid JSON." });

  if (event.httpMethod === "POST") {
    const nextCode = codeFrom(body.code);
    const nextUrl = destination(body.url);
    if (!nextCode) return json(400, { error: "Use 3 or more lowercase letters." });
    if (!nextUrl) return json(400, { error: "Enter a web address." });
    try {
      const written = await store.set(nextCode, nextUrl, { onlyIfNew: true });
      if (!written.modified) return json(409, { error: `${nextCode} is already used.` });
      return json(200, { code: nextCode, url: nextUrl });
    } catch {
      return json(503, { error: "Short links are not available." });
    }
  }

  if (event.httpMethod === "DELETE") {
    const nextCode = codeFrom(body.code);
    if (!nextCode) return json(400, { error: "Use 3 or more lowercase letters." });
    try {
      const existing = await store.get(nextCode, { type: "text" });
      if (!existing) return json(404, { error: "That short link was not found." });
      await store.delete(nextCode);
      return json(200, { ok: true });
    } catch {
      return json(503, { error: "Short links are not available." });
    }
  }

  return json(405, { error: "Method not allowed" });
};
