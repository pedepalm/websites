/* Demos that receive Airtable webhook pings. Each entry names its env vars; tokens and webhook secrets stay in the environment. */

const BASE_ID = /^app[A-Za-z0-9]{14}$/;
const TABLE_ID = /^tbl[A-Za-z0-9]{14}$/;
const TABLE_NAME = /^[A-Za-z0-9][A-Za-z0-9 _]{0,60}$/;
const WEBHOOK_ID = /^ach[A-Za-z0-9]{14}$/;

const DEMOS = {
  rac: {
    baseEnv: "AIRTABLE_RAC_BASE",
    tokenEnv: "AIRTABLE_RAC_TOKEN",
    webhookEnv: "AIRTABLE_RAC_WEBHOOK_ID",
    secretEnv: "AIRTABLE_RAC_WEBHOOK_SECRET",
    tables: {
      customers: "AIRTABLE_RAC_CUSTOMERS",
      agreements: "AIRTABLE_RAC_AGREEMENTS",
      inventory: "AIRTABLE_RAC_INVENTORY"
    }
  }
};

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

function tableRef(value) {
  const text = cleanSecret(value);
  if (TABLE_ID.test(text) || TABLE_NAME.test(text)) return text;
  return "";
}

function demoConfig(name) {
  if (!Object.prototype.hasOwnProperty.call(DEMOS, name)) return null;
  const spec = DEMOS[name];
  const base = cleanSecret(process.env[spec.baseEnv]);
  const token = cleanSecret(process.env[spec.tokenEnv]);
  const webhookId = cleanSecret(process.env[spec.webhookEnv]);
  const tables = {};
  let tablesOk = true;
  Object.entries(spec.tables).forEach(([key, env]) => {
    const table = tableRef(process.env[env]);
    if (!table) tablesOk = false;
    tables[key] = table;
  });
  return {
    name,
    base: BASE_ID.test(base) ? base : "",
    token,
    webhookId: WEBHOOK_ID.test(webhookId) ? webhookId : "",
    secret: cleanSecret(process.env[spec.secretEnv]),
    tables,
    configured: BASE_ID.test(base) && Boolean(token) && tablesOk
  };
}

function demoForBase(baseId) {
  const name = Object.keys(DEMOS).find((key) => demoConfig(key).base === baseId);
  return name ? demoConfig(name) : null;
}

async function airtableFetch(token, path, options = {}) {
  const response = await fetch(`https://api.airtable.com${path}`, {
    method: options.method || "GET",
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/json",
      ...(options.body ? { "Content-Type": "application/json" } : {})
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
    signal: AbortSignal.timeout(8000)
  });
  const text = await response.text().catch(() => "");
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  return { ok: response.ok, status: response.status, data };
}

module.exports = { DEMOS, cleanSecret, demoConfig, demoForBase, airtableFetch };
