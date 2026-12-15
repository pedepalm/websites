/* RACPad incoming calls. The phone system POSTs an agreement number (plus an optional customer name, summary and past-due balance); open boards poll for the latest call. */
import crypto from "node:crypto";
import { getStore } from "@netlify/blobs";
import login from "../lib/login.js";

const STORE = "rac-demo";
const CALL_KEY = "incoming-call";
const AGREEMENT = /^[A-Za-z0-9-]{1,40}$/;
const MAX_BODY_BYTES = 16384;
const SUMMARY_LIMIT = 4000;
const NAME_LIMIT = 120;
// An unset flow variable can arrive as its literal placeholder, such as "{{AiSummary}}".
const UNFILLED = /^\{\{.*\}\}$/;

function reply(status, payload) {
  return Response.json(payload, { status, headers: { "Cache-Control": "no-store" } });
}

function keyMatches(given) {
  const expected = String(process.env.RAC_CALL_SECRET || "").trim();
  if (!expected || !given) return false;
  const digest = (value) => crypto.createHash("sha256").update(value).digest();
  return crypto.timingSafeEqual(digest(given.trim()), digest(expected));
}

function pick(data, ...names) {
  const wanted = names.map((name) => name.toLowerCase());
  const key = Object.keys(data).find((name) => wanted.includes(name.toLowerCase()));
  const value = key === undefined ? "" : data[key];
  const text = value == null ? "" : String(value).trim();
  return UNFILLED.test(text) ? "" : text;
}

function amountFrom(text) {
  const cleaned = text.replace(/[$,\s]/g, "");
  if (!/^-?\d+(\.\d+)?$/.test(cleaned)) return null;
  return Math.round(Number(cleaned) * 100) / 100;
}

async function callFrom(request) {
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) return null;
  let data;
  try {
    data = JSON.parse(text || "{}");
  } catch {
    return null;
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const call = { agreement: pick(data, "agreement", "agreementNumber") };
  const name = pick(data, "customerName", "name").replace(/\s+/g, " ").slice(0, NAME_LIMIT);
  if (name) call.name = name;
  const summary = pick(data, "summary", "aiSummary").replace(/\r\n?/g, "\n").slice(0, SUMMARY_LIMIT);
  if (summary) call.summary = summary;
  const pastDue = amountFrom(pick(data, "pastDueBalance", "pastDue"));
  if (pastDue != null) call.pastDueBalance = pastDue;
  return call;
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
    const sent = await callFrom(request);
    if (!sent || !AGREEMENT.test(sent.agreement)) return reply(400, { ok: false, error: "Send an agreement number." });
    const { agreement } = sent;
    const call = { id: crypto.randomUUID(), at: new Date().toISOString(), ...sent };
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
