/* Demo login for /cinemark. Follows the shared Login Required switch. */
const { createLoginHandler } = require("../lib/login.js");

exports.handler = createLoginHandler({
  label: "Demo login",
  userEnv: "DEMO_LOGIN_USER",
  passwordEnv: "DEMO_LOGIN_PASSWORD",
  cookie: "demo_login",
  cookiePath: "/cinemark",
  store: "demo-login",
  flag: "required"
});
