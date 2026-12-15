(function () {
  const model = document.body.getAttribute("data-model") || "";
  const rentToOwn = document.querySelector("#rto-price");
  const leaseToOwn = document.querySelector("#lto-price");
  if (!model || !rentToOwn || !leaseToOwn) return;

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
      const rentText = money(data && data.rentToOwn);
      const leaseText = money(data && data.leaseToOwn);
      if (rentText) rentToOwn.textContent = rentText;
      if (leaseText) leaseToOwn.textContent = leaseText;
    })
    .catch(() => {});
})();
