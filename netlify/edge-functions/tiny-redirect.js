/* Public visits to /tiny/<code>. /tiny and /tiny/ stay the admin page and are not handled here. */
import { getStore } from "@netlify/blobs";

const STORE = "tiny-urls";
const CODE = /^[a-z]{3,32}$/;

function page(status, title, message) {
  return new Response(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title}</title>
</head>
<body>
  <p>${message}</p>
</body>
</html>`, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff"
    }
  });
}

function notFound() {
  return page(404, "Not found", "That short link was not found.");
}

function unavailable() {
  return page(503, "Unavailable", "Short links are not available.");
}

export function codeFromPath(pathname) {
  const path = String(pathname || "");
  if (path === "/tiny" || path === "/tiny/") return null;
  const match = /^\/tiny\/([^/]+)\/?$/.exec(path);
  if (!match) return "";
  let segment = "";
  try {
    segment = decodeURIComponent(match[1]);
  } catch {
    return "";
  }
  const code = segment.trim().toLowerCase();
  return CODE.test(code) ? code : "";
}

export function redirectTarget(value) {
  const text = String(value || "").trim();
  if (!text || text.length > 2048) return "";
  let url;
  try {
    url = new URL(text);
  } catch {
    return "";
  }
  const protocol = url.protocol.toLowerCase();
  if ((protocol !== "http:" && protocol !== "https:") || !url.hostname) return "";
  const location = url.href;
  if (!/^https?:\/\//i.test(location) || /[\u0000\r\n]/.test(location)) return "";
  return location;
}

export async function respond(request, context, load) {
  const code = codeFromPath(new URL(request.url).pathname);
  if (code === null) return context.next();
  if (request.method !== "GET" && request.method !== "HEAD") return notFound();
  if (!code) return notFound();

  let stored = null;
  try {
    stored = await load(code);
  } catch {
    return unavailable();
  }

  const target = redirectTarget(stored);
  if (!target) return notFound();
  return new Response(null, {
    status: 302,
    headers: {
      Location: target,
      "Cache-Control": "no-store"
    }
  });
}

export default async (request, context) => respond(request, context, (code) => (
  getStore({ name: STORE, consistency: "strong" }).get(code, { type: "text" })
));
