(function () {
  var phoneEl = document.getElementById("board-phone");
  var refreshEl = document.getElementById("board-refresh");
  var statusEl = document.getElementById("board-status");
  var ticketPhone = document.getElementById("ticket-phone");
  var ticketOrder = document.getElementById("ticket-order");
  var ticketOptin = document.getElementById("ticket-optin");
  var ticketApple = document.getElementById("ticket-apple");
  var ticketSeats = document.getElementById("ticket-seats");
  var stubOrder = document.getElementById("stub-order");
  var orderRows = document.getElementById("order-rows");
  var orderTotal = document.getElementById("order-total");
  var orderPaymentRow = document.getElementById("order-payment-row");
  var orderPayment = document.getElementById("order-payment");
  var orderBalanceLine = document.getElementById("order-balance-line");
  var orderBalanceRow = document.getElementById("order-balance-row");
  var orderBalance = document.getElementById("order-balance");
  var pollClock = document.getElementById("poll-clock");
  var pollStopped = document.getElementById("poll-stopped");
  var lastBody = "";
  var timer = 0;
  var countdownTimer = 0;
  var countdownEnds = 0;
  var phoneStorage = "cinemark-board-phone";
  var countdownMs = 3 * 60 * 60 * 1000;

  function text(value) {
    return String(value == null ? "" : value).replace(/[\u0000-\u001F]/g, "").trim();
  }

  function dollars(amount) {
    if (!/^-?\d+\.\d{2}$/.test(amount)) return "";
    return (amount.charAt(0) === "-" ? "-$" : "$") + amount.replace(/^-/, "");
  }

  function wrapId(value) {
    var clean = text(value);
    var parts = [];
    var size = 34;
    for (var i = 0; i < clean.length; i += size) parts.push(clean.slice(i, i + size));
    return parts.join("\n");
  }

  function intervalMs() {
    var seconds = Number(refreshEl.value);
    if (seconds < 1 || seconds > 5) seconds = 3;
    return seconds * 1000;
  }

  function pad(value) {
    return (value < 10 ? "0" : "") + value;
  }

  function clockText(ms) {
    var total = Math.ceil(ms / 1000);
    var hours = Math.floor(total / 3600);
    var minutes = Math.floor((total % 3600) / 60);
    var seconds = total % 60;
    return "Polling " + hours + ":" + pad(minutes) + ":" + pad(seconds);
  }

  function showStopped() {
    pollClock.textContent = "not polling";
    pollStopped.hidden = false;
    document.body.classList.add("poll-is-stopped");
  }

  function stopPolling() {
    window.clearInterval(timer);
    window.clearInterval(countdownTimer);
    timer = 0;
    countdownTimer = 0;
    countdownEnds = 0;
    refreshEl.value = "0";
    showStopped();
  }

  function tickCountdown() {
    var left = countdownEnds - Date.now();
    if (left <= 0) {
      stopPolling();
      return;
    }
    pollClock.textContent = clockText(left);
  }

  function startCountdown() {
    window.clearInterval(countdownTimer);
    countdownEnds = Date.now() + countdownMs;
    pollStopped.hidden = true;
    document.body.classList.remove("poll-is-stopped");
    tickCountdown();
    countdownTimer = window.setInterval(tickCountdown, 250);
  }

  function restart() {
    window.clearInterval(timer);
    timer = 0;
    if (refreshEl.value === "0") {
      stopPolling();
      return;
    }
    startCountdown();
    timer = window.setInterval(load, intervalMs());
  }

  function storedValue(name) {
    try {
      return text(window.localStorage.getItem(name));
    } catch (error) {
      return "";
    }
  }

  function remember(select, name) {
    try {
      window.localStorage.setItem(name, select.value);
    } catch (error) {
      return;
    }
  }

  function restore(select, name) {
    var saved = storedValue(name);
    if (!saved) return;
    var options = select.options;
    var i;
    for (i = 0; i < options.length; i += 1) {
      if (options[i].value === saved) {
        select.value = saved;
        return;
      }
    }
  }

  function cell(row, value, className) {
    var item = document.createElement("td");
    if (className) item.className = className;
    item.textContent = value;
    row.appendChild(item);
  }

  function render(data) {
    var rows = Array.isArray(data.rows) ? data.rows : [];
    var seats = [];
    var totalCents = 0;
    ticketPhone.textContent = text(data.phone);
    ticketOrder.textContent = text(data.orderid);
    stubOrder.textContent = text(data.orderid);
    var optin = text(data.optin);
    var optinKey = optin.toLowerCase();
    ticketOptin.textContent = optin;
    ticketOptin.className = optinKey === "in" || optinKey === "out" || optinKey === "unknown" ? "opt-" + optinKey : "";
    var appleId = text(data.abcuserid);
    if (!appleId) {
      ticketApple.textContent = "unknown";
      ticketApple.className = "channel-unknown";
    } else if (appleId.toLowerCase() === "rcs") {
      ticketApple.textContent = "RCS / Android";
      ticketApple.className = "channel-android";
    } else if (appleId.indexOf("urn:") === 0) {
      ticketApple.textContent = "Established";
      ticketApple.className = "channel-established";
    } else {
      ticketApple.textContent = wrapId(appleId);
      ticketApple.className = "channel-raw";
    }
    orderRows.replaceChildren();
    rows.forEach(function (row) {
      if (!row || typeof row !== "object") return;
      var line = document.createElement("tr");
      var extended = text(row.extended);
      cell(line, text(row.quantity), "qty");
      cell(line, text(row.size));
      cell(line, text(row.item));
      cell(line, text(row.butter));
      cell(line, dollars(text(row.price)));
      cell(line, text(row.discount));
      cell(line, dollars(extended), "net");
      cell(line, text(row.pickup));
      cell(line, text(row.payment));
      orderRows.appendChild(line);
      if (row.kind === "seat" && text(row.item) && !(Number(extended) < 0)) seats.push(text(row.item));
      if (text(row.payment).toLowerCase() === "pending" && /^-?\d+\.\d{2}$/.test(extended)) {
        totalCents += Math.round(Number(extended) * 100);
      }
    });
    ticketSeats.textContent = seats.join(", ");
    orderTotal.textContent = moneyFromCents(totalCents);
    var paid = text(data.identityPayment).toLowerCase() === "paid";
    orderPaymentRow.hidden = !paid;
    orderBalanceLine.hidden = !paid;
    orderBalanceRow.hidden = !paid;
    if (paid) {
      var paymentCents = -totalCents;
      orderPayment.textContent = moneyFromCents(paymentCents);
      orderBalance.textContent = moneyFromCents(totalCents + paymentCents);
    }
  }

  function moneyFromCents(cents) {
    var sign = cents < 0 ? "-" : "";
    var abs = Math.abs(cents);
    return sign + "$" + (abs / 100).toFixed(2);
  }

  function load() {
    var phone = phoneEl.value;
    var url = "/.netlify/functions/airtable-board?board=cinemark&phone=" + encodeURIComponent(phone);
    fetch(url, { cache: "no-store", headers: { Accept: "application/json" } })
      .then(function (response) {
        return response.text().then(function (body) {
          return { ok: response.ok, body: body };
        });
      })
      .then(function (result) {
        if (!result.ok) {
          statusEl.textContent = "Could not load the board.";
          return;
        }
        if (result.body === lastBody) return;
        var data = JSON.parse(result.body);
        lastBody = result.body;
        statusEl.textContent = "";
        render(data);
      })
      .catch(function () {
        statusEl.textContent = "Could not load the board.";
      });
  }

  phoneEl.addEventListener("change", function () {
    remember(phoneEl, phoneStorage);
    lastBody = "";
    load();
    window.clearInterval(timer);
    timer = 0;
    if (refreshEl.value !== "0") timer = window.setInterval(load, intervalMs());
  });
  refreshEl.addEventListener("change", restart);
  try {
    window.localStorage.removeItem("cinemark-board-refresh");
  } catch (error) {
    // The countdown is not kept across a refresh.
  }
  restore(phoneEl, phoneStorage);
  refreshEl.value = "0";
  showStopped();
  load();
})();
