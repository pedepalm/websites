(function () {
  const model = document.body.getAttribute("data-model") || "";
  const cash = document.querySelector("#cash-price");
  const weekly = document.querySelector("#weekly-price");
  if (!model || !cash || !weekly) return;

  function money(value) {
    if (value == null || value === "") return "";
    const number = Number(value);
    if (!Number.isFinite(number)) return "";
    return number.toLocaleString("en-US", { style: "currency", currency: "USD" });
  }

  fetch("/.netlify/functions/rac-pad?model=" + encodeURIComponent(model), {
    headers: { Accept: "application/json" }
  })
    .then((response) => response.json())
    .then((data) => {
      const cashText = money(data && data.cash);
      const weeklyText = money(data && data.weekly);
      if (cashText) cash.textContent = cashText;
      if (weeklyText) weekly.textContent = weeklyText;
    })
    .catch(() => {});
})();
