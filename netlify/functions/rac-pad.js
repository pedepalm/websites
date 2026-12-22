/* RACPad agreement board and public product prices. The Airtable token stays on the server. */
const { demoConfig } = require("../lib/airtable-demos");
const { racAllowed, siteLoggedIn, blobStore, withTimeout } = require("../lib/login");

const BACKUPS = { backup1: require("../lib/rac-backup1.json") };
const BACKUP_TABLES = { customer: "customers", agreements: "agreements", storeInventory: "inventory" };
const BACKUP_KEYS = { customer: ["customerId"], agreements: ["agreementNumber", "pid"], storeInventory: ["pid", "storeId"] };
// Save Backup keeps one dataset in Netlify Blobs; backup1 in the repo is the fallback when none is saved.
const BACKUP_STORE = "rac-demo";
const BACKUP_KEY = "backup-latest";
// Demo Ready empties these so they can fill in live during the demo.
const DEMO_CLEAR = { customer: ["AiTranscript", "AiSummary", "websiteNav"] };
// Airtable formula columns return plain values, so they can't be detected as read-only from the data.
const COMPUTED_FIELDS = ["baseRTOcostWeek", "baseLTOcostWeek"];
// Columns deleted from Airtable that older saved backups still list; writing them fails the whole batch.
const REMOVED_FIELDS = { agreements: ["pastDue", "pastDueBalance"] };
// Airtable omits empty fields, so a column that is blank everywhere would otherwise be missing from the backup.
const KNOWN_FIELDS = { customer: ["optIn", "abcUserId"] };
const DEMO_TIME_ZONE = "America/Chicago";
const DEMO_PHONE_MODES = {
  extension: { "11111": "+19723428062", "22222": "+19725551212" },
  pastDue: { "11111": "+19725551212", "22222": "+19723428062" }
};
const DAY = 86400000;

const AGREEMENT = /^[A-Za-z0-9-]{1,40}$/;
const MODEL = /^[A-Za-z0-9]{3,40}$/;
const RECORD = /^rec[A-Za-z0-9]{14}$/;
const OFFSET = /^[A-Za-z0-9+/_.-]{1,200}$/;

const CUSTOMER_ALIASES = {
  first: ["first", "firstname", "firstName"],
  last: ["last", "lastname", "lastName"],
  address: ["address", "street", "streetaddress"],
  city: ["city"],
  state: ["state"],
  zip: ["zip", "zipcode", "postalcode"],
  phone: ["phone", "phonenumber", "mobile"],
  language: ["languagepreference", "preferredlanguage", "language"],
  transcript: ["aitranscript", "transcript"],
  summary: ["aisummary", "transcriptsummary", "summary", "transcript summary"],
  rangeLow: ["rangelow", "rangelowmonthly", "spendingrangelow"],
  rangeHigh: ["rangehigh", "rangehighmonthly", "spendingrangehigh"],
  websiteNav: ["websitenav", "website nav"],
  customerId: ["customerid", "customer id"],
  agreement1: ["agreementnumber1", "agreement1"],
  agreement2: ["agreementnumber2", "agreement2"],
  pastBalance1: ["agree1pastbalance", "agreement1pastbalance"],
  pastBalance2: ["agree2pastbalance", "agreement2pastbalance"]
};

const LINE_ALIASES = {
  agreement: ["agreementnumber", "agreement", "agreementno", "agreement id"],
  agreementStart: ["agreementstartdate", "agreement start date"],
  store: ["storeid", "store", "storedid"],
  phone: ["phone", "phonenumber", "mobile"],
  customer: ["customer", "customerid"],
  pid: ["pid", "productid", "product"],
  model: ["modelnumber", "model", "modelno"],
  deliveryStatus: ["deliverystatus", "delivery status", "status"],
  deliveryDate: ["deliverydate", "delivery date"],
  deliveryTime: ["deliverytime", "time", "delivery time"],
  returned: ["returned"],
  totalCost: ["totalcost", "total cost"],
  balance: ["balance"],
  rate: ["rate"],
  schedule: ["paymentschedule", "payment schedule"],
  term: ["term", "paymentterm", "payment term"],
  nextAmount: ["nextpaymentamt", "nextpaymentamount", "next payment amount", "nextpayment"],
  nextDate: ["nextpaymentdate", "next payment date"],
  extension: ["paymentextension", "payment extension", "extended"]
};

const INVENTORY_ALIASES = {
  pid: ["pid", "productid", "product"],
  model: ["modelnumber", "model", "modelno"],
  short: ["productdescriptionshort"],
  store: ["storeid", "store", "storedid"],
  qty: ["qty", "quantity", "count", "onhand", "inventory"],
  rentToOwn: ["basertocost", "rtocost", "renttoown"],
  leaseToOwn: ["baseltocost", "ltocost", "leasetoown"]
};

const CUSTOMER_LIMITS = {
  first: 80,
  last: 80,
  address: 160,
  city: 80,
  state: 40,
  zip: 12,
  phone: 40,
  language: 40,
  summary: 4000
};

// languagePreference is a single select; only existing choices may be written so the schema never changes.
const LANGUAGES = ["english", "spanish", "french", "german", "hindi"];

function json(statusCode, payload) {
  return {
    statusCode,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
    body: JSON.stringify(payload)
  };
}

function norm(value) {
  return String(value || "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

function pickKey(keys, aliases) {
  const wanted = new Set(aliases.map(norm));
  return keys.find((key) => wanted.has(norm(key))) || "";
}

function keysOf(records) {
  const keys = new Set();
  records.forEach((record) => {
    Object.keys(record.fields || {}).forEach((key) => keys.add(key));
  });
  return [...keys];
}

function plain(value, limit) {
  if (value == null || value === "") return "";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (Array.isArray(value)) return plain(value[0], limit);
  if (typeof value === "object") return plain(value.name || value.text || "", limit);
  return String(value).replace(/[\u0000-\u001F]/g, "").trim().slice(0, limit);
}

const MULTILINE = new Set(["transcript", "summary"]);

function multiline(value, limit) {
  if (value == null || value === "") return "";
  if (Array.isArray(value)) return multiline(value[0], limit);
  if (typeof value === "object") return multiline(value.name || value.text || "", limit);
  return String(value).replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000B-\u001F]/g, "").trim().slice(0, limit);
}

function numberOf(value) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && /^-?\d+(\.\d+)?$/.test(value.trim())) return Number(value.trim());
  return null;
}

function field(fields, key) {
  if (!key) return undefined;
  return fields ? fields[key] : undefined;
}

function requestBody(event) {
  if (event.body == null) return null;
  const text = event.isBase64Encoded
    ? Buffer.from(event.body, "base64").toString("utf8")
    : event.body;
  try {
    const data = JSON.parse(text || "{}");
    return data && typeof data === "object" && !Array.isArray(data) ? data : null;
  } catch {
    return null;
  }
}

// Reads give up quickly and retry once so a stalled Airtable call can't use up the 10-second function limit.
const READ_TIMEOUT_MS = 3500;
const WRITE_TIMEOUT_MS = 8000;

async function airtable(token, url, options = {}, attempt = 0) {
  const method = options.method || "GET";
  let response;
  try {
    response = await fetch(url, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
        ...(options.body ? { "Content-Type": "application/json" } : {})
      },
      body: options.body ? JSON.stringify(options.body) : undefined,
      signal: AbortSignal.timeout(method === "GET" ? READ_TIMEOUT_MS : WRITE_TIMEOUT_MS)
    });
  } catch (error) {
    if (method === "GET" && attempt < 1) return airtable(token, url, options, attempt + 1);
    console.error("rac-pad airtable", method, "no response", (error && error.message) || "");
    return { ok: false, data: null };
  }
  if (method === "GET" && response.status >= 500 && attempt < 1) {
    return airtable(token, url, options, attempt + 1);
  }
  if (response.status === 429 && attempt < 1) {
    await new Promise((resolve) => setTimeout(resolve, 1200));
    return airtable(token, url, options, attempt + 1);
  }
  const text = await response.text().catch(() => "");
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!response.ok) {
    const error = data && data.error;
    console.error("rac-pad airtable", options.method || "GET", response.status, (error && (error.type || error)) || "");
  }
  return { ok: response.ok, data };
}

async function listAll(token, base, table) {
  const records = [];
  let offset = "";
  const root = `https://api.airtable.com/v0/${encodeURIComponent(base)}/${encodeURIComponent(table)}`;
  for (let page = 0; page < 20; page += 1) {
    const params = new URLSearchParams();
    params.set("pageSize", "100");
    if (offset) params.set("offset", offset);
    const result = await airtable(token, `${root}?${params.toString()}`);
    if (!result.ok || !result.data) return { ok: false, records: [] };
    const batch = Array.isArray(result.data.records) ? result.data.records : [];
    batch.forEach((record) => {
      if (record && RECORD.test(record.id) && record.fields && typeof record.fields === "object") {
        records.push({ id: record.id, fields: record.fields });
      }
    });
    const next = typeof result.data.offset === "string" ? result.data.offset : "";
    if (!next || !OFFSET.test(next)) break;
    offset = next;
  }
  return { ok: true, records };
}

function mapKeys(records, aliases) {
  const keys = keysOf(records);
  const mapped = {};
  Object.entries(aliases).forEach(([name, choices]) => {
    mapped[name] = pickKey(keys, choices);
  });
  return mapped;
}

function sameText(left, right) {
  return norm(left) === norm(right) && norm(left) !== "";
}

function phoneDigits(value) {
  return String(value || "").replace(/\D/g, "");
}

function customerById(records, keys, customerId) {
  return records.find((row) => sameText(plain(field(row.fields, keys.customerId), 40), customerId)) || null;
}

function demoPhoneMode(records, keys) {
  if (!keys.customerId || !keys.phone) return "";
  const phones = {};
  for (const customerId of ["11111", "22222"]) {
    const row = customerById(records, keys, customerId);
    if (!row) return "";
    phones[customerId] = phoneDigits(plain(field(row.fields, keys.phone), 40));
  }
  const match = Object.entries(DEMO_PHONE_MODES).find(([, assignment]) => (
    Object.entries(assignment).every(([customerId, phone]) => phones[customerId] === phoneDigits(phone))
  ));
  return match ? match[0] : "";
}

async function applyDemoPhones(config, mode) {
  const assignment = DEMO_PHONE_MODES[mode];
  if (!assignment) return { ok: false, status: 400, error: "Choose a demo." };
  const customers = await listAll(config.token, config.base, config.tables.customers);
  if (!customers.ok) return { ok: false, status: 502, error: "Could not load the customers." };
  const keys = mapKeys(customers.records, CUSTOMER_ALIASES);
  if (!keys.customerId || !keys.phone) return { ok: false, status: 502, error: "Could not find the phone field." };
  const rows = {};
  for (const customerId of Object.keys(assignment)) {
    const row = customerById(customers.records, keys, customerId);
    if (!row || !RECORD.test(row.id)) return { ok: false, status: 404, error: "Customer " + customerId + " was not found." };
    rows[customerId] = row;
  }
  for (const [customerId, phone] of Object.entries(assignment)) {
    const current = plain(field(rows[customerId].fields, keys.phone), 40);
    if (phoneDigits(current) === phoneDigits(phone)) continue;
    const written = await patchRecord(config.token, config.base, config.tables.customers, rows[customerId].id, { [keys.phone]: phone });
    if (!written.ok) return { ok: false, status: 502, error: "Could not move the demo phone." };
  }
  return { ok: true, mode };
}

function delivered(status) {
  const text = norm(status);
  if (!text || text.includes("notdelivered") || text.includes("undelivered")) return false;
  return text.includes("delivered");
}

function moneyNumber(value) {
  const number = numberOf(value);
  if (number != null) return number;
  const match = String(value || "").replace(/,/g, "").match(/-?\d+(\.\d+)?/);
  return match ? Number(match[0]) : null;
}

function inventoryCount(rows, keys, model, store) {
  let count = 0;
  let sawQty = false;
  rows.forEach((row) => {
    const rowModel = plain(field(row.fields, keys.model), 40);
    const rowStore = plain(field(row.fields, keys.store), 40);
    if (!sameText(rowModel, model)) return;
    if (store && rowStore && !sameText(rowStore, store)) return;
    const qty = numberOf(field(row.fields, keys.qty));
    if (qty != null) {
      sawQty = true;
      count += qty;
    } else {
      count += 1;
    }
  });
  return sawQty || count ? count : 0;
}

function priceFor(rows, keys, model) {
  const row = rows.find((item) => sameText(plain(field(item.fields, keys.model), 40), model));
  if (!row) return { rentToOwn: null, leaseToOwn: null };
  return {
    rentToOwn: moneyNumber(field(row.fields, keys.rentToOwn)),
    leaseToOwn: moneyNumber(field(row.fields, keys.leaseToOwn))
  };
}

function modelsFrom(value) {
  const chunks = [];
  const visit = (item) => {
    if (Array.isArray(item)) {
      item.forEach(visit);
      return;
    }
    String(item || "").split(/[^A-Za-z0-9]+/).forEach((part) => {
      if (MODEL.test(part)) chunks.push(part);
    });
  };
  visit(value);
  return [...new Set(chunks)];
}

function modelLinks(ids, inventory, inventoryKeys) {
  return ids.map((id) => {
    const row = inventory.find((item) => sameText(plain(field(item.fields, inventoryKeys.pid), 40), id))
      || inventory.find((item) => sameText(plain(field(item.fields, inventoryKeys.model), 40), id));
    const model = row ? plain(field(row.fields, inventoryKeys.model), 40) : "";
    return {
      pid: id,
      model,
      label: model || id,
      url: MODEL.test(model) ? `/rac/${encodeURIComponent(model)}/` : ""
    };
  });
}

function customerAgreements(customer, customerKeys) {
  if (!customer) return [];
  return [customerKeys.agreement1, customerKeys.agreement2]
    .map((key) => plain(field(customer.fields, key), 40))
    .filter(Boolean);
}

function customerMatch(customers, customerKeys, line, lineKeys) {
  const phone = plain(field(line.fields, lineKeys.phone), 40);
  const agreement = plain(field(line.fields, lineKeys.agreement), 40);
  const link = field(line.fields, lineKeys.customer);
  const linkId = Array.isArray(link) ? link.find((item) => RECORD.test(item)) : "";
  const customerId = linkId ? "" : plain(link, 40);
  return customers.find((row) => linkId && row.id === linkId)
    || customers.find((row) => customerId && sameText(plain(field(row.fields, customerKeys.customerId), 40), customerId))
    || customers.find((row) => agreement && customerAgreements(row, customerKeys).some((number) => sameText(number, agreement)))
    || customers.find((row) => phone && sameText(plain(field(row.fields, customerKeys.phone), 40), phone))
    || null;
}

function inventoryRow(rows, keys, pid, store) {
  if (!pid || !keys.pid) return { any: null, stocked: null };
  const same = rows.filter((row) => sameText(plain(field(row.fields, keys.pid), 40), pid));
  const stocked = same.find((row) => {
    const rowStore = plain(field(row.fields, keys.store), 40);
    return !store || !rowStore || sameText(rowStore, store);
  }) || null;
  return { any: stocked || same[0] || null, stocked };
}

function lineView(row, keys, inventory, inventoryKeys, store) {
  const pid = plain(field(row.fields, keys.pid), 40);
  const found = inventoryRow(inventory, inventoryKeys, pid, store);
  const model = plain(field(row.fields, keys.model), 40)
    || (found.any ? plain(field(found.any.fields, inventoryKeys.model), 40) : "");
  const shortDescription = found.any ? plain(field(found.any.fields, inventoryKeys.short), 80) : "";
  let count = 0;
  if (found.stocked) {
    const qty = numberOf(field(found.stocked.fields, inventoryKeys.qty));
    count = qty != null ? qty : 1;
  } else if (model) {
    count = inventoryCount(inventory, inventoryKeys, model, store);
  }
  const status = plain(field(row.fields, keys.deliveryStatus), 80);
  const extension = field(row.fields, keys.extension);
  return {
    recordId: row.id,
    pid,
    model,
    short: shortDescription,
    deliveryStatus: status,
    deliveryDate: plain(field(row.fields, keys.deliveryDate), 40),
    deliveryTime: delivered(status) ? "" : plain(field(row.fields, keys.deliveryTime), 40),
    returned: field(row.fields, keys.returned) === true || norm(field(row.fields, keys.returned)) === "yes" || norm(field(row.fields, keys.returned)) === "true",
    inventory: count,
    totalCost: moneyNumber(field(row.fields, keys.totalCost)),
    balance: moneyNumber(field(row.fields, keys.balance)),
    rate: plain(field(row.fields, keys.rate), 40),
    schedule: plain(field(row.fields, keys.schedule), 40),
    term: plain(field(row.fields, keys.term), 40),
    nextAmount: moneyNumber(field(row.fields, keys.nextAmount)),
    nextDate: plain(field(row.fields, keys.nextDate), 40),
    extended: extension === true || norm(extension) === "yes" || norm(extension) === "true"
  };
}

function boardPayload(agreement, customers, customerKeys, lines, lineKeys, inventory, inventoryKeys) {
  const matches = lines.filter((row) => sameText(plain(field(row.fields, lineKeys.agreement), 40), agreement));
  if (!matches.length) return null;
  const first = matches[0];
  const store = plain(field(first.fields, lineKeys.store), 40);
  const customer = customerMatch(customers, customerKeys, first, lineKeys);
  const customerFields = customer ? customer.fields : first.fields;
  const customerKeySource = customer ? customerKeys : {
    first: lineKeys.first || "",
    last: lineKeys.last || "",
    address: lineKeys.address || "",
    city: lineKeys.city || "",
    state: lineKeys.state || "",
    zip: lineKeys.zip || "",
    phone: lineKeys.phone || "",
    language: lineKeys.language || "",
    transcript: lineKeys.transcript || "",
    summary: lineKeys.summary || "",
    rangeLow: lineKeys.rangeLow || "",
    rangeHigh: lineKeys.rangeHigh || "",
    websiteNav: lineKeys.websiteNav || ""
  };
  const read = (name, limit) => {
    const clean = MULTILINE.has(name) ? multiline : plain;
    const fromCustomer = clean(field(customerFields, customerKeySource[name]), limit);
    if (fromCustomer) return fromCustomer;
    return clean(field(first.fields, lineKeys[name]), limit);
  };
  const viewed = modelsFrom(field(customerFields, customerKeySource.websiteNav)).length
    ? modelsFrom(field(customerFields, customerKeySource.websiteNav))
    : modelsFrom(field(first.fields, lineKeys.websiteNav));
  const pastBalanceKey = !customer ? ""
    : sameText(plain(field(customer.fields, customerKeys.agreement1), 40), agreement) ? customerKeys.pastBalance1
      : sameText(plain(field(customer.fields, customerKeys.agreement2), 40), agreement) ? customerKeys.pastBalance2
        : "";
  const pastDueTotal = pastBalanceKey ? moneyNumber(field(customer.fields, pastBalanceKey)) : null;
  const pastBalances = customer
    ? [customerKeys.pastBalance1, customerKeys.pastBalance2].map((key) => moneyNumber(field(customer.fields, key))).filter((value) => value != null)
    : [];
  const pastDueAggregate = pastBalances.length ? Math.round(pastBalances.reduce((sum, value) => sum + value, 0) * 100) / 100 : null;
  const phone = read("phone", 40);
  const agreementNumbers = new Set(customerAgreements(customer, customerKeys).filter((number) => !sameText(number, agreement)));
  lines.forEach((row) => {
    const rowPhone = plain(field(row.fields, lineKeys.phone), 40);
    const rowCustomer = customerMatch(customers, customerKeys, row, lineKeys);
    const sameCustomer = (customer && rowCustomer && rowCustomer.id === customer.id)
      || (phone && rowPhone && sameText(rowPhone, phone));
    const number = plain(field(row.fields, lineKeys.agreement), 40);
    if (sameCustomer && number && !sameText(number, agreement)) agreementNumbers.add(number);
  });
  const agreementStartDate = matches
    .map((row) => plain(field(row.fields, lineKeys.agreementStart), 40))
    .find(Boolean) || "";
  return {
    agreement,
    agreementStartDate,
    store,
    customerId: customer ? customer.id : "",
    customer: {
      phone,
      first: read("first", 80),
      last: read("last", 80),
      address: read("address", 160),
      city: read("city", 80),
      state: read("state", 40),
      zip: read("zip", 12),
      language: read("language", 40),
      transcript: read("transcript", 8000),
      summary: read("summary", 4000),
      rangeLow: read("rangeLow", 40),
      rangeHigh: read("rangeHigh", 40),
      pastDueTotal,
      pastDueAggregate,
      models: modelLinks(viewed, inventory, inventoryKeys)
    },
    otherAgreements: [...agreementNumbers].sort(),
    languages: LANGUAGES,
    lines: matches.map((row) => lineView(row, lineKeys, inventory, inventoryKeys, store))
  };
}

function learnLineKeys(records) {
  const keys = mapKeys(records, LINE_ALIASES);
  const customerKeys = mapKeys(records, CUSTOMER_ALIASES);
  return { ...keys, ...customerKeys, agreement: keys.agreement, store: keys.store, phone: keys.phone || customerKeys.phone };
}

function cleanCustomer(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const cleaned = {};
  Object.keys(CUSTOMER_LIMITS).forEach((name) => {
    if (!Object.prototype.hasOwnProperty.call(input, name)) return;
    cleaned[name] = (MULTILINE.has(name) ? multiline : plain)(input[name], CUSTOMER_LIMITS[name]);
  });
  return cleaned;
}

function returnedWrite(current, yes) {
  if (typeof current === "boolean") return yes;
  if (typeof current === "number") return yes ? 1 : 0;
  const text = String(current ?? "");
  if (text === "" || /^yes$/i.test(text) || /^no$/i.test(text)) return yes ? "Yes" : "No";
  return yes ? "true" : "false";
}

async function patchRecord(token, base, table, id, fields) {
  const url = `https://api.airtable.com/v0/${encodeURIComponent(base)}/${encodeURIComponent(table)}/${id}`;
  return airtable(token, url, { method: "PATCH", body: { fields } });
}

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function unknownField(data) {
  const error = data && data.error;
  if (!error || error.type !== "UNKNOWN_FIELD_NAME") return "";
  const match = String(error.message || "").match(/"([^"]+)"/);
  return match ? match[1] : "";
}

// A column deleted in Airtable after the backup was taken is dropped and the batch retried.
async function writeBatches(config, table, method, records) {
  const url = `https://api.airtable.com/v0/${encodeURIComponent(config.base)}/${encodeURIComponent(table)}`;
  const unknown = new Set();
  for (let start = 0; start < records.length; start += 10) {
    const batch = records.slice(start, start + 10);
    for (;;) {
      const body = batch.map((record) => ({
        ...record,
        fields: Object.fromEntries(Object.entries(record.fields).filter(([key]) => !unknown.has(key)))
      }));
      const written = await airtable(config.token, url, { method, body: { records: body } });
      if (written.ok) break;
      const missing = unknownField(written.data);
      if (!missing || unknown.has(missing)) return false;
      console.warn("rac-pad skipping deleted column", missing);
      unknown.add(missing);
    }
    await pause(250);
  }
  return true;
}

function dayNumber(date) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
    timeZone: DEMO_TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit"
  }).formatToParts(date).map((part) => [part.type, part.value]));
  return Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day)) / DAY;
}

function shiftDate(value, days) {
  if (typeof value !== "string") return value;
  const pad = (number) => String(number).padStart(2, "0");
  let match = value.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (match) {
    const date = new Date(Date.UTC(Number(match[3]), Number(match[1]) - 1, Number(match[2])) + days * DAY);
    return `${pad(date.getUTCMonth() + 1)}/${pad(date.getUTCDate())}/${date.getUTCFullYear()}`;
  }
  match = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (match) {
    const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) + days * DAY);
    return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
  }
  return value;
}

function validSnapshot(snapshot, config) {
  return Boolean(snapshot && snapshot.base === config.base && snapshot.takenAt && snapshot.tables
    && Object.keys(BACKUP_TABLES).every((name) => snapshot.tables[name] && Array.isArray(snapshot.tables[name].records)));
}

async function savedBackup(event, config) {
  const store = blobStore(event, BACKUP_STORE);
  if (!store) return null;
  try {
    const snapshot = await withTimeout(store.get(BACKUP_KEY, { type: "json" }), 4000);
    return validSnapshot(snapshot, config) ? snapshot : null;
  } catch {
    return null;
  }
}

async function activeBackup(event, config) {
  return (await savedBackup(event, config)) || BACKUPS.backup1;
}

function backupInfo(snapshot) {
  return { name: snapshot.name, takenAt: snapshot.takenAt, saved: snapshot.name !== "backup1" };
}

function emptyValue(value) {
  return value == null || value === "" || (Array.isArray(value) && !value.length);
}

async function takeBackup(config) {
  const tables = {};
  for (const [name, configKey] of Object.entries(BACKUP_TABLES)) {
    const table = config.tables[configKey];
    const loaded = await listAll(config.token, config.base, table);
    if (!loaded.ok) return { ok: false };
    await pause(250);
    const fields = new Set(KNOWN_FIELDS[name] || []);
    const nonWritable = new Set([...(BACKUPS.backup1.tables[name].nonWritable || []), ...COMPUTED_FIELDS]);
    loaded.records.forEach((record) => Object.entries(record.fields).forEach(([key, value]) => {
      fields.add(key);
      const objects = Array.isArray(value) ? value.some((item) => item && typeof item === "object") : value && typeof value === "object";
      if (objects) nonWritable.add(key);
    }));
    tables[name] = {
      id: table,
      fields: [...fields].sort(),
      nonWritable: [...nonWritable].filter((key) => fields.has(key)).sort(),
      records: loaded.records.map((record) => ({ id: record.id, fields: record.fields }))
    };
  }
  const missingDemoData = tables.customer.records.some((record) => DEMO_CLEAR.customer.some((key) => emptyValue(record.fields[key])));
  return { ok: true, missingDemoData, snapshot: { name: "saved", base: config.base, takenAt: new Date().toISOString(), tables } };
}

function demoReadyTransform(snapshot) {
  const days = dayNumber(new Date()) - dayNumber(new Date(snapshot.takenAt));
  const transform = (name, fields) => {
    Object.keys(fields).forEach((key) => {
      fields[key] = shiftDate(fields[key], days);
    });
    (DEMO_CLEAR[name] || []).forEach((key) => {
      fields[key] = null;
    });
  };
  return { days, transform };
}

async function moveLiveDates(config, snapshot, days) {
  let moved = 0;
  for (const [name, saved] of Object.entries(snapshot.tables)) {
    const skip = new Set([...(saved.nonWritable || []), ...COMPUTED_FIELDS, ...(REMOVED_FIELDS[name] || [])]);
    const updates = [];
    saved.records.forEach((record) => {
      const changed = {};
      Object.entries(record.fields).forEach(([key, value]) => {
        if (skip.has(key)) return;
        const next = shiftDate(value, days);
        if (next !== value) changed[key] = next;
      });
      if (!Object.keys(changed).length) return;
      updates.push({ id: record.id, fields: changed });
      Object.assign(record.fields, changed);
    });
    if (!(await writeBatches(config, config.tables[BACKUP_TABLES[name]], "PATCH", updates))) return { ok: false };
    moved += updates.length;
  }
  return { ok: true, moved };
}

async function restoreBackup(config, snapshot, transform) {
  if (!snapshot || snapshot.base !== config.base) return { ok: false };
  const report = {};
  for (const [name, saved] of Object.entries(snapshot.tables)) {
    const table = config.tables[BACKUP_TABLES[name]];
    if (!table) return { ok: false };
    const current = await listAll(config.token, config.base, table);
    if (!current.ok) return { ok: false };
    await pause(250);
    const skip = new Set([...(saved.nonWritable || []), ...COMPUTED_FIELDS, ...(REMOVED_FIELDS[name] || [])]);
    const writable = saved.fields.filter((key) => !skip.has(key));
    const savedIds = new Set(saved.records.map((record) => record.id));
    const byId = new Map(current.records.map((record) => [record.id, record]));
    const keyOf = (fields) => (BACKUP_KEYS[name] || []).map((key) => norm(fields[key])).join("|");
    const strays = current.records.filter((record) => !savedIds.has(record.id));
    const updates = [];
    const creates = [];
    saved.records.forEach((record) => {
      const fields = {};
      writable.forEach((key) => {
        fields[key] = Object.prototype.hasOwnProperty.call(record.fields, key) ? record.fields[key] : null;
      });
      if (transform) transform(name, fields);
      let live = byId.get(record.id);
      if (!live && keyOf(record.fields).replace(/\|/g, "")) {
        const index = strays.findIndex((stray) => keyOf(stray.fields) === keyOf(record.fields));
        if (index !== -1) live = strays.splice(index, 1)[0];
      }
      if (!live) {
        creates.push({ fields: Object.fromEntries(Object.entries(fields).filter(([, value]) => value != null)) });
        return;
      }
      const changed = Object.fromEntries(Object.entries(fields).filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(live.fields[key] ?? null)));
      if (Object.keys(changed).length) updates.push({ id: live.id, fields: changed });
    });
    if (!(await writeBatches(config, table, "PATCH", updates))) return { ok: false };
    if (!(await writeBatches(config, table, "POST", creates))) return { ok: false };
    report[name] = {
      updated: updates.length,
      unchanged: saved.records.length - updates.length - creates.length,
      recreated: creates.length,
      leftAlone: strays.length
    };
  }
  return { ok: true, report };
}

exports.handler = async (event) => {
  try {
    if (event.httpMethod === "OPTIONS") return { statusCode: 204, headers: { "Cache-Control": "no-store" } };
    const config = demoConfig("rac");
    if (!config || !config.configured) return json(503, { error: "RACPad is not available." });

    const query = event.queryStringParameters || {};
    const model = String(query.model || "").trim();
    if (event.httpMethod === "GET" && model) {
      if (!MODEL.test(model)) return json(400, { error: "Unknown model." });
      const inventory = await listAll(config.token, config.base, config.tables.inventory);
      if (!inventory.ok) return json(502, { error: "Could not load the price." });
      const keys = mapKeys(inventory.records, INVENTORY_ALIASES);
      const price = priceFor(inventory.records, keys, model);
      return json(200, { model, rentToOwn: price.rentToOwn, leaseToOwn: price.leaseToOwn });
    }

    let allowed = false;
    try {
      allowed = await racAllowed(event);
    } catch {
      allowed = false;
    }
    if (!allowed) return json(401, { error: "Login required." });

    const agreementQuery = String(query.agreement || "").trim();
    if (event.httpMethod === "GET" && query.backup === "info") {
      return json(200, { ok: true, ...backupInfo(await activeBackup(event, config)) });
    }
    if (event.httpMethod === "GET" && query.demoPhones === "1") {
      const customers = await listAll(config.token, config.base, config.tables.customers);
      if (!customers.ok) return json(502, { error: "Could not load the customers." });
      const keys = mapKeys(customers.records, CUSTOMER_ALIASES);
      return json(200, { ok: true, mode: demoPhoneMode(customers.records, keys) });
    }
    if (event.httpMethod === "GET" && query.list === "agreements") {
      const listed = await listAgreements(config);
      if (!listed.ok) return json(502, { error: "Could not load the agreements." });
      return json(200, { agreements: listed.agreements });
    }
    if (event.httpMethod === "GET") {
      if (!AGREEMENT.test(agreementQuery)) return json(400, { error: "Enter an agreement number." });
      const loaded = await loadBoard(config, agreementQuery);
      if (!loaded.ok) return json(502, { error: "Could not load the agreement." });
      if (!loaded.board) return json(404, { error: "That agreement was not found." });
      return json(200, loaded.board);
    }

    if (event.httpMethod !== "POST") return json(405, { error: "Method not allowed" });
    const body = requestBody(event);
    if (!body) return json(400, { error: "Invalid JSON." });
    if (body.action === "restore" || body.action === "demoReady") {
      const backupName = String(body.backup || "latest");
      if (backupName !== "latest" && !Object.prototype.hasOwnProperty.call(BACKUPS, backupName)) {
        return json(400, { error: "That backup was not found." });
      }
      const snapshot = backupName === "latest" ? await activeBackup(event, config) : BACKUPS[backupName];
      if (body.action === "restore") {
        const restored = await restoreBackup(config, snapshot);
        if (!restored.ok) return json(502, { error: "Could not restore the demo data." });
        return json(200, { ok: true, backup: backupInfo(snapshot), report: restored.report });
      }
      const { days, transform } = demoReadyTransform(snapshot);
      const ready = await restoreBackup(config, snapshot, transform);
      if (!ready.ok) return json(502, { error: "Could not get the demo ready." });
      return json(200, { ok: true, backup: backupInfo(snapshot), days, report: ready.report });
    }
    if (body.action === "demoPhones") {
      if (!(await siteLoggedIn(event))) return json(403, { admin: false, error: "You have to be an admin to do that." });
      const mode = body.mode === "extension" || body.mode === "pastDue" ? body.mode : "";
      const moved = await applyDemoPhones(config, mode);
      if (!moved.ok) return json(moved.status || 502, { error: moved.error || "Could not move the demo phone." });
      return json(200, { ok: true, mode: moved.mode });
    }
    if (body.action === "saveBackup" || body.action === "updateBackup") {
      // Only a site_login session stamped with LOGIN_PASSWORD may write the backup.
      if (!(await siteLoggedIn(event))) return json(403, { admin: false, error: "You have to be an admin to do that." });
      const store = blobStore(event, BACKUP_STORE);
      if (!store) return json(503, { error: "Backups are not available." });
      const days = body.action === "updateBackup"
        ? dayNumber(new Date()) - dayNumber(new Date((await activeBackup(event, config)).takenAt))
        : 0;
      const taken = await takeBackup(config);
      if (!taken.ok) return json(502, { error: "Could not read the demo data." });
      if (taken.missingDemoData && body.force !== true) {
        return json(409, {
          needsConfirm: true,
          error: "Some customers have no transcript, summary or models viewed, so this looks like demo-ready data."
        });
      }
      let moved = 0;
      if (days) {
        const shifted = await moveLiveDates(config, taken.snapshot, days);
        if (!shifted.ok) return json(502, { error: "Could not move the dates." });
        moved = shifted.moved;
      }
      await withTimeout(store.setJSON(BACKUP_KEY, taken.snapshot), 6000);
      return json(200, { ok: true, backup: backupInfo(taken.snapshot), days, moved });
    }
    const agreement = String(body.agreement || "").trim();
    if (!AGREEMENT.test(agreement)) return json(400, { error: "Enter an agreement number." });
    const loaded = await loadBoard(config, agreement, false);
    if (!loaded.ok) return json(502, { error: "Could not save." });
    if (!loaded.board) return json(404, { error: "That agreement was not found." });

    if (Object.prototype.hasOwnProperty.call(body, "returned")) {
      const recordId = String(body.recordId || "");
      if (!RECORD.test(recordId)) return json(400, { error: "That product was not found." });
      const line = loaded.lines.find((row) => row.id === recordId);
      if (!line) return json(404, { error: "That product was not found." });
      const key = loaded.lineKeys.returned;
      if (!key) return json(400, { error: "Returned cannot be saved." });
      const yes = body.returned === true || norm(body.returned) === "yes" || norm(body.returned) === "true";
      const sample = loaded.lines.map((row) => field(row.fields, key)).find((value) => value != null && value !== "");
      const current = field(line.fields, key);
      const written = await patchRecord(config.token, config.base, config.tables.agreements, recordId, {
        [key]: returnedWrite(current == null || current === "" ? sample : current, yes)
      });
      if (!written.ok) return json(502, { error: "Could not save." });
      return json(200, { ok: true });
    }

    if (body.customer && typeof body.customer === "object" && Object.prototype.hasOwnProperty.call(body.customer, "transcript")) {
      return json(400, { error: "The AI transcript is read-only." });
    }
    const customer = cleanCustomer(body.customer);
    if (!customer || !Object.keys(customer).length) return json(400, { error: "Nothing to save." });
    if (Object.prototype.hasOwnProperty.call(customer, "language") && !LANGUAGES.includes(customer.language)) {
      return json(400, { error: "Choose a language from the list." });
    }
    const customerFields = {};
    const lineFields = {};
    Object.entries(customer).forEach(([name, value]) => {
      if (loaded.customer && loaded.customerKeys[name]) customerFields[loaded.customerKeys[name]] = value;
      else if (loaded.lineKeys[name]) lineFields[loaded.lineKeys[name]] = value;
    });
    if (!Object.keys(customerFields).length && !Object.keys(lineFields).length) {
      return json(400, { error: "Nothing to save." });
    }
    if (loaded.customer && Object.keys(customerFields).length) {
      const written = await patchRecord(config.token, config.base, config.tables.customers, loaded.customer.id, customerFields);
      if (!written.ok) return json(502, { error: "Could not save." });
    }
    if (Object.keys(lineFields).length) {
      for (const line of loaded.lines) {
        const written = await patchRecord(config.token, config.base, config.tables.agreements, line.id, lineFields);
        if (!written.ok) return json(502, { error: "Could not save." });
      }
    }
    return json(200, { ok: true });
  } catch (error) {
    console.error("rac-pad", (error && error.message) || "failed");
    return json(502, { error: "Could not load the agreement." });
  }
};

async function listAgreements(config) {
  const [customers, lines] = await Promise.all([
    listAll(config.token, config.base, config.tables.customers),
    listAll(config.token, config.base, config.tables.agreements)
  ]);
  if (!customers.ok || !lines.ok) return { ok: false };
  const customerKeys = mapKeys(customers.records, CUSTOMER_ALIASES);
  const lineKeys = learnLineKeys(lines.records);
  const byNumber = new Map();
  lines.records.forEach((row) => {
    const agreement = plain(field(row.fields, lineKeys.agreement), 40);
    if (!agreement || byNumber.has(norm(agreement))) return;
    const customer = customerMatch(customers.records, customerKeys, row, lineKeys);
    const source = customer ? customer.fields : row.fields;
    const keys = customer ? customerKeys : lineKeys;
    const name = [plain(field(source, keys.first), 80), plain(field(source, keys.last), 80)].filter(Boolean).join(" ");
    byNumber.set(norm(agreement), { agreement, name });
  });
  const agreements = [...byNumber.values()].sort((a, b) => a.agreement.localeCompare(b.agreement, "en", { numeric: true }));
  return { ok: true, agreements };
}

async function loadBoard(config, agreement, withInventory = true) {
  const [customers, lines, inventory] = await Promise.all([
    listAll(config.token, config.base, config.tables.customers),
    listAll(config.token, config.base, config.tables.agreements),
    withInventory ? listAll(config.token, config.base, config.tables.inventory) : { ok: true, records: [] }
  ]);
  if (!customers.ok || !lines.ok || !inventory.ok) return { ok: false };
  const customerKeys = mapKeys(customers.records, CUSTOMER_ALIASES);
  const lineKeys = learnLineKeys(lines.records);
  const inventoryKeys = mapKeys(inventory.records, INVENTORY_ALIASES);
  const matches = lines.records.filter((row) => sameText(plain(field(row.fields, lineKeys.agreement), 40), agreement));
  const customer = matches.length ? customerMatch(customers.records, customerKeys, matches[0], lineKeys) : null;
  return {
    ok: true,
    customer,
    lines: matches,
    customerKeys,
    lineKeys,
    board: boardPayload(agreement, customers.records, customerKeys, lines.records, lineKeys, inventory.records, inventoryKeys)
  };
}
