const STATUS = "/.netlify/functions/demo-login";

function isAsset(pathname) {
  return /\.(?:css|js|mjs|png|jpe?g|gif|webp|svg|ico|mp4|webm|woff2?|ttf|map|json|txt)$/i.test(pathname);
}

function isPage(request, pathname) {
  if (request.method !== "GET" && request.method !== "HEAD") return false;
  const path = pathname.replace(/\/+$/, "") || "/";
  if (path === "/cinemark/demo-login") return false;
  if (path === "/cinemark/prefoodpay" || path === "/cinemark/prefoodpay.html") return false;
  if (/\.[a-z0-9]+$/i.test(path) && !path.endsWith(".html")) return false;
  const accept = request.headers.get("accept") || "";
  if (accept && !accept.includes("text/html") && !accept.includes("*/*")) return false;
  return true;
}

function loginPage() {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Demo Login</title>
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
  <form id="demo-login-form">
    <h1>Demo Login</h1>
    <label>Username <input name="username" autocomplete="username" required></label>
    <label>Password <input name="password" type="password" autocomplete="current-password" required></label>
    <button type="submit">Log in</button>
    <p id="demo-login-error" role="alert"></p>
  </form>
  <script>
    document.querySelector("#demo-login-form").addEventListener("submit", async (event) => {
      event.preventDefault();
      const error = document.querySelector("#demo-login-error");
      error.textContent = "";
      const form = new FormData(event.currentTarget);
      const response = await fetch("/cinemark/demo-login", {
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

export default async (request, context) => {
  const url = new URL(request.url);
  if (!isPage(request, url.pathname) || isAsset(url.pathname)) return context.next();

  let status = { required: true, loggedIn: false };
  try {
    const response = await fetch(new URL(STATUS, url.origin), {
      headers: {
        Accept: "application/json",
        cookie: request.headers.get("cookie") || ""
      }
    });
    const data = await response.json();
    if (data && typeof data.required === "boolean") status = data;
  } catch {
    status = { required: true, loggedIn: false };
  }

  if (!status.required || status.loggedIn) return context.next();
  return new Response(loginPage(), {
    status: 200,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store"
    }
  });
};
