/* Site login for non-demo tools such as /webhooks. Always required; separate cookie and sessions from the demo login. */
const { createLoginHandler } = require("../lib/login.js");

exports.handler = createLoginHandler({
  label: "Login",
  userEnv: "LOGIN_USER",
  passwordEnv: "LOGIN_PASSWORD",
  cookie: "site_login",
  cookiePath: "/",
  store: "site-login",
  flag: ""
});
