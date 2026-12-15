/* Login gate for protected paths. Each gated path also needs an [[edge_functions]] entry in netlify.toml. */

const LOGINS = {
  demo: { title: "Demo Login", endpoint: "/cinemark/demo-login", status: "/.netlify/functions/demo-login" },
  site: { title: "Login", endpoint: "/site-login", status: "/.netlify/functions/site-login" },
  rac: { title: "Login", endpoint: "/.netlify/functions/rac-login", status: "/.netlify/functions/rac-login" }
};

// login: which username/password protects the path.
// mode "switch": only while the demo Login Required switch is on. mode "always": no matter what.
const POLICIES = {
  "/cinemark": { login: "demo", mode: "switch" },
  "/webhooks": { login: "site", mode: "always" },
  // exact: /tiny/<code> is a public redirect and must not show this login.
  "/tiny": { login: "site", mode: "always", exact: true },
  "/rac/pad": { login: "rac", mode: "switch", exact: true }
};

const OPEN_PATHS = new Set([
  "/cinemark/demo-login",
  "/cinemark/prefoodpay",
  "/cinemark/prefoodpay.html",
  "/webhooks/api"
]);

function policyFor(pathname) {
  const path = pathname.replace(/\/+$/, "") || "/";
  for (const [prefix, policy] of Object.entries(POLICIES)) {
    if (policy.exact) {
      if (path === prefix || path === `${prefix}/index.html`) return policy;
      continue;
    }
    if (pathname === prefix || pathname.startsWith(`${prefix}/`)) return policy;
  }
  return null;
}

function isAsset(pathname) {
  return /\.(?:css|js|mjs|png|jpe?g|gif|webp|svg|ico|mp4|webm|woff2?|ttf|map|json|txt)$/i.test(pathname);
}

function isPage(request, pathname) {
  if (request.method !== "GET" && request.method !== "HEAD") return false;
  const path = pathname.replace(/\/+$/, "") || "/";
  if (OPEN_PATHS.has(path)) return false;
  if (/\.[a-z0-9]+$/i.test(path) && !path.endsWith(".html")) return false;
  const accept = request.headers.get("accept") || "";
  if (accept && !accept.includes("text/html") && !accept.includes("*/*")) return false;
  return true;
}

function loginPage(login) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${login.title}</title>
  <style>
    body { margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center; background: rgba(0,0,0,0.45); font-family: "Work Sans", sans-serif; color: #1a1a1a; }
    form { width: min(360px, calc(100% - 32px)); background: #fff; border-radius: 12px; padding: 22px; box-shadow: 0 8px 28px rgba(0,0,0,0.18); }
    h1 { margin: 0 0 16px; font-size: 22px; }
    label { display: block; margin: 0 0 12px; font-size: 14px; font-weight: 600; }
    input { display: block; width: 100%; margin-top: 6px; box-sizing: border-box; padding: 10px 12px; border: 1px solid #e6e6e6; border-radius: 8px; font: inherit; }
    button { width: 100%; margin-top: 6px; padding: 10px 12px; border: 0; border-radius: 999px; background: #d00; color: #fff; font: inherit; font-weight: 700; cursor: pointer; }
    p { min-height: 1.2em; margin: 10px 0 0; color: #d00; font-size: 14px; }
  </style>
</head>
<body>
  <form id="login-form">
    <h1>${login.title}</h1>
    <label>Username <input name="username" autocomplete="username" required></label>
    <label>Password <input name="password" type="password" autocomplete="current-password" required></label>
    <button type="submit">Log in</button>
    <p id="login-error" role="alert"></p>
  </form>
  <script>
    document.querySelector("#login-form").addEventListener("submit", async (event) => {
      event.preventDefault();
      const error = document.querySelector("#login-error");
      error.textContent = "";
      const form = new FormData(event.currentTarget);
      const response = await fetch("${login.endpoint}", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ username: form.get("username"), password: form.get("password") })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        error.textContent = data.error || "Incorrect username or password.";
        return;
      }
      window.location.reload();
    });
  </script>
</body>
</html>`;
}

// The status check is a request back to this site; a stalled one must not hold the page until the platform kills the edge function.
const STATUS_TIMEOUTS_MS = [4000, 4000];

async function loginStatus(login, url, cookie) {
  for (const timeout of STATUS_TIMEOUTS_MS) {
    try {
      const response = await fetch(new URL(login.status, url.origin), {
        headers: { Accept: "application/json", cookie },
        signal: AbortSignal.timeout(timeout)
      });
      if (!response.ok) continue;
      const data = await response.json();
      if (data && typeof data.required === "boolean") return data;
    } catch {
      // Timed out or unreachable: try once more, then treat the visitor as logged out.
    }
  }
  return { required: true, loggedIn: false };
}

function loginResponse(login) {
  return new Response(loginPage(login), {
    status: 200,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store"
    }
  });
}

export default async (request, context) => {
  const url = new URL(request.url);
  const policy = policyFor(url.pathname);
  if (!policy || !isPage(request, url.pathname) || isAsset(url.pathname)) return context.next();
  const login = LOGINS[policy.login];
  try {
    const status = await loginStatus(login, url, request.headers.get("cookie") || "");
    const required = policy.mode === "always" || status.required;
    if (!required || status.loggedIn) return context.next();
  } catch {
    // Fall through to the login page so the visitor always gets a response.
  }
  return loginResponse(login);
};
