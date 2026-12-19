(() => {
  const storageKey = "tims-operational-fee-form-v1";
  const fieldIds = ["organizationAm", "organizationEn", "titleAm", "recipient", "sender", "formDate", "reference", "subject", "origin", "destination", "preparedBy", "checkedBy", "approvedBy"];
  const rows = document.querySelector("#feeRows");
  const saveStatus = document.querySelector("#saveStatus");
  let state = {
    fields: Object.fromEntries(fieldIds.map(id => [id, document.getElementById(id).value])),
    rows: [{ driver: "", truck: "", loadingFee: "", unloadingFee: "" }],
    signatures: { preparedBy: "", checkedBy: "", approvedBy: "" }
  };
  let saveTimer;

  function collectState() {
    state.fields = Object.fromEntries(fieldIds.map(id => [id, document.getElementById(id).value]));
    state.rows = [...rows.querySelectorAll("tr")].map(row => Object.fromEntries(
      ["driver", "truck", "loadingFee", "unloadingFee"].map(key => [key, row.querySelector(`[data-field="${key}"]`).value])
    ));
    return state;
  }

  function formatAmount(value) {
    const amount = Number(value);
    return Number.isFinite(amount) ? amount.toLocaleString("en-ET", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "0.00";
  }

  function updateTotals() {
    let grandTotal = 0;
    rows.querySelectorAll("tr").forEach(row => {
      const loading = Number(row.querySelector('[data-field="loadingFee"]').value) || 0;
      const unloading = Number(row.querySelector('[data-field="unloadingFee"]').value) || 0;
      const total = loading + unloading;
      grandTotal += total;
      row.querySelector(".row-total").textContent = formatAmount(total);
    });
    document.querySelector("#grandTotal").textContent = formatAmount(grandTotal);
  }

  function renderRows() {
    rows.replaceChildren();
    state.rows.forEach((entry, index) => {
      const row = document.createElement("tr");
      const number = document.createElement("th");
      number.scope = "row";
      number.className = "number-col";
      number.textContent = String(index + 1);
      row.append(number);
      [
        ["driver", "Driver name", "text", "driverOptions"],
        ["truck", "Truck plate", "text", "truckOptions"],
        ["loadingFee", "Trailer loading fee", "number", ""],
        ["unloadingFee", "Trailer unloading fee", "number", ""]
      ].forEach(([key, label, type, list]) => {
        const cell = document.createElement("td");
        const input = document.createElement("input");
        input.className = "table-input";
        input.dataset.field = key;
        input.type = type;
        input.setAttribute("aria-label", `${label}, row ${index + 1}`);
        if (list) input.setAttribute("list", list);
        if (type === "number") {
          input.min = "0";
          input.step = "0.01";
          input.inputMode = "decimal";
        }
        input.value = entry[key] || "";
        cell.append(input);
        row.append(cell);
      });
      const totalCell = document.createElement("td");
      totalCell.className = "row-total";
      totalCell.setAttribute("aria-label", `Total for row ${index + 1}`);
      row.append(totalCell);
      rows.append(row);
    });
    updateTotals();
  }

  function rowComplete(row) {
    return ["driver", "truck", "loadingFee", "unloadingFee"].every(key =>
      row.querySelector(`[data-field="${key}"]`).value.trim() !== ""
    );
  }

  function addBlankRow() {
    if (state.rows.length >= 100) return;
    state.rows.push({ driver: "", truck: "", loadingFee: "", unloadingFee: "" });
    renderRows();
    rows.lastElementChild.querySelector("input").focus();
  }

  function applyState() {
    fieldIds.forEach(id => {
      document.getElementById(id).value = state.fields[id] ?? "";
    });
    ["preparedBy", "checkedBy", "approvedBy"].forEach(role => {
      const signed = Boolean(state.signatures?.[role]);
      const status = document.getElementById(`${role}Status`);
      status.textContent = signed ? "Digitally signed" : "Not digitally signed";
      status.classList.toggle("signed", signed);
    });
    renderRows();
  }

  function save() {
    try {
      localStorage.setItem(storageKey, JSON.stringify(collectState()));
      saveStatus.textContent = "Draft saved in this browser.";
      saveStatus.classList.remove("error");
    } catch (error) {
      saveStatus.textContent = "Could not save this draft in the browser.";
      saveStatus.classList.add("error");
    }
  }

  function scheduleSave() {
    saveStatus.textContent = "Unsaved changes…";
    clearTimeout(saveTimer);
    saveTimer = setTimeout(save, 350);
  }

  try {
    const saved = localStorage.getItem(storageKey);
    if (saved) {
      const parsed = JSON.parse(saved);
      state = {
        ...state,
        ...parsed,
        fields: { ...state.fields, ...(parsed.fields || {}) },
        signatures: { ...state.signatures, ...(parsed.signatures || {}) },
        rows: Array.isArray(parsed.rows) && parsed.rows.length
          ? parsed.rows.map(row => Object.fromEntries(["driver", "truck", "loadingFee", "unloadingFee"].map(key => [key, String(row[key] ?? "")]))).slice(0, 100)
          : state.rows
      };
    }
  } catch (error) {
    localStorage.removeItem(storageKey);
  }
  window.TimsFormBridge = {
    formType: "bonas",
    getState: collectState,
    applyState(payload) {
      if (!payload || typeof payload !== "object") throw new Error("Invalid form data.");
      state = {
        ...state,
        ...payload,
        fields: { ...state.fields, ...(payload.fields || {}) },
        signatures: { ...state.signatures, ...(payload.signatures || {}) },
        rows: Array.isArray(payload.rows) && payload.rows.length
          ? payload.rows.map(row => Object.fromEntries(["driver", "truck", "loadingFee", "unloadingFee"].map(key => [key, String(row[key] ?? "")]))).slice(0, 100)
          : state.rows
      };
      applyState();
      save();
    }
  };
  applyState();

  document.addEventListener("input", event => {
    if (event.target.id === "showEnglish") {
      document.body.classList.toggle("hide-english", !event.target.checked);
      return;
    }
    if (event.target.matches(".table-input")) {
      updateTotals();
      const lastRow = rows.lastElementChild;
      if (lastRow && rowComplete(lastRow)) {
        collectState();
        addBlankRow();
      }
    }
    scheduleSave();
  });
  document.querySelector("#showEnglish").addEventListener("change", event => {
    document.body.classList.toggle("hide-english", !event.target.checked);
  });
  document.querySelector("#addRow").addEventListener("click", () => {
    collectState();
    addBlankRow();
    scheduleSave();
  });
  document.querySelector("#removeRow").addEventListener("click", () => {
    if (rows.children.length <= 1) return;
    rows.lastElementChild.remove();
    collectState();
    updateTotals();
    scheduleSave();
  });
  document.querySelector("#newForm").addEventListener("click", () => {
    if (!window.confirm("Start a new form? The saved draft in this browser will be replaced.")) return;
    localStorage.removeItem(storageKey);
    window.location.reload();
  });
  document.querySelector("#printForm").addEventListener("click", () => window.print());
})();