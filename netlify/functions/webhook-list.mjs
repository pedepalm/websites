/* Data for the /webhooks viewer. Requires the site login (site-login.js), never the demo login. */
import { createHash, timingSafeEqual } from "node:crypto";
import { getStore } from "@netlify/blobs";

const STORE = "webhooks";
const SLOTS_KEY = "slots";
const SLOT_COUNT = 10;
const NAME_PATTERN = /^[a-z0-9-]{1,40}$/;
const ID_PATTERN = /^slot\/([1-9]|10)\/\d{15}-[a-f0-9]{8}$/;
const NOTE_MAX = 2000;
const LOGIN_STORE = "site-login";
const LOGIN_COOKIE = "site_login";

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

function cookieValue(request, name) {
  const raw = request.headers.get("cookie") || "";
  for (const part of raw.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key !== name) continue;
    try {
      return decodeURIComponent(rest.join("="));
    } catch {
      return rest.join("=");
    }
  }
  return "";
}

function sameText(left, right) {
  const a = Buffer.from(String(left));
  const b = Buffer.from(String(right));
  return a.length === b.length && timingSafeEqual(a, b);
}

async function loggedIn(request) {
  const password = cleanSecret(process.env.LOGIN_PASSWORD);
  if (!password) return false;
  const token = cookieValue(request, LOGIN_COOKIE);
  if (!/^[a-f0-9]{64}$/.test(token)) return false;
  try {
    const stamp = await getStore(LOGIN_STORE).get(`session:${token}`);
    const expected = createHash("sha256").update(password).digest("hex");
    return typeof stamp === "string" && sameText(stamp, expected);
  } catch {
    return false;
  }
}

function json(status, payload) {
  return Response.json(payload, { status, headers: { "Cache-Control": "no-store" } });
}

async function readSlots(store) {
  const saved = await store.get(SLOTS_KEY, { type: "json" });
  const names = Array.isArray(saved) ? saved : [];
  return Array.from({ length: SLOT_COUNT }, (_, index) => (typeof names[index] === "string" ? names[index] : ""));
}

function slotNumber(value) {
  const slot = Number(value);
  return Number.isInteger(slot) && slot >= 1 && slot <= SLOT_COUNT ? slot : 0;
}

async function slotKeys(store, slot) {
  const { blobs } = await store.list({ prefix: `slot/${slot}/` });
  return blobs.map((blob) => blob.key).sort().reverse();
}

async function rename(store, request) {
  const body = await request.json().catch(() => ({}));
  const slot = slotNumber(body && body.slot);
  if (!slot) return json(400, { error: "Pick a slot from 1 to 10." });
  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (name && !NAME_PATTERN.test(name)) {
    return json(400, { error: "Names can only use lowercase letters, numbers, and dashes, up to 40 characters." });
  }
  const slots = await readSlots(store);
  if (name && slots.some((existing, index) => existing === name && index !== slot - 1)) {
    return json(409, { error: `"${name}" is already used by another slot.` });
  }
  slots[slot - 1] = name;
  await store.setJSON(SLOTS_KEY, slots);
  return json(200, { ok: true, slots });
}

async function saveNote(store, request) {
  const body = await request.json().catch(() => ({}));
  const id = body && typeof body.id === "string" ? body.id : "";
  if (!ID_PATTERN.test(id)) return json(400, { error: "Unknown request id." });
  if (body.note != null && typeof body.note !== "string") return json(400, { error: "The note must be text." });
  const note = (body.note || "").trim();
  if (note.length > NOTE_MAX) return json(400, { error: `Notes can be up to ${NOTE_MAX} characters.` });
  const entry = await store.get(id, { type: "json" });
  // Not 404: Netlify treats a function 404 as "fall through to static files", which answers PUT with a bare 405.
  if (!entry) return json(410, { error: "This request is no longer stored." });
  if (note) entry.note = note;
  else delete entry.note;
  await store.setJSON(id, entry);
  return json(200, { ok: true, id, note });
}

async function deleteOne(store, id) {
  if (!ID_PATTERN.test(id)) return json(400, { error: "Unknown request id." });
  const entry = await store.get(id, { type: "json" });
  if (!entry) return json(410, { error: "This request is no longer stored." });
  await store.delete(id);
  return json(200, { ok: true, id });
}

export default async (request) => {
  if (!(await loggedIn(request))) return json(401, { error: "Login required." });

  const store = getStore({ name: STORE, consistency: "strong" });
  const url = new URL(request.url);

  if (request.method === "POST") return rename(store, request);
  if (request.method === "PUT") return saveNote(store, request);
  if (request.method === "DELETE" && url.searchParams.has("id")) return deleteOne(store, url.searchParams.get("id") || "");

  const slot = slotNumber(url.searchParams.get("slot"));
  if (!slot) return json(400, { error: "Pick a slot from 1 to 10." });

  if (request.method === "DELETE") {
    const keys = await slotKeys(store, slot);
    await Promise.all(keys.map((key) => store.delete(key)));
    return json(200, { ok: true, slot, slots: await readSlots(store), keys: [], items: [] });
  }
  if (request.method !== "GET") return json(405, { error: "Method not allowed" });

  const keys = await slotKeys(store, slot);
  const after = url.searchParams.get("after") || "";
  const fresh = keys.filter((key) => key > after);
  const items = (await Promise.all(fresh.map((key) => store.get(key, { type: "json" })))).filter(Boolean);
  return json(200, { slot, slots: await readSlots(store), keys, items });
};

export const config = {
  path: "/webhooks/api"
};
