/* Demo Apple Pay endpoints for Messages for Business.
   The payment token is never parsed, stored, logged, or forwarded. */

const MAX_BODY = 262144;
const MONEY = /^(?:0|[1-9]\d{0,3})\.\d{2}$/;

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

function bodyLength(event) {
  const text = event.body || "";
  if (!event.isBase64Encoded) return text.length;
  return Buffer.byteLength(text, "utf8");
}

function readBody(event) {
  if (!event.body) return {};
  const text = event.isBase64Encoded
    ? Buffer.from(event.body, "base64").toString("utf8")
    : event.body;
  if (text.length > MAX_BODY) {
    const error = new Error("too-large");
    error.code = "too-large";
    throw error;
  }
  const value = JSON.parse(text);
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const payment = value.payment;
  if (payment && typeof payment === "object") {
    delete payment.paymentToken;
    delete payment.billingContact;
    delete payment.shippingContact;
  }
  return value;
}

function money(value) {
  const text = typeof value === "number" && Number.isFinite(value)
    ? value.toFixed(2)
    : String(value == null ? "" : value).trim();
  if (!MONEY.test(text) || Number(text) <= 0) return "";
  return text;
}

function amountFrom(event, body) {
  const query = event.queryStringParameters || {};
  const fromQuery = money(query.amount);
  if (fromQuery) return fromQuery;
  const payment = body.payment && typeof body.payment === "object" ? body.payment : {};
  const total = payment.total && typeof payment.total === "object" ? payment.total : body.total;
  return money(total && total.amount);
}

function handle(event, route) {
  if (event.httpMethod !== "POST") return json(405, { error: "Use POST." });
  if (bodyLength(event) > MAX_BODY) return json(413, { error: "Body is too large." });

  if (route === "gateway" || route === "tracking") {
    return json(200, { status: "STATUS_SUCCESS" });
  }

  let body = {};
  try {
    body = readBody(event);
  } catch (error) {
    if (error.code === "too-large") return json(413, { error: "Body is too large." });
    return json(400, { error: "Body must be JSON." });
  }

  const amount = amountFrom(event, body);
  if (!amount) return json(200, { errors: [{ code: "unknown", message: "Amount is missing." }] });

  return json(200, {
    newTotal: {
      amount,
      label: "Cinemark",
      type: "final"
    }
  });
}

module.exports = { handle };
