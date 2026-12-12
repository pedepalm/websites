/* Webhook catcher. Requests to /webhook/<name> are saved under that name's slot for the /webhooks viewer. */
import { getStore } from "@netlify/blobs";

const STORE = "webhooks";
const SLOTS_KEY = "slots";
const SLOT_COUNT = 10;
const KEEP = 50;
const MAX_BODY_BYTES = 512 * 1024;

function newKey(slot) {
  const stamp = String(Date.now()).padStart(15, "0");
  return `slot/${slot}/${stamp}-${crypto.randomUUID().slice(0, 8)}`;
}

function readBody(bytes) {
  const truncated = bytes.length > MAX_BODY_BYTES;
  const kept = truncated ? bytes.subarray(0, MAX_BODY_BYTES) : bytes;
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(kept);
    return { body: text, encoding: "text", truncated };
  } catch {
    return { body: Buffer.from(kept).toString("base64"), encoding: "base64", truncated };
  }
}

async function slotFor(store, name) {
  if (!name) return 0;
  const saved = await store.get(SLOTS_KEY, { type: "json" });
  const names = Array.isArray(saved) ? saved : [];
  const index = names.slice(0, SLOT_COUNT).indexOf(name);
  return index === -1 ? 0 : index + 1;
}

async function prune(store, slot) {
  const { blobs } = await store.list({ prefix: `slot/${slot}/` });
  const keys = blobs.map((blob) => blob.key).sort();
  const extra = keys.slice(0, Math.max(0, keys.length - KEEP));
  await Promise.all(extra.map((key) => store.delete(key)));
}

function notFound() {
  return Response.json({ ok: false, error: "Unknown webhook name." }, { status: 404, headers: { "Cache-Control": "no-store" } });
}

export default async (request, context) => {
  const url = new URL(request.url);
  let name = "";
  try {
    name = decodeURIComponent(url.pathname.split("/")[2] || "");
  } catch {
    return notFound();
  }

  const store = getStore({ name: STORE, consistency: "strong" });
  let slot;
  try {
    slot = await slotFor(store, name);
  } catch {
    return Response.json({ ok: false, error: "Could not read webhook names." }, { status: 500 });
  }
  if (!slot) return notFound();

  const bytes = new Uint8Array(await request.arrayBuffer());
  const { body, encoding, truncated } = readBody(bytes);
  const entry = {
    id: newKey(slot),
    slot,
    name,
    receivedAt: new Date().toISOString(),
    method: request.method,
    path: url.pathname,
    query: Object.fromEntries(url.searchParams),
    headers: Object.fromEntries(request.headers),
    ip: context?.ip || "",
    size: bytes.length,
    body,
    encoding,
    truncated
  };

  try {
    await store.setJSON(entry.id, entry);
  } catch {
    return Response.json({ ok: false, error: "Could not save the request." }, { status: 500 });
  }
  try {
    await prune(store, slot);
  } catch {
    // the next request to this slot prunes again
  }

  return Response.json({ ok: true, id: entry.id }, { headers: { "Cache-Control": "no-store" } });
};

export const config = {
  path: ["/webhook", "/webhook/*"]
};
