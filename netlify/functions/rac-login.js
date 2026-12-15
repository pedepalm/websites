/* RACPad login status and its Login Required switch. Same username, password, and session cookie as the site login. */
const { createLoginHandler, RAC_LOGIN } = require("../lib/login.js");

exports.handler = createLoginHandler(RAC_LOGIN);
