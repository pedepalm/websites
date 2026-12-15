/* Airtable webhook pings, routed to a demo by base id. Each verified ping rereads that demo's tables and saves them.
   Boards read the saved copy with GET ?demo=<name>. A copy older than five minutes is reread from Airtable first. */
import { createHmac, timingSafeEqual } from "node:crypto";
import { getStore } from "@netlify/blobs";
import airtableDemos from "../lib/airtable-demos.js";

const { DEMOS, demoConfig, demoForBase, airtableFetch } = airtableDemos;

const STORE = "airtable-boards";
const MAX_AGE_MS = 5 * 60 * 1000;
const MAX_BODY_BYTES = 64 * 1024;
const MAX_PAGES = 20;
const MAX_PAYLOAD_PAGES = 10;

function reply(status, payload) {
  return Response.json(payload, { status, headers: { "Cache-Control": "no-store" } });
}

function openStore() {
  try {
    return getStore({ name: STORE, consistency: "strong" });
  } catch {
    return null;
  }
}

function macMatches(secret, bytes, header) {
  if (!secret || !header) return false;
  const expected = `hmac-sha256=${createHmac("sha256", Buffer.from(secret, "base64")).update(bytes).digest("hex")}`;
  const got = Buffer.from(String(header).trim());
  const want = Buffer.from(expected);
  return got.length === want.length && timingSafeEqual(got, want);
}

async function listTable(config, table) {
  const records = [];
  let offset = "";
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const params = new URLSearchParams({ pageSize: "100" });
    if (offset) params.set("offset", offset);
    const path = `/v0/${encodeURIComponent(config.base)}/${encodeURIComponent(table)}?${params}`;
    const result = await airtableFetch(config.token, path);
    if (!result.ok || !result.data) return null;
    const batch = Array.isArray(result.data.records) ? result.data.records : [];
    batch.forEach((record) => {
      if (record && typeof record.id === "string" && record.fields && typeof record.fields === "object") {
        records.push({ id: record.id, fields: record.fields });
      }
    });
    offset = typeof result.data.offset === "string" ? result.data.offset : "";
    if (!offset) break;
  }
  return records;
}

async function readDemo(config) {
  const tables = {};
  for (const [key, table] of Object.entries(config.tables)) {
    const records = await listTable(config, table);
    if (!records) return null;
    tables[key] = { records };
  }
  return { demo: config.name, updatedAt: new Date().toISOString(), tables };
}

/* Reading payloads moves the cursor forward and extends the webhook's expiration. */
async function consumePayloads(config, webhookId, store) {
  const cursorKey = `${config.name}/cursor`;
  let cursor = 0;
  if (store) {
    const saved = await store.get(cursorKey, { type: "json" }).catch(() => null);
    if (saved && Number.isInteger(saved.cursor)) cursor = saved.cursor;
  }
  for (let page = 0; page < MAX_PAYLOAD_PAGES; page += 1) {
    const query = cursor ? `?cursor=${cursor}` : "";
    const path = `/v0/bases/${config.base}/webhooks/${webhookId}/payloads${query}`;
    const result = await airtableFetch(config.token, path);
    if (!result.ok || !result.data) return false;
    if (Number.isInteger(result.data.cursor)) cursor = result.data.cursor;
    if (!result.data.mightHaveMore) break;
  }
  if (store) await store.setJSON(cursorKey, { cursor }).catch(() => {});
  return true;
}

async function saveSnapshot(store, snapshot) {
  if (!store) return;
  await store.setJSON(`${snapshot.demo}/snapshot`, snapshot).catch(() => {});
}

async function handlePing(request) {
  const bytes = Buffer.from(await request.arrayBuffer());
  if (bytes.length > MAX_BODY_BYTES) return reply(413, { ok: false, error: "Ping too large." });
  let ping = null;
  try {
    ping = JSON.parse(bytes.toString("utf8"));
  } catch {
    return reply(400, { ok: false, error: "Ping is not JSON." });
  }
  const baseId = typeof ping?.base?.id === "string" ? ping.base.id : "";
  const webhookId = typeof ping?.webhook?.id === "string" ? ping.webhook.id : "";
  const config = baseId ? demoForBase(baseId) : null;
  if (!config) return reply(404, { ok: false, error: "Unknown base." });
  if (config.webhookId && webhookId !== config.webhookId) {
    return reply(404, { ok: false, error: "Unknown webhook." });
  }
  if (!config.configured || !config.secret) {
    return reply(500, { ok: false, error: "Demo is not configured." });
  }
  if (!macMatches(config.secret, bytes, request.headers.get("x-airtable-content-mac"))) {
    return reply(401, { ok: false, error: "Signature does not match." });
  }

  const store = openStore();
  const payloadsOk = webhookId ? await consumePayloads(config, webhookId, store).catch(() => false) : false;
  const snapshot = await readDemo(config).catch(() => null);
  if (snapshot) await saveSnapshot(store, snapshot);
  console.log(JSON.stringify({
    service: "airtable-webhook",
    demo: config.name,
    payloads: payloadsOk,
    saved: Boolean(snapshot)
  }));
  // Airtable turns notifications off after repeated failures, so a failed reread still answers 200.
  return reply(200, { ok: Boolean(snapshot) });
}

async function handleRead(url) {
  const name = String(url.searchParams.get("demo") || "").trim();
  if (!Object.prototype.hasOwnProperty.call(DEMOS, name)) return reply(404, { error: "Unknown demo." });
  const config = demoConfig(name);
  if (!config.configured) return reply(500, { error: "Demo is not configured." });

  const store = openStore();
  if (store) {
    const saved = await store.get(`${name}/snapshot`, { type: "json" }).catch(() => null);
    const age = saved ? Date.now() - Date.parse(saved.updatedAt) : Infinity;
    if (saved && age >= 0 && age < MAX_AGE_MS) return reply(200, saved);
  }
  const snapshot = await readDemo(config).catch(() => null);
  if (!snapshot) return reply(502, { error: "Could not load the board." });
  await saveSnapshot(store, snapshot);
  return reply(200, snapshot);
}

export default async (request) => {
  try {
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
    if (request.method === "POST") return await handlePing(request);
    if (request.method === "GET") return await handleRead(new URL(request.url));
    return reply(405, { error: "Method not allowed." });
  } catch {
    return reply(500, { error: "Webhook failed." });
  }
};
