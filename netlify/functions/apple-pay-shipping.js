const MONEY = /^(?:0|[1-9]\d{0,3})\.\d{2}$/;

exports.handler = async function (event) {
  const headers = {
    "Content-Type": "application/json",
    "Cache-Control": "no-store"
  };
  if (event.httpMethod !== "POST") {
    return { statusCode: 405, headers, body: JSON.stringify({ error: "Use POST." }) };
  }
  const amount = String((event.queryStringParameters || {}).amount || "").trim();
  if (!MONEY.test(amount) || Number(amount) <= 0) {
    return {
      statusCode: 200,
      headers,
      body: JSON.stringify({ errors: [{ code: "unknown", message: "Amount is missing." }] })
    };
  }
  return {
    statusCode: 200,
    headers,
    body: JSON.stringify({
      newTotal: { amount, label: "Cinemark", type: "final" }
    })
  };
};
