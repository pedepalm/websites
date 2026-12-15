/* RACPad incoming calls. The phone system POSTs an agreement number; open boards poll for the latest call. */
import crypto from "node:crypto";
import { getStore } from "@netlify/blobs";
import login from "../lib/login.js";

const STORE = "rac-demo";
const CALL_KEY = "incoming-call";
const AGREEMENT = /^[A-Za-z0-9-]{1,40}$/;
const MAX_BODY_BYTES = 4096;

function reply(status, payload) {
  return Response.json(payload, { status, headers: { "Cache-Control": "no-store" } });
}

function keyMatches(given) {
  const expected = String(process.env.RAC_CALL_SECRET || "").trim();
  if (!expected || !given) return false;
  const digest = (value) => crypto.createHash("sha256").update(value).digest();
  return crypto.timingSafeEqual(digest(given.trim()), digest(expected));
}

async function agreementFrom(request) {
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) return "";
  try {
    const data = JSON.parse(text || "{}");
    return String((data && (data.agreement ?? data.agreementNumber)) || "").trim();
  } catch {
    return "";
  }
}

async function boardAllowed(request) {
  try {
    return await login.racAllowed({ headers: { cookie: request.headers.get("cookie") || "" } });
  } catch {
    return false;
  }
}

export default async (request) => {
  const store = getStore({ name: STORE, consistency: "strong" });

  if (request.method === "POST") {
    if (!keyMatches(request.headers.get("x-rac-key") || "")) return reply(401, { ok: false, error: "Unauthorized." });
    const agreement = await agreementFrom(request);
    if (!AGREEMENT.test(agreement)) return reply(400, { ok: false, error: "Send an agreement number." });
    const call = { id: crypto.randomUUID(), agreement, at: new Date().toISOString() };
    try {
      await login.withTimeout(store.setJSON(CALL_KEY, call), 5000);
    } catch {
      return reply(503, { ok: false, error: "Could not save the call." });
    }
    return reply(200, { ok: true, agreement });
  }

  if (request.method === "GET") {
    if (!(await boardAllowed(request))) return reply(401, { error: "Login required." });
    try {
      const call = await login.withTimeout(store.get(CALL_KEY, { type: "json" }), 4000);
      return reply(200, { call: call || null });
    } catch {
      return reply(503, { error: "Could not check for calls." });
    }
  }

  return reply(405, { error: "Method not allowed" });
};

export const config = {
  path: "/rac/call"
};
