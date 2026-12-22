(function () {
  const status = document.querySelector("#status");
  const statusText = document.querySelector("#status-text");
  const statusClose = document.querySelector("#status-close");
  const refreshEl = document.querySelector("#pad-refresh");
  const backupNote = document.querySelector("#demo-backup");
  const pollNote = document.querySelector("#poll-note");
  const POLL_LIMIT = 3 * 60 * 60 * 1000;
  let pollDeadline = 0;
  let pollClock = 0;
  const agreementNumber = document.querySelector("#agreement-number");
  const storeId = document.querySelector("#store-id");
  const customerFields = document.querySelector("#customer-fields");
  const agreementStart = document.querySelector("#agreement-start");
  const rangeLow = document.querySelector("#range-low");
  const rangeHigh = document.querySelector("#range-high");
  const models = document.querySelector("#models");
  const otherAgreements = document.querySelector("#other-agreements");
  const agreementRows = document.querySelector("#agreement-rows");
  const financialRows = document.querySelector("#financial-rows");
  const nextTotal = document.querySelector("#next-total");
  const balanceTotal = document.querySelector("#balance-total");
  const pastDueTotal = document.querySelector("#past-due-total");
  const pastDueAggregate = document.querySelector("#past-due-aggregate");
  const agreementTitle = document.querySelector("#agreement-title");
  const agreementChoose = document.querySelector("#agreement-choose");
  const agreementPicker = document.querySelector("#agreement-picker");
  const panelButtons = [document.querySelector("#open-transcript"), document.querySelector("#open-summary")];

  const editable = [
    ["first", "First name"],
    ["last", "Last name"],
    ["address", "Street"],
    ["city", "City"],
    ["state", "State"],
    ["zip", "ZIP"],
    ["phone", "Phone"]
  ];
  const icons = {
    edit: '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>',
    save: '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15.2 3a2 2 0 0 1 1.4.6l3.8 3.8a2 2 0 0 1 .6 1.4V19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z"/><path d="M17 21v-7a1 1 0 0 0-1-1H8a1 1 0 0 0-1 1v7"/><path d="M7 3v4a1 1 0 0 0 1 1h7"/></svg>'
  };
  const agreementColumns = ["pid", "model", "short", "inventory", "deliveryStatus", "deliveryDate", "deliveryTime"];
  const financialColumns = ["pid", "model", "totalCost", "balance", "rate", "term", "schedule", "nextAmount", "nextDate", "extended"];
  const editors = new Set();
  let shownValues = new Map();
  let shownAgreement = "";
  let board = null;
  let lastBody = "";
  let loading = false;
  let reloadAfter = false;
  const RETRY_DELAYS_MS = [1000, 2000, 4000, 8000];
  let retries = 0;
  let retryTimer = 0;
  let timer = 0;
  let statusTimer = 0;
  let panelSync = null;
  let listLoaded = false;
  let listLoading = false;

  function money(value) {
    if (value == null || value === "") return "—";
    const number = Number(value);
    if (!Number.isFinite(number)) return "—";
    return number.toLocaleString("en-US", { style: "currency", currency: "USD" });
  }

  function percent(value) {
    const raw = String(value == null ? "" : value).trim();
    if (!raw) return "—";
    if (raw.endsWith("%")) return raw;
    const number = Number(raw);
    if (!Number.isFinite(number)) return raw;
    const shown = number > 1 ? number : number * 100;
    return Number(shown.toFixed(4)) + "%";
  }

  function text(value) {
    return value ? String(value) : "—";
  }

  function showStatus(message, kind) {
    window.clearTimeout(statusTimer);
    const messageText = message || "";
    statusText.textContent = messageText;
    status.classList.toggle("ok", kind === "ok");
    status.classList.toggle("busy", kind === "busy");
    status.classList.toggle("stopped", kind === "stopped");
    const dismissible = Boolean(messageText) && kind !== "ok" && kind !== "busy";
    statusClose.hidden = !dismissible;
    status.hidden = !messageText;
    if (kind === "ok") statusTimer = window.setTimeout(() => showStatus(""), 2500);
  }

  statusClose.addEventListener("click", () => showStatus(""));

  function agreementFromLocation() {
    const value = new URLSearchParams(window.location.search).get("agreement") || "";
    return /^[A-Za-z0-9-]{1,40}$/.test(value) ? value : "";
  }

  function iconButton(kind, label) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "icon";
    button.title = kind === "save" ? "Save" : "Edit";
    button.setAttribute("aria-label", label);
    button.innerHTML = icons[kind];
    return button;
  }

  async function post(body) {
    try {
      const response = await fetch("/.netlify/functions/rac-pad", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ agreement: board.agreement, ...body })
      });
      const data = await response.json().catch(() => null);
      if (response.status === 401) return { ok: false, error: "Your login expired. Log in again, then save." };
      if (!response.ok || !data || data.ok !== true) return { ok: false, error: (data && data.error) || "Could not save." };
      return { ok: true };
    } catch {
      return { ok: false, error: "Could not save. Check the connection and try again." };
    }
  }

  function editInPlace(options) {
    const { display, pencil, label, makeInput, read, save, isChanged } = options;
    let input = null;
    let floppy = null;
    let busy = false;
    const session = {};

    function finish() {
      if (input) input.replaceWith(display);
      if (floppy) floppy.remove();
      input = null;
      floppy = null;
      pencil.disabled = false;
      editors.delete(session);
    }
    session.cancel = finish;

    async function commit() {
      if (busy || !input || (isChanged && !isChanged(input))) return;
      busy = true;
      floppy.disabled = true;
      const value = read(input);
      const result = await save(value);
      busy = false;
      if (!input) return;
      floppy.disabled = false;
      if (!result.ok) {
        showStatus(result.error, "error");
        return;
      }
      finish();
      rememberShown(display);
      flash(display);
      showStatus("Saved.", "ok");
    }

    pencil.addEventListener("click", () => {
      if (input) return;
      input = makeInput();
      floppy = iconButton("save", "Save " + label);
      floppy.addEventListener("click", commit);
      input.addEventListener("keydown", (event) => {
        if (event.key === "Escape") finish();
        if (event.key === "Enter" && input.tagName === "INPUT") commit();
      });
      if (isChanged) {
        const sync = () => {
          floppy.hidden = !isChanged(input);
        };
        input.addEventListener("change", sync);
        input.addEventListener("input", sync);
        sync();
      }
      editors.add(session);
      display.replaceWith(input);
      pencil.after(floppy);
      pencil.disabled = true;
      input.focus();
    });

    return { cancel: finish };
  }

  function openLightbox(src, alt) {
    const overlay = document.createElement("div");
    overlay.className = "lightbox";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-label", alt);
    const image = document.createElement("img");
    image.src = src;
    image.alt = alt;
    const close = document.createElement("button");
    close.type = "button";
    close.textContent = "Close";
    function dismiss() {
      overlay.remove();
      document.removeEventListener("keydown", onKey);
    }
    function onKey(event) {
      if (event.key === "Escape") dismiss();
    }
    overlay.addEventListener("click", dismiss);
    document.addEventListener("keydown", onKey);
    overlay.append(image, close);
    document.body.append(overlay);
    close.focus();
  }

  function fieldNode(name, label) {
    const customer = board.customer;
    const wrap = document.createElement("div");
    const caption = document.createElement("span");
    caption.className = "label";
    caption.textContent = label;
    const row = document.createElement("div");
    row.className = "field";
    const value = document.createElement("p");
    value.textContent = text(customer[name]);
    value.dataset.flashKey = "customer:" + name;
    const pencil = iconButton("edit", "Edit " + label);
    row.append(value, pencil);
    wrap.append(caption, row);
    editInPlace({
      display: value,
      pencil,
      label,
      makeInput: () => {
        const input = document.createElement("input");
        input.value = customer[name] || "";
        input.setAttribute("aria-label", label);
        return input;
      },
      read: (input) => input.value.trim(),
      save: async (next) => {
        const result = await post({ customer: { [name]: next } });
        if (result.ok) {
          customer[name] = next;
          value.textContent = text(next);
        }
        return result;
      }
    });
    return wrap;
  }

  function capitalized(value) {
    const word = String(value || "");
    return word.charAt(0).toUpperCase() + word.slice(1);
  }

  function languageNode() {
    const customer = board.customer;
    const wrap = document.createElement("div");
    const caption = document.createElement("span");
    caption.className = "label";
    caption.textContent = "Preferred Language";
    const row = document.createElement("div");
    row.className = "field";
    const value = document.createElement("p");
    value.textContent = text(capitalized(customer.language));
    value.dataset.flashKey = "customer:language";
    const pencil = iconButton("edit", "Edit Preferred Language");
    row.append(value, pencil);
    wrap.append(caption, row);
    editInPlace({
      display: value,
      pencil,
      label: "Preferred Language",
      makeInput: () => {
        const select = document.createElement("select");
        select.setAttribute("aria-label", "Preferred Language");
        const choices = [...(board.languages || [])];
        if (customer.language && !choices.includes(customer.language)) choices.unshift(customer.language);
        choices.forEach((choice) => {
          const option = document.createElement("option");
          option.value = choice;
          option.textContent = capitalized(choice);
          option.selected = choice === customer.language;
          select.append(option);
        });
        return select;
      },
      isChanged: (select) => select.value !== (customer.language || ""),
      read: (select) => select.value,
      save: async (next) => {
        const result = await post({ customer: { language: next } });
        if (result.ok) {
          customer.language = next;
          value.textContent = text(capitalized(next));
        }
        return result;
      }
    });
    return wrap;
  }

  function modelLink(item) {
    const entry = typeof item === "string" ? { pid: item, label: item, url: "" } : item || {};
    const label = entry.label || entry.model || entry.pid || "";
    if (!entry.url) {
      const span = document.createElement("span");
      span.textContent = label;
      return span;
    }
    const link = document.createElement("a");
    link.href = entry.url;
    link.target = "_blank";
    link.rel = "noopener";
    link.textContent = label;
    if (entry.pid && entry.pid !== label) link.title = "Product " + entry.pid;
    return link;
  }

  function renderCustomer() {
    const customer = board.customer || (board.customer = {});
    agreementStart.textContent = board.agreementStartDate || "—";
    rangeLow.textContent = money(customer.rangeLow);
    rangeHigh.textContent = money(customer.rangeHigh);
    pastDueAggregate.textContent = money(customer.pastDueAggregate);
    customerFields.replaceChildren();
    editable.forEach(([name, label]) => customerFields.append(fieldNode(name, label)));
    customerFields.append(languageNode());
    models.replaceChildren(...(customer.models || []).map(modelLink));
    if (!models.childNodes.length) models.textContent = "—";
    otherAgreements.replaceChildren();
    const current = document.createElement("option");
    current.value = board.agreement;
    current.textContent = board.agreement;
    current.selected = true;
    otherAgreements.append(current);
    (board.otherAgreements || []).forEach((number) => {
      const option = document.createElement("option");
      option.value = number;
      option.textContent = number;
      otherAgreements.append(option);
    });
  }

  function productImage(model) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "photo-button";
    button.setAttribute("aria-label", "View larger photo of " + model);
    const image = document.createElement("img");
    image.className = "product-photo";
    image.alt = "";
    image.src = "/rac/images/" + encodeURIComponent(model) + "-good.jpg";
    image.addEventListener("error", () => {
      button.remove();
    });
    button.addEventListener("click", () => openLightbox(image.src, model));
    button.append(image);
    return button;
  }

  function returnedNode(line) {
    const wrap = document.createElement("div");
    wrap.className = "row-actions";
    const value = document.createElement("span");
    value.textContent = line.returned ? "Yes" : "No";
    const pencil = iconButton("edit", "Edit returned for " + (line.pid || "this product"));
    wrap.append(value, pencil);
    editInPlace({
      display: value,
      pencil,
      label: "returned",
      makeInput: () => {
        const select = document.createElement("select");
        select.setAttribute("aria-label", "Returned");
        ["No", "Yes"].forEach((choice) => {
          const option = document.createElement("option");
          option.value = choice;
          option.textContent = choice;
          option.selected = (choice === "Yes") === line.returned;
          select.append(option);
        });
        return select;
      },
      read: (select) => select.value === "Yes",
      save: async (next) => {
        const result = await post({ recordId: line.recordId, returned: next });
        if (result.ok) {
          line.returned = next;
          value.textContent = next ? "Yes" : "No";
        }
        return result;
      }
    });
    return wrap;
  }

  function renderLines() {
    agreementRows.replaceChildren();
    financialRows.replaceChildren();
    let nextSum = 0;
    let balanceSum = 0;
    let sawNext = false;
    let sawBalance = false;
    (board.lines || []).forEach((line) => {
      const agreementRow = document.createElement("tr");
      const photoCell = document.createElement("td");
      if (line.model) photoCell.append(productImage(line.model));
      agreementRow.append(photoCell);
      const lineKey = line.recordId || line.pid;
      [line.pid, line.model, line.short, String(line.inventory), line.deliveryStatus, line.deliveryDate, line.deliveryTime].forEach((value, index) => {
        const cell = document.createElement("td");
        cell.textContent = agreementColumns[index] === "deliveryTime" && !value ? "" : text(value);
        cell.dataset.flashKey = "agreement:" + lineKey + ":" + agreementColumns[index];
        agreementRow.append(cell);
      });
      const returnedCell = document.createElement("td");
      returnedCell.append(returnedNode(line));
      returnedCell.querySelector("span").dataset.flashKey = "agreement:" + lineKey + ":returned";
      agreementRow.append(returnedCell);
      agreementRows.append(agreementRow);

      const financialRow = document.createElement("tr");
      [line.pid, line.model, money(line.totalCost), money(line.balance), percent(line.rate), line.term, line.schedule, money(line.nextAmount), line.nextDate, line.extended ? "Yes" : "No"].forEach((value, index) => {
        const cell = document.createElement("td");
        cell.textContent = text(value);
        cell.dataset.flashKey = "financial:" + lineKey + ":" + financialColumns[index];
        financialRow.append(cell);
      });
      financialRows.append(financialRow);
      if (line.nextAmount != null && Number.isFinite(Number(line.nextAmount))) {
        sawNext = true;
        nextSum += Number(line.nextAmount);
      }
      if (line.balance != null && Number.isFinite(Number(line.balance))) {
        sawBalance = true;
        balanceSum += Number(line.balance);
      }
    });
    nextTotal.textContent = sawNext ? money(nextSum) : "—";
    balanceTotal.textContent = sawBalance ? money(balanceSum) : "—";
    pastDueTotal.textContent = money(board.customer && board.customer.pastDueTotal);
  }

  function flash(element) {
    element.classList.remove("flash");
    void element.offsetWidth;
    element.classList.add("flash");
    element.addEventListener("animationend", function done(event) {
      if (event.target !== element) return;
      element.classList.remove("flash");
      element.removeEventListener("animationend", done);
    });
  }

  function rememberShown(element) {
    if (element.dataset.flashKey) shownValues.set(element.dataset.flashKey, element.textContent);
  }

  function flashChanges() {
    const sameAgreement = shownAgreement === board.agreement;
    const current = new Map();
    document.querySelectorAll("[data-flash-key]").forEach((element) => {
      const key = element.dataset.flashKey;
      const before = shownValues.get(key);
      if (sameAgreement && before !== undefined && before !== element.textContent) flash(element);
      current.set(key, element.textContent);
    });
    shownValues = current;
    shownAgreement = board.agreement;
  }

  function showPicker(blank) {
    agreementTitle.hidden = blank;
    agreementChoose.hidden = !blank;
    panelButtons.forEach((button) => {
      if (button) button.disabled = blank;
    });
  }

  function renderBlank() {
    document.querySelector("#note-panel [data-close]")?.click();
    board = null;
    lastBody = "";
    shownValues = new Map();
    shownAgreement = "";
    showPicker(true);
    customerFields.replaceChildren();
    [...editable.map(([, label]) => label), "Preferred Language"].forEach((label) => {
      const wrap = document.createElement("div");
      const caption = document.createElement("span");
      caption.className = "label";
      caption.textContent = label;
      const row = document.createElement("div");
      row.className = "field";
      const value = document.createElement("p");
      value.textContent = "—";
      row.append(value);
      wrap.append(caption, row);
      customerFields.append(wrap);
    });
    agreementStart.textContent = "—";
    rangeLow.textContent = "—";
    rangeHigh.textContent = "—";
    models.textContent = "—";
    otherAgreements.replaceChildren();
    agreementRows.replaceChildren();
    financialRows.replaceChildren();
    nextTotal.textContent = "—";
    balanceTotal.textContent = "—";
    pastDueTotal.textContent = "—";
    pastDueAggregate.textContent = "—";
  }

  async function loadAgreementList() {
    if (listLoading) return;
    listLoading = true;
    try {
      const response = await fetch("/.netlify/functions/rac-pad?list=agreements&t=" + Date.now(), {
        cache: "no-store",
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(15000)
      });
      if (response.status === 401) {
        showStatus("Log in to see the agreements.", "error");
        openLogin();
        return;
      }
      const data = await response.json().catch(() => null);
      if (!response.ok || !data || !Array.isArray(data.agreements)) {
        showStatus("Polling stopped. Refreshing your browser executes a single poll.", "stopped");
        return;
      }
      const first = document.createElement("option");
      first.value = "";
      first.textContent = "Choose an agreement";
      agreementPicker.replaceChildren(first, ...data.agreements.map((item) => {
        const option = document.createElement("option");
        option.value = item.agreement;
        option.textContent = item.name ? item.agreement + " - " + item.name : item.agreement;
        return option;
      }));
      listLoaded = true;
    } catch {
      showStatus("Polling stopped. Refreshing your browser executes a single poll.", "stopped");
    } finally {
      listLoading = false;
    }
  }

  function render() {
    showPicker(false);
    agreementNumber.textContent = text(board.agreement);
    storeId.textContent = text(board.store);
    renderCustomer();
    renderLines();
    if (panelSync) panelSync();
    flashChanges();
  }

  async function load() {
    const agreement = agreementFromLocation();
    if (!agreement) {
      if (board || agreementChoose.hidden) renderBlank();
      if (!listLoaded) loadAgreementList();
      return;
    }
    if (editors.size) return;
    if (loading) {
      reloadAfter = true;
      return;
    }
    loading = true;
    window.clearTimeout(retryTimer);
    let failed = "";
    try {
      const response = await fetch("/.netlify/functions/rac-pad?agreement=" + encodeURIComponent(agreement) + "&t=" + Date.now(), {
        cache: "no-store",
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(15000)
      });
      const body = await response.text();
      if (response.status === 401) {
        retries = 0;
        showStatus("Log in to see this agreement.", "error");
        openLogin();
        return;
      }
      if (!response.ok) {
        let data = null;
        try {
          data = JSON.parse(body);
        } catch {
          data = null;
        }
        if (response.status === 404 || response.status === 400) {
          retries = 0;
          showStatus((data && data.error) || "Could not load the agreement.", "error");
          return;
        }
        failed = (data && data.error) || "Could not load the agreement.";
        return;
      }
      if (retries) showStatus("");
      retries = 0;
      if (editors.size || body === lastBody) return;
      board = JSON.parse(body);
      if (statusText.textContent && !status.classList.contains("ok") && !status.classList.contains("busy")) showStatus("");
      render();
      lastBody = body;
    } catch {
      failed = "Could not load the agreement.";
    } finally {
      if (failed) scheduleRetry(failed);
      loading = false;
      if (reloadAfter) {
        reloadAfter = false;
        load();
      }
    }
  }

  // Failed loads retry on their own, even with polling stopped, so a slow first load never leaves the page empty.
  function scheduleRetry(message) {
    if (retries >= RETRY_DELAYS_MS.length) {
      retries = 0;
      showStatus(message + " Refresh the page to try again.", "error");
      return;
    }
    const delay = RETRY_DELAYS_MS[retries];
    retries += 1;
    showStatus(board ? message + " Retrying…" : "Still loading the agreement. Retrying…", "busy");
    retryTimer = window.setTimeout(load, delay);
  }

  function showAgreement() {
    editors.forEach((session) => session.cancel());
    lastBody = "";
    load();
  }

  const CALL_CHECK_MS = 2000;
  // A board opened after a call came in shouldn't pop it up.
  const CALL_MAX_AGE_MS = 2 * 60 * 1000;
  let lastCallId = null;
  let checkingCall = false;

  async function checkCall() {
    if (checkingCall) return;
    checkingCall = true;
    try {
      const response = await fetch("/rac/call?t=" + Date.now(), {
        cache: "no-store",
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(5000)
      });
      if (!response.ok) return;
      const data = await response.json().catch(() => null);
      const call = data && data.call;
      const id = call && call.id ? String(call.id) : "";
      if (lastCallId === null) {
        lastCallId = id;
        return;
      }
      if (!id || id === lastCallId) return;
      lastCallId = id;
      if (!(Date.now() - Date.parse(call.at) < CALL_MAX_AGE_MS)) return;
      incomingCall(call);
    } catch {
      // the next check tries again
    } finally {
      checkingCall = false;
    }
  }

  async function incomingCall(call) {
    const agreement = String(call.agreement || "");
    const view = showCall(call);
    try {
      const response = await fetch("/.netlify/functions/rac-pad?agreement=" + encodeURIComponent(agreement) + "&t=" + Date.now(), {
        cache: "no-store",
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(15000)
      });
      const body = await response.text();
      if (response.ok) view.loaded({ body, data: JSON.parse(body) });
      else if (response.status === 404 || response.status === 400) view.missing();
    } catch {
      // Accept falls back to a normal load
    }
  }

  function acceptCall(agreement, found) {
    editors.forEach((session) => session.cancel());
    if (agreementFromLocation() !== agreement) {
      window.history.pushState(null, "", "?agreement=" + encodeURIComponent(agreement));
    }
    if (!found) {
      showAgreement();
      return;
    }
    board = found.data;
    lastBody = found.body;
    render();
  }

  function quotedSummary(value) {
    let text = String(value);
    if (text.length >= 2 && text.startsWith('"') && text.endsWith('"')) text = text.slice(1, -1);
    if (!text.startsWith("...")) text = "..." + text;
    return '"' + text + '"';
  }

  function showCall(call) {
    document.querySelector(".call-modal")?.remove();
    const agreement = String(call.agreement || "");
    let found = null;
    const modal = document.createElement("div");
    modal.className = "call-modal";
    const card = document.createElement("section");
    card.className = "call-card";
    card.setAttribute("role", "alertdialog");
    card.setAttribute("aria-label", "Incoming call");
    const kicker = document.createElement("p");
    kicker.className = "call-kicker";
    kicker.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2Z"/></svg>';
    kicker.append("Incoming call");
    const who = document.createElement("p");
    const sentName = String(call.name || "").trim();
    who.className = "call-name";
    who.textContent = sentName || "Customer";
    const number = document.createElement("p");
    number.className = "call-agreement";
    number.append("Agreement ");
    const strong = document.createElement("strong");
    strong.textContent = agreement;
    number.append(strong);
    card.append(kicker, who, number);
    const note = document.createElement("p");
    note.className = "call-note";
    note.textContent = "That agreement was not found.";
    note.hidden = true;
    card.append(note);
    if (typeof call.pastDueBalance === "number" && Number.isFinite(call.pastDueBalance)) {
      const pastDue = document.createElement("p");
      pastDue.className = "call-past-due";
      pastDue.textContent = "PAST DUE: " + money(call.pastDueBalance);
      card.append(pastDue);
    }
    const actions = document.createElement("div");
    actions.className = "call-actions";
    const accept = document.createElement("button");
    accept.type = "button";
    accept.className = "call-button call-accept";
    accept.textContent = "Accept";
    const dismiss = document.createElement("button");
    dismiss.type = "button";
    dismiss.className = "call-button call-dismiss";
    dismiss.textContent = "Dismiss";
    actions.append(accept, dismiss);
    card.append(actions);
    if (call.summary) {
      const summary = document.createElement("div");
      summary.className = "call-summary";
      summary.textContent = quotedSummary(call.summary);
      card.append(summary);
    }
    modal.append(card);
    document.body.append(modal);
    accept.addEventListener("click", () => {
      modal.remove();
      acceptCall(agreement, found);
    });
    dismiss.addEventListener("click", () => modal.remove());
    accept.focus();
    return {
      loaded(result) {
        found = result;
        const customer = result.data.customer || {};
        const name = [customer.first, customer.last].filter(Boolean).join(" ");
        if (name && !sentName) who.textContent = name;
      },
      missing() {
        if (!sentName) who.textContent = "Unknown customer";
        note.hidden = false;
        accept.remove();
        if (modal.isConnected) dismiss.focus();
      }
    };
  }

  function pollingLabel(ms) {
    const total = Math.max(0, Math.ceil(ms / 1000));
    const hours = Math.floor(total / 3600);
    const minutes = String(Math.floor((total % 3600) / 60)).padStart(2, "0");
    const seconds = String(total % 60).padStart(2, "0");
    return "Polling " + hours + ":" + minutes + ":" + seconds;
  }

  function showPollNote() {
    if (!pollNote) return;
    const seconds = Number(refreshEl.value);
    pollNote.textContent = seconds >= 1 && seconds <= 5 ? pollingLabel(pollDeadline - Date.now()) : "not polling";
  }

  function clearPollClock() {
    window.clearInterval(pollClock);
    pollClock = 0;
  }

  function armPollClock() {
    clearPollClock();
    pollDeadline = Date.now() + POLL_LIMIT;
    showPollNote();
    pollClock = window.setInterval(() => {
      if (pollDeadline - Date.now() > 0) {
        showPollNote();
        return;
      }
      refreshEl.value = "0";
      restart();
    }, 1000);
  }

  function restart() {
    window.clearInterval(timer);
    timer = 0;
    const seconds = Number(refreshEl.value);
    if (!(seconds >= 1 && seconds <= 5)) {
      clearPollClock();
      pollDeadline = 0;
      showPollNote();
      return;
    }
    timer = window.setInterval(load, seconds * 1000);
    armPollClock();
  }

  const loginEndpoint = "/.netlify/functions/rac-login";
  const loginToggle = document.querySelector("#login-required");
  const loginOpen = document.querySelector("#login-open");
  const loginLogout = document.querySelector("#login-logout");
  let loginRequired = true;
  let loggedIn = false;

  function applyLogin(state) {
    loginRequired = Boolean(state.required);
    loggedIn = Boolean(state.loggedIn);
    if (loginLogout) {
      loginLogout.hidden = !loggedIn;
      if (loggedIn) loginLogout.disabled = false;
    }
    if (!loginToggle || !loginOpen) return;
    loginToggle.checked = loginRequired;
    loginToggle.disabled = !loggedIn;
    // Hidden while login is required so the gate stays the only login prompt.
    loginOpen.hidden = loggedIn || loginRequired;
  }

  async function refreshLogin() {
    try {
      const response = await fetch(loginEndpoint, { cache: "no-store", headers: { Accept: "application/json" } });
      applyLogin(await response.json());
    } catch {
      applyLogin({ loggedIn: false, required: true });
    }
  }

  async function setLoginRequired(required) {
    if (loginToggle.disabled) return;
    loginToggle.disabled = true;
    try {
      const response = await fetch(loginEndpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ required })
      });
      const state = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(state.error || "Could not change Login Required.");
      applyLogin({ loggedIn: true, required: Boolean(state.required) });
      showStatus(state.required ? "Login is required for RACPad." : "RACPad is open without login.", "ok");
    } catch (error) {
      showStatus(error.message || "Could not change Login Required.", "error");
      loginToggle.checked = loginRequired;
      loginToggle.disabled = false;
    }
  }

  function openLogin() {
    if (document.querySelector(".login-modal")) return;
    const modal = document.createElement("div");
    modal.className = "login-modal";
    modal.innerHTML = '<form class="login-card"><h2>Login</h2><label>Username <input name="username" autocomplete="username" required></label><label>Password <input name="password" type="password" autocomplete="current-password" required></label><div class="login-actions"><button type="submit" class="primary">Log in</button><button type="button" data-cancel>Cancel</button></div><p role="alert"></p></form>';
    document.body.append(modal);
    const form = modal.querySelector("form");
    modal.querySelector("[data-cancel]").addEventListener("click", () => modal.remove());
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const error = form.querySelector("p");
      error.textContent = "";
      const response = await fetch(loginEndpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ username: form.username.value, password: form.password.value })
      }).catch(() => null);
      const data = response ? await response.json().catch(() => ({})) : {};
      if (!response || !response.ok) {
        error.textContent = data.error || "Incorrect username or password.";
        return;
      }
      modal.remove();
      applyLogin({ loggedIn: true, required: Boolean(data.required) });
      showStatus("Logged in.", "ok");
      lastBody = "";
      load();
    });
    form.username.focus();
  }

  async function logout() {
    if (!loginLogout || !loggedIn || loginLogout.disabled) return;
    loginLogout.disabled = true;
    try {
      const response = await fetch(loginEndpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ logout: true })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Could not log out.");
      await refreshLogin();
      showStatus("Logged out.", "ok");
    } catch (error) {
      showStatus(error.message || "Could not log out.", "error");
      if (loggedIn) loginLogout.disabled = false;
    }
  }

  function backupLabel(backup) {
    if (!backup || !backup.takenAt) return "";
    const when = new Date(backup.takenAt).toLocaleString("en-US", {
      month: "short", day: "numeric", hour: "numeric", minute: "2-digit"
    });
    return "Backup: " + when;
  }

  async function showBackup() {
    try {
      const response = await fetch("/.netlify/functions/rac-pad?backup=info&t=" + Date.now(), {
        headers: { Accept: "application/json" },
        cache: "no-store"
      });
      const data = await response.json().catch(() => null);
      backupNote.textContent = response.ok && data ? backupLabel(data) : "";
    } catch {
      backupNote.textContent = "";
    }
  }

  async function demoAction(button, body, busy, fallback) {
    button.disabled = true;
    showStatus(busy, "busy");
    try {
      const response = await fetch("/.netlify/functions/rac-pad", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(body)
      });
      const data = await response.json().catch(() => null);
      if (data && data.admin === false) {
        showStatus("You have to be an admin to do that.", "error");
        return null;
      }
      if (response.ok && data && data.ok === true) return data;
      if (response.status === 409 && data && data.needsConfirm) return data;
      showStatus(response.status === 401 ? "Your login expired. Log in again, then try again." : (data && data.error) || fallback, "error");
      return null;
    } catch {
      showStatus(fallback + " Check the connection and try again.", "error");
      return null;
    } finally {
      button.disabled = false;
    }
  }

  function updatedCount(report) {
    return Object.values(report || {}).reduce((sum, table) => sum + table.updated + table.recreated, 0);
  }

  async function reloadAfterDemo() {
    editors.forEach((session) => session.cancel());
    lastBody = "";
    await load();
  }

  async function fullRestore(button) {
    if (!window.confirm("Restore all RAC demo data to the saved backup?")) return;
    const data = await demoAction(button, { action: "restore", backup: "latest" }, "Restoring the backup…", "Could not restore the demo data.");
    if (!data) return;
    showStatus("Restored the backup: " + updatedCount(data.report) + " records updated.", "ok");
    await reloadAfterDemo();
  }

  async function demoReady(button) {
    if (!window.confirm("Get the demo ready? This restores the saved backup, moves every date up to today and clears transcripts, summaries and models viewed.")) return;
    const data = await demoAction(button, { action: "demoReady", backup: "latest" }, "Getting the demo ready…", "Could not get the demo ready.");
    if (!data) return;
    const days = Number(data.days) || 0;
    const moved = days ? "dates moved " + days + (Math.abs(days) === 1 ? " day" : " days") : "dates already current";
    showStatus("Demo ready: " + moved + ", " + updatedCount(data.report) + " records updated.", "ok");
    await reloadAfterDemo();
  }

  async function saveBackup(button) {
    if (!loggedIn) {
      showStatus("You have to be an admin to do that.", "error");
      return;
    }
    if (!window.confirm("Replace the saved backup with the data in Airtable right now?")) return;
    let data = await demoAction(button, { action: "saveBackup" }, "Saving the backup…", "Could not save the backup.");
    if (data && data.needsConfirm) {
      showStatus("");
      if (!window.confirm(data.error + " Save it as the backup anyway?")) return;
      data = await demoAction(button, { action: "saveBackup", force: true }, "Saving the backup…", "Could not save the backup.");
    }
    if (!data || !data.ok) return;
    backupNote.textContent = backupLabel(data.backup);
    showStatus("Backup saved.", "ok");
  }

  async function updateBackup(button) {
    if (!window.confirm("Move all dates up to today and save a new backup?")) return;
    let data = await demoAction(button, { action: "updateBackup" }, "Moving dates and saving the backup…", "Could not update the backup.");
    if (data && data.needsConfirm) {
      showStatus("");
      if (!window.confirm(data.error + " Move the dates and save it as the backup anyway?")) return;
      data = await demoAction(button, { action: "updateBackup", force: true }, "Moving dates and saving the backup…", "Could not update the backup.");
    }
    if (!data || !data.ok) return;
    backupNote.textContent = backupLabel(data.backup);
    const days = Number(data.days) || 0;
    const moved = days ? "Dates moved " + days + (Math.abs(days) === 1 ? " day" : " days") : "Dates already current";
    showStatus(moved + "; backup saved.", "ok");
    await reloadAfterDemo();
  }

  function openPanel(title, key, editable) {
    const existing = document.querySelector("#note-panel");
    if (existing) existing.querySelector("[data-close]").click();
    const panel = document.createElement("section");
    panel.className = "panel";
    panel.id = "note-panel";
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-label", title);
    const head = document.createElement("header");
    const heading = document.createElement("h3");
    heading.textContent = title;
    const tools = document.createElement("div");
    tools.className = "tools";
    const pencil = iconButton("edit", "Edit " + title);
    if (editable) tools.append(pencil);
    const close = document.createElement("button");
    close.type = "button";
    close.textContent = "Close";
    close.dataset.close = "";
    head.append(heading, tools, close);
    const body = document.createElement("div");
    body.className = "body";
    const value = document.createElement("p");
    value.textContent = text(board.customer[key]);
    body.append(value);
    panel.append(head, body);
    document.body.append(panel);
    const editor = editable && editInPlace({
      display: value,
      pencil,
      label: title,
      makeInput: () => {
        const area = document.createElement("textarea");
        area.value = board.customer[key] || "";
        area.setAttribute("aria-label", title);
        area.style.height = value.offsetHeight + "px";
        return area;
      },
      read: (area) => area.value,
      save: async (next) => {
        const result = await post({ customer: { [key]: next } });
        if (result.ok) {
          board.customer[key] = next;
          value.textContent = text(next);
        }
        return result;
      }
    });
    panelSync = () => {
      if (!value.isConnected) return;
      value.textContent = text(board.customer[key]);
    };
    close.addEventListener("click", () => {
      if (editor) editor.cancel();
      panelSync = null;
      panel.remove();
    });
    let offsetX = 0;
    let offsetY = 0;
    let dragging = false;
    head.addEventListener("pointerdown", (event) => {
      if (event.target.closest("button")) return;
      dragging = true;
      const rect = panel.getBoundingClientRect();
      panel.style.transform = "none";
      panel.style.left = rect.left + "px";
      panel.style.top = rect.top + "px";
      offsetX = event.clientX - rect.left;
      offsetY = event.clientY - rect.top;
      head.setPointerCapture(event.pointerId);
    });
    head.addEventListener("pointermove", (event) => {
      if (!dragging) return;
      panel.style.left = Math.max(8, event.clientX - offsetX) + "px";
      panel.style.top = Math.max(8, event.clientY - offsetY) + "px";
    });
    head.addEventListener("pointerup", () => {
      dragging = false;
    });
  }

  // Load the data before wiring the controls, so a missing control (for example a stale cached page) can't stop it.
  refreshEl.value = "0";
  load();
  restart();
  checkCall();
  window.setInterval(checkCall, CALL_CHECK_MS);

  const darkToggle = document.querySelector("#dark-mode");
  if (darkToggle) {
    darkToggle.checked = document.documentElement.classList.contains("dark");
    darkToggle.addEventListener("change", () => {
      document.documentElement.classList.toggle("dark", darkToggle.checked);
      try {
        localStorage.setItem("racpad-theme", darkToggle.checked ? "dark" : "light");
      } catch {}
    });
  }

  function onClick(selector, handler) {
    const element = document.querySelector(selector);
    if (element) element.addEventListener("click", () => handler(element));
  }

  onClick("#open-transcript", () => openPanel("AI Transcript", "transcript", false));
  onClick("#open-summary", () => openPanel("AI Summary", "summary", true));
  otherAgreements.addEventListener("change", () => {
    const next = otherAgreements.value;
    if (!next || !board || next === board.agreement) return;
    window.history.pushState(null, "", "?agreement=" + encodeURIComponent(next));
    showAgreement();
  });
  agreementPicker.addEventListener("change", () => {
    const next = agreementPicker.value;
    if (!next) return;
    window.history.pushState(null, "", "?agreement=" + encodeURIComponent(next));
    agreementPicker.value = "";
    showAgreement();
  });
  window.addEventListener("popstate", showAgreement);
  refreshEl.addEventListener("change", restart);
  function applyDemoPhoneMode(mode) {
    document.querySelectorAll("[data-demo-phone]").forEach((button) => {
      const active = mode !== "" && button.dataset.demoPhone === mode;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-pressed", active ? "true" : "false");
      button.disabled = active;
    });
  }

  async function showDemoPhones() {
    try {
      const response = await fetch("/.netlify/functions/rac-pad?demoPhones=1&t=" + Date.now(), {
        cache: "no-store",
        headers: { Accept: "application/json" }
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data) return;
      applyDemoPhoneMode(data.mode || "");
    } catch {}
  }

  async function setDemoPhones(button) {
    const mode = button.dataset.demoPhone;
    if (!mode || button.disabled || button.classList.contains("is-active")) return;
    const buttons = [...document.querySelectorAll("[data-demo-phone]")];
    const previous = buttons.find((item) => item.classList.contains("is-active"));
    buttons.forEach((item) => { item.disabled = true; });
    showStatus("Moving the demo phone…", "busy");
    try {
      const response = await fetch("/.netlify/functions/rac-pad", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ action: "demoPhones", mode })
      });
      const data = await response.json().catch(() => null);
      if (data && data.admin === false) {
        showStatus("You have to be an admin to do that.", "error");
        applyDemoPhoneMode(previous ? previous.dataset.demoPhone : "");
        return;
      }
      if (!response.ok || !data || data.ok !== true) {
        showStatus(response.status === 401 ? "Your login expired. Log in again, then try again." : (data && data.error) || "Could not move the demo phone.", "error");
        applyDemoPhoneMode(previous ? previous.dataset.demoPhone : "");
        return;
      }
      applyDemoPhoneMode(data.mode || mode);
      showStatus(data.mode === "pastDue" ? "Demo Past Due is active." : "Demo Pay Ext or Delivery is active.", "ok");
      await reloadAfterDemo();
    } catch {
      showStatus("Could not move the demo phone. Check the connection and try again.", "error");
      applyDemoPhoneMode(previous ? previous.dataset.demoPhone : "");
    }
  }

  onClick("#pad-home", () => { window.location.assign("/rac/pad/"); });
  onClick("#demo-full-restore", fullRestore);
  onClick("#demo-ready", demoReady);
  onClick("#demo-save-backup", saveBackup);
  onClick("#demo-update-backup", updateBackup);
  document.querySelectorAll("[data-demo-phone]").forEach((button) => {
    button.addEventListener("click", () => setDemoPhones(button));
  });
  if (loginToggle) loginToggle.addEventListener("change", () => setLoginRequired(loginToggle.checked));
  if (loginOpen) loginOpen.addEventListener("click", openLogin);
  if (loginLogout) loginLogout.addEventListener("click", logout);
  if (backupNote) showBackup();
  showDemoPhones();
  if (loginToggle && loginOpen) refreshLogin();
})();
