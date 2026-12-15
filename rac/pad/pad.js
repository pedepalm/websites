(function () {
  const status = document.querySelector("#status");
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
  const drafts = {};
  let board = null;

  function money(value) {
    if (value == null || value === "") return "—";
    const number = Number(value);
    if (!Number.isFinite(number)) return "—";
    return number.toLocaleString("en-US", { style: "currency", currency: "USD" });
  }

  function text(value) {
    return value ? String(value) : "—";
  }

  function showStatus(message) {
    status.textContent = message || "";
  }

  function agreementFromLocation() {
    const value = new URLSearchParams(window.location.search).get("agreement") || "";
    return /^[A-Za-z0-9-]{1,40}$/.test(value) ? value : "";
  }

  function pencilButton() {
    const pencil = document.createElement("button");
    pencil.type = "button";
    pencil.className = "icon";
    pencil.title = "Edit";
    pencil.setAttribute("aria-label", "Edit");
    pencil.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>';
    return pencil;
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
    const wrap = document.createElement("div");
    const caption = document.createElement("span");
    caption.className = "label";
    caption.textContent = label;
    const row = document.createElement("div");
    row.className = "field";
    const value = document.createElement("p");
    value.textContent = text(drafts[name]);
    const pencil = pencilButton();
    pencil.setAttribute("aria-label", "Edit " + label);
    pencil.addEventListener("click", () => {
      const input = document.createElement("input");
      input.value = drafts[name] || "";
      input.addEventListener("input", () => {
        drafts[name] = input.value;
      });
      row.replaceChild(input, value);
      pencil.hidden = true;
    });
    row.append(value, pencil);
    wrap.append(caption, row);
    return wrap;
  }

  function renderCustomer() {
    const customer = board.customer || {};
    rangeLow.textContent = text(customer.rangeLow);
    rangeHigh.textContent = text(customer.rangeHigh);
    customerFields.replaceChildren();
    editable.forEach(([name, label]) => {
      if (!Object.prototype.hasOwnProperty.call(drafts, name)) drafts[name] = customer[name] || "";
      customerFields.append(fieldNode(name, label));
    });
    const languageWrap = document.createElement("div");
    const languageLabel = document.createElement("span");
    languageLabel.className = "label";
    languageLabel.textContent = "Preferred Language";
    const languageRow = document.createElement("div");
    languageRow.className = "field";
    const languageValue = document.createElement("p");
    const language = String(customer.language || "");
    languageValue.textContent = text(language.charAt(0).toUpperCase() + language.slice(1));
    languageRow.append(languageValue);
    languageWrap.append(languageLabel, languageRow);
    customerFields.append(languageWrap);
    models.replaceChildren();
    (customer.models || []).forEach((model) => {
      const link = document.createElement("a");
      link.href = "/rac/" + encodeURIComponent(model);
      link.target = "_blank";
      link.rel = "noopener";
      link.textContent = model;
      models.append(link);
    });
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
      const returnedCell = document.createElement("td");
      const returnedWrap = document.createElement("div");
      returnedWrap.className = "row-actions";
      const returnedText = document.createElement("span");
      returnedText.textContent = line.returned ? "Yes" : "No";
      const pencil = pencilButton();
      pencil.setAttribute("aria-label", "Edit returned");
      pencil.addEventListener("click", () => {
        const select = document.createElement("select");
        ["No", "Yes"].forEach((choice) => {
          const option = document.createElement("option");
          option.value = choice;
          option.textContent = choice;
          if ((choice === "Yes") === line.returned) option.selected = true;
          select.append(option);
        });
        const save = document.createElement("button");
        save.type = "button";
        save.className = "primary";
        save.textContent = "Save";
        save.addEventListener("click", () => saveReturned(line.recordId, select.value === "Yes"));
        returnedWrap.replaceChildren(select, save);
      });
      returnedWrap.append(returnedText, pencil);
      returnedCell.append(returnedWrap);
      [photoCell, line.pid, line.model, String(line.inventory), line.deliveryStatus, line.deliveryDate, line.deliveryTime].forEach((value, index) => {
        if (index === 0) {
          agreementRow.append(photoCell);
          return;
        }
        const cell = document.createElement("td");
        cell.textContent = index === 6 && !value ? "" : text(value);
        agreementRow.append(cell);
      });
      agreementRow.append(returnedCell);
      agreementRows.append(agreementRow);

      const financialRow = document.createElement("tr");
      [line.pid, line.model, money(line.totalCost), money(line.balance), line.rate, line.schedule, money(line.nextAmount), line.nextDate, line.extended ? "Yes" : "No"].forEach((value) => {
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
  }

  async function load() {
    const agreement = agreementFromLocation();
    if (!agreement) {
      showStatus("Open an agreement from the address, such as /rac/pad?agreement=10001");
      return;
    }
    showStatus("");
    const response = await fetch("/.netlify/functions/rac-pad?agreement=" + encodeURIComponent(agreement), {
      headers: { Accept: "application/json" }
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      showStatus(data.error || "Could not load the agreement.");
      return;
    }
    board = data;
    Object.keys(drafts).forEach((key) => delete drafts[key]);
    editable.forEach(([name]) => {
      drafts[name] = (data.customer && data.customer[name]) || "";
    });
    drafts.transcript = (data.customer && data.customer.transcript) || "";
    drafts.summary = (data.customer && data.customer.summary) || "";
    render();
  }

  async function saveCustomer() {
    if (!board) return;
    showStatus("");
    const response = await fetch("/.netlify/functions/rac-pad", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        agreement: board.agreement,
        customer: {
          first: drafts.first || "",
          last: drafts.last || "",
          address: drafts.address || "",
          city: drafts.city || "",
          state: drafts.state || "",
          zip: drafts.zip || "",
          phone: drafts.phone || "",
          transcript: drafts.transcript || "",
          summary: drafts.summary || ""
        }
      })
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      showStatus(data.error || "Could not save.");
      return false;
    }
    await load();
    return true;
  }

  async function saveReturned(recordId, returned) {
    if (!board) return;
    showStatus("");
    const response = await fetch("/.netlify/functions/rac-pad", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ agreement: board.agreement, recordId, returned })
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      showStatus(data.error || "Could not save.");
      return;
    }
    await load();
  }

  function openPanel(title, key) {
    const existing = document.querySelector("#note-panel");
    if (existing) existing.remove();
    const panel = document.createElement("section");
    panel.className = "panel";
    panel.id = "note-panel";
    const head = document.createElement("header");
    const heading = document.createElement("h3");
    heading.textContent = title;
    const close = document.createElement("button");
    close.type = "button";
    close.textContent = "Close";
    close.addEventListener("click", () => panel.remove());
    head.append(heading, close);
    const body = document.createElement("div");
    body.className = "body";
    const value = document.createElement("p");
    value.textContent = drafts[key] || "—";
    const pencil = pencilButton();
    pencil.setAttribute("aria-label", "Edit " + title);
    pencil.addEventListener("click", () => {
      const area = document.createElement("textarea");
      area.value = drafts[key] || "";
      area.addEventListener("input", () => {
        drafts[key] = area.value;
      });
      const save = document.createElement("button");
      save.type = "button";
      save.className = "primary";
      save.textContent = "Save";
      save.addEventListener("click", async () => {
        const saved = area.value;
        if (!(await saveCustomer())) return;
        value.textContent = saved || "—";
        pencil.hidden = false;
        body.replaceChildren(value, pencil);
      });
      body.replaceChildren(area, save);
    });
    body.append(value, pencil);
    panel.append(head, body);
    document.body.append(panel);
    let offsetX = 0;
    let offsetY = 0;
    let dragging = false;
    head.addEventListener("pointerdown", (event) => {
      if (event.target === close) return;
      dragging = true;
      const rect = panel.getBoundingClientRect();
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

  document.querySelector("#save-customer").addEventListener("click", saveCustomer);
  document.querySelector("#open-transcript").addEventListener("click", () => openPanel("Last Transcript", "transcript"));
  document.querySelector("#open-summary").addEventListener("click", () => openPanel("Last Transcript Summary", "summary"));
  otherAgreements.addEventListener("change", () => {
    const next = otherAgreements.value;
    if (!next || !board || next === board.agreement) return;
    window.location.search = "?agreement=" + encodeURIComponent(next);
  });
  load().catch(() => showStatus("Could not load the agreement."));
})();
