/* Site login for non-demo tools such as /webhooks and /tiny. Always required; separate cookie and sessions from the demo login. */
const { createLoginHandler, SITE_LOGIN } = require("../lib/login.js");

exports.handler = createLoginHandler(SITE_LOGIN);
