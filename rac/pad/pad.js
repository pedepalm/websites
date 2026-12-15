(function () {
  const status = document.querySelector("#status");
  const refreshEl = document.querySelector("#pad-refresh");
  const agreementNumber = document.querySelector("#agreement-number");
  const storeId = document.querySelector("#store-id");
  const customerFields = document.querySelector("#customer-fields");
  const rangeLow = document.querySelector("#range-low");
  const rangeHigh = document.querySelector("#range-high");
  const models = document.querySelector("#models");
  const otherAgreements = document.querySelector("#other-agreements");
  const agreementRows = document.querySelector("#agreement-rows");
  const financialRows = document.querySelector("#financial-rows");
  const nextTotal = document.querySelector("#next-total");
  const balanceTotal = document.querySelector("#balance-total");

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
  const editors = new Set();
  let board = null;
  let lastBody = "";
  let loading = false;
  let timer = 0;
  let statusTimer = 0;
  let panelSync = null;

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
    status.textContent = message || "";
    status.classList.toggle("ok", kind === "ok");
    status.classList.toggle("busy", kind === "busy");
    if (kind === "ok") statusTimer = window.setTimeout(() => showStatus(""), 2500);
  }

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
    rangeLow.textContent = money(customer.rangeLow);
    rangeHigh.textContent = money(customer.rangeHigh);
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
      [line.pid, line.model, String(line.inventory), line.deliveryStatus, line.deliveryDate, line.deliveryTime].forEach((value, index) => {
        const cell = document.createElement("td");
        cell.textContent = index === 5 && !value ? "" : text(value);
        agreementRow.append(cell);
      });
      const returnedCell = document.createElement("td");
      returnedCell.append(returnedNode(line));
      agreementRow.append(returnedCell);
      agreementRows.append(agreementRow);

      const financialRow = document.createElement("tr");
      [line.pid, line.model, money(line.totalCost), money(line.balance), percent(line.rate), line.schedule, money(line.nextAmount), line.nextDate, line.extended ? "Yes" : "No"].forEach((value) => {
        const cell = document.createElement("td");
        cell.textContent = text(value);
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
  }

  function render() {
    agreementNumber.textContent = text(board.agreement);
    storeId.textContent = text(board.store);
    renderCustomer();
    renderLines();
    if (panelSync) panelSync();
  }

  async function load() {
    const agreement = agreementFromLocation();
    if (!agreement) {
      showStatus("Open an agreement from the address, such as /rac/pad?agreement=10001");
      return;
    }
    if (loading || editors.size) return;
    loading = true;
    try {
      const response = await fetch("/.netlify/functions/rac-pad?agreement=" + encodeURIComponent(agreement) + "&t=" + Date.now(), {
        cache: "no-store",
        headers: { Accept: "application/json" }
      });
      const body = await response.text();
      if (!response.ok) {
        let data = null;
        try {
          data = JSON.parse(body);
        } catch {
          data = null;
        }
        showStatus((data && data.error) || "Could not load the agreement.", "error");
        return;
      }
      if (editors.size || body === lastBody) return;
      board = JSON.parse(body);
      lastBody = body;
      if (status.textContent && !status.classList.contains("ok") && !status.classList.contains("busy")) showStatus("");
      render();
    } catch {
      showStatus("Could not load the agreement.", "error");
    } finally {
      loading = false;
    }
  }

  function restart() {
    window.clearInterval(timer);
    timer = 0;
    const seconds = Number(refreshEl.value);
    if (!(seconds >= 1 && seconds <= 5)) return;
    timer = window.setInterval(load, seconds * 1000);
  }

  async function fullRestore(button) {
    if (!board || !window.confirm("Restore all RAC demo data to backup1?")) return;
    button.disabled = true;
    showStatus("Restoring backup1…", "busy");
    try {
      const response = await fetch("/.netlify/functions/rac-pad", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ action: "restore", backup: "backup1" })
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data || data.ok !== true) {
        showStatus(response.status === 401 ? "Your login expired. Log in again, then restore." : (data && data.error) || "Could not restore the demo data.", "error");
        return;
      }
      const counts = Object.values(data.report || {}).reduce((sum, table) => ({
        updated: sum.updated + table.updated,
        recreated: sum.recreated + table.recreated
      }), { updated: 0, recreated: 0 });
      showStatus("Restored backup1: " + counts.updated + " updated, " + counts.recreated + " recreated.", "ok");
      editors.forEach((session) => session.cancel());
      lastBody = "";
      await load();
    } catch {
      showStatus("Could not restore the demo data. Check the connection and try again.", "error");
    } finally {
      button.disabled = false;
    }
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

  document.querySelector("#open-transcript").addEventListener("click", () => openPanel("Last Transcript", "transcript", false));
  document.querySelector("#open-summary").addEventListener("click", () => openPanel("Last Transcript Summary", "summary", true));
  otherAgreements.addEventListener("change", () => {
    const next = otherAgreements.value;
    if (!next || !board || next === board.agreement) return;
    window.location.search = "?agreement=" + encodeURIComponent(next);
  });
  refreshEl.addEventListener("change", restart);
  const restoreButton = document.querySelector("#demo-full-restore");
  restoreButton.addEventListener("click", () => fullRestore(restoreButton));
  refreshEl.value = "0";
  load();
  restart();
})();
