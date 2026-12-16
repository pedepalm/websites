/* Demo login for /cinemark. Accepts the demo pair and the site administrator pair. */
const { createLoginHandler } = require("../lib/login.js");

exports.handler = createLoginHandler({
  label: "Demo login",
  userEnv: "DEMO_LOGIN_USER",
  passwordEnv: "DEMO_LOGIN_PASSWORD",
  adminUserEnv: "LOGIN_USER",
  adminPasswordEnv: "LOGIN_PASSWORD",
  cookie: "demo_login",
  cookiePath: "/cinemark",
  store: "demo-login",
  flag: "required",
  logout: true,
  relayCookie: { name: "cinemark_session", path: "/.netlify/functions/journey" }
});
