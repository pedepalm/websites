const { handle } = require("../lib/apple-pay");

exports.handler = (event) => handle(event, "shipping");
