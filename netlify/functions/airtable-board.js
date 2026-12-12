/* Board data for allowlisted demos. AIRTABLE_TOKEN stays on the server.
   Identity is split: orderid on AIRTABLE_ID_TABLE, abcuserid on AIRTABLE_TABLE.
   Orders come from AIRTABLE_ORDER_TABLE, otherwise the Cinemark order table. */

const PHONES = {
  "+19723428062": true,
  "+19453334512": true,
  "+14695695093": true
};
const BOARDS = {
  cinemark: { phones: PHONES }
};
const ORDER_TABLE = "tblFtJRoHVChsY3FO";
const BASE_ID = /^app[A-Za-z0-9]{14}$/;
const TABLE_ID = /^tbl[A-Za-z0-9]{14}$/;
const TABLE_NAME = /^[A-Za-z0-9][A-Za-z0-9 _]{0,60}$/;
const ORDER_ID = /^[A-Za-z0-9]{1,32}$/;
const OFFSET = /^[A-Za-z0-9+/_.-]{1,200}$/;
const GROUP_RANK = { seat: 0, popcorn: 1, candy: 2, drink: 3, other: 4 };

function cleanSecret(value) {
  let text = String(value || "").replace(/^\uFEFF/, "").trim();
  if (
    (text.startsWith('"') && text.endsWith('"'))
    || (text.startsWith("'") && text.endsWith("'"))
  ) {
    text = text.slice(1, -1).trim();
  }
  if (text.toLowerCase().startsWith("bearer ")) text = text.slice(7).trim();
  return text;
}

function json(statusCode, payload) {
  return {
    statusCode,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store"
    },
    body: JSON.stringify(payload)
  };
}

function tableRef(value) {
  const text = cleanSecret(value);
  if (TABLE_ID.test(text) || TABLE_NAME.test(text)) return text;
  return "";
}

function orderTableId() {
  const override = cleanSecret(process.env.AIRTABLE_ORDER_TABLE);
  if (!override) return ORDER_TABLE;
  return TABLE_ID.test(override) ? override : "";
}

function airtableHeaders(token) {
  return {
    Authorization: `Bearer ${token}`,
    Accept: "application/json"
  };
}

function tableUrl(base, table) {
  return `https://api.airtable.com/v0/${encodeURIComponent(base)}/${encodeURIComponent(table)}`;
}

function fieldValue(fields, name) {
  const wanted = name.toLowerCase();
  const names = Object.keys(fields || {});
  const match = names.find((fieldName) => fieldName.toLowerCase() === wanted);
  return match ? fields[match] : undefined;
}

function plainText(value, limit) {
  if (value == null || value === "") return "";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (Array.isArray(value)) return plainText(value[0], limit);
  if (typeof value === "object") {
    return plainText(value.name || value.email || value.text || "", limit);
  }
  return String(value).replace(/[\u0000-\u001F]/g, "").trim().slice(0, limit);
}

function optinText(value) {
  return plainText(value, 40);
}

function toNumber(value) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && /^-?\d+(\.\d+)?$/.test(value.trim())) return Number(value.trim());
  return null;
}

function moneyString(cents) {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  const dollars = Math.floor(abs / 100);
  const rest = String(abs % 100).padStart(2, "0");
  return `${sign}${dollars}.${rest}`;
}

function moneyText(value) {
  const number = toNumber(value);
  if (number == null) return "";
  return moneyString(Math.round(number * 100));
}

function percentText(value) {
  const number = toNumber(value);
  if (number == null) return "";
  const scaled = Math.round(number * 10000) / 100;
  const text = scaled.toFixed(2).replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
  return `${text}%`;
}

function groupName(value) {
  const name = plainText(value, 40).toLowerCase();
  if (name === "seat" || name === "popcorn" || name === "candy" || name === "drink") return name;
  return "other";
}

function qtyText(value) {
  const number = toNumber(value);
  if (number == null) return "";
  if (Number.isInteger(number)) return String(number);
  return plainText(value, 12);
}

function seatParts(value) {
  const match = /^([A-Za-z]+)\s*(\d+)$/.exec(String(value || "").trim());
  if (!match) return null;
  return { letter: match[1].toUpperCase(), number: Number(match[2]) };
}

function compareSeats(left, right) {
  const a = seatParts(left);
  const b = seatParts(right);
  if (!a && !b) return 0;
  if (!a) return 1;
  if (!b) return -1;
  if (a.letter !== b.letter) return a.letter < b.letter ? -1 : 1;
  return a.number - b.number;
}

function displayRow(fields) {
  const kind = groupName(fieldValue(fields, "item"));
  const priceRaw = kind === "seat" && toNumber(fieldValue(fields, "seatcost")) != null
    ? fieldValue(fields, "seatcost")
    : fieldValue(fields, "itemcost");
  let item = "";
  if (kind === "seat") item = plainText(fieldValue(fields, "seat"), 40);
  else if (kind === "candy") item = plainText(fieldValue(fields, "candy"), 80);
  else if (kind === "drink") item = plainText(fieldValue(fields, "drink"), 80);
  else item = plainText(fieldValue(fields, "item"), 80);
  return {
    kind,
    quantity: kind === "seat" ? "1" : qtyText(fieldValue(fields, "qty")),
    size: kind === "popcorn" || kind === "drink" ? plainText(fieldValue(fields, "size"), 40) : "",
    item,
    butter: kind === "popcorn" ? plainText(fieldValue(fields, "butter"), 40) : "",
    price: moneyText(priceRaw),
    discount: percentText(fieldValue(fields, "discount")),
    extended: moneyText(fieldValue(fields, "extendedcost")),
    pickup: plainText(fieldValue(fields, "pickuppref"), 80),
    payment: plainText(fieldValue(fields, "payment"), 80)
  };
}

async function readJson(response) {
  const text = await response.text();
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

async function airtableGet(token, url) {
  const response = await fetch(url, {
    method: "GET",
    headers: airtableHeaders(token),
    signal: AbortSignal.timeout(8000)
  });
  if (!response.ok) {
    await response.text().catch(() => "");
    return { ok: false };
  }
  const data = await readJson(response);
  if (!data || typeof data !== "object") return { ok: false };
  return { ok: true, data };
}

async function findIdentity(token, base, table, phone) {
  if (!table) return { ok: true, fields: null };
  const formula = `{phone}='${phone.replace(/'/g, "''")}'`;
  const params = new URLSearchParams();
  params.set("filterByFormula", formula);
  params.set("maxRecords", "1");
  const result = await airtableGet(token, `${tableUrl(base, table)}?${params.toString()}`);
  if (!result.ok) return { ok: false };
  const records = Array.isArray(result.data.records) ? result.data.records : [];
  const fields = records[0] && records[0].fields && typeof records[0].fields === "object"
    ? records[0].fields
    : null;
  return { ok: true, fields };
}

async function listOrders(token, base, table, orderId) {
  const formula = `{orderId}='${orderId.replace(/'/g, "''")}'`;
  const records = [];
  let offset = "";
  for (let page = 0; page < 10; page += 1) {
    const params = new URLSearchParams();
    params.set("filterByFormula", formula);
    params.set("pageSize", "100");
    if (offset) params.set("offset", offset);
    const result = await airtableGet(token, `${tableUrl(base, table)}?${params.toString()}`);
    if (!result.ok) return { ok: false };
    const batch = Array.isArray(result.data.records) ? result.data.records : [];
    batch.forEach((record) => {
      if (record && record.fields && typeof record.fields === "object") records.push(record.fields);
    });
    const next = typeof result.data.offset === "string" ? result.data.offset : "";
    if (!next || !OFFSET.test(next)) break;
    offset = next;
  }
  return { ok: true, records };
}

exports.handler = async (event) => {
  try {
    if (event.httpMethod === "OPTIONS") {
      return { statusCode: 204, headers: { "Cache-Control": "no-store" } };
    }
    if (event.httpMethod !== "GET") return json(405, { error: "Method not allowed" });

    const query = event.queryStringParameters || {};
    const board = String(query.board || "").trim();
    const phone = String(query.phone || "").trim();
    if (!Object.prototype.hasOwnProperty.call(BOARDS, board)) {
      return json(400, { error: "Unknown board or phone." });
    }
    const config = BOARDS[board];
    if (!Object.prototype.hasOwnProperty.call(config.phones, phone)) {
      return json(400, { error: "Unknown board or phone." });
    }

    const token = cleanSecret(process.env.AIRTABLE_TOKEN);
    const base = cleanSecret(process.env.AIRTABLE_BASE);
    const idTable = tableRef(process.env.AIRTABLE_ID_TABLE);
    const appleTable = tableRef(process.env.AIRTABLE_TABLE);
    const ordersTable = orderTableId();
    if (!token || !BASE_ID.test(base) || !ordersTable) {
      return json(500, { error: "Board is not configured." });
    }

    const idRow = await findIdentity(token, base, idTable, phone);
    if (!idRow.ok) return json(502, { error: "Could not load the board." });
    const appleRow = await findIdentity(token, base, appleTable, phone);
    if (!appleRow.ok) return json(502, { error: "Could not load the board." });

    const orderid = plainText(fieldValue(idRow.fields, "orderid"), 32);
    const safeOrderId = ORDER_ID.test(orderid) ? orderid : "";
    const optin = optinText(fieldValue(idRow.fields, "optin") ?? fieldValue(appleRow.fields, "optin"));
    const identityPayment = plainText(fieldValue(idRow.fields, "payment"), 40);
    const abcuserid = plainText(fieldValue(appleRow.fields, "abcuserid"), 200);

    let rows = [];
    if (safeOrderId) {
      const orders = await listOrders(token, base, ordersTable, safeOrderId);
      if (!orders.ok) return json(502, { error: "Could not load the board." });
      rows = orders.records
        .map((fields, index) => ({ index, row: displayRow(fields) }))
        .sort((left, right) => {
          const rank = GROUP_RANK[left.row.kind] - GROUP_RANK[right.row.kind];
          if (rank) return rank;
          if (left.row.kind === "seat" && right.row.kind === "seat") {
            const seatOrder = compareSeats(left.row.item, right.row.item);
            if (seatOrder) return seatOrder;
          }
          return left.index - right.index;
        })
        .slice(0, 200)
        .map((entry) => entry.row);
    }

    return json(200, {
      phone,
      orderid: safeOrderId,
      optin,
      identityPayment,
      abcuserid,
      rows
    });
  } catch {
    return json(502, { error: "Could not load the board." });
  }
};
