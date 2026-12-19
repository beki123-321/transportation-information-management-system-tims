(() => {
  const storageKey = "tims-inter-office-memo-v1";
  const fieldIds = ["organizationAm", "organizationEn", "titleAm", "recipient", "sender", "memoDate", "reference", "subject", "intro", "preparedBy", "checkedBy", "approvedBy"];
  const rows = document.querySelector("#tripRows");
  const saveStatus = document.querySelector("#saveStatus");
  let saveTimer;

  const defaultState = () => ({
    fields: Object.fromEntries(fieldIds.map(id => [id, document.getElementById(id).value])),
    rows: [{ driver: "", truck: "", origin: "", destination: "", remark: "" }],
    labels: [],
    signatures: { preparedBy: "", checkedBy: "", approvedBy: "" }
  });
  let state = defaultState();

  function collectState() {
    state.fields = Object.fromEntries(fieldIds.map(id => [id, document.getElementById(id).value]));
    state.rows = [...rows.querySelectorAll("tr")].map(row => Object.fromEntries(
      ["driver", "truck", "origin", "destination", "remark"].map(key => [key, row.querySelector(`[data-field="${key}"]`).value])
    ));
    state.labels = Object.fromEntries([...document.querySelectorAll(".signature-am")].map(label => [label.dataset.label, label.textContent]));
    return state;
  }

  function renderRows() {
    rows.replaceChildren();
    state.rows.forEach((entry, index) => {
      const row = document.createElement("tr");
      const number = document.createElement("th");
      number.scope = "row";
      number.className = "row-number";
      number.textContent = String(index + 1);
      row.append(number);
      [
        ["driver", "Driver name", "driverOptions"],
        ["truck", "Truck plate", "truckOptions"],
        ["origin", "Origin", ""],
        ["destination", "Destination", ""],
        ["remark", "Remark", ""]
      ].forEach(([key, label, list]) => {
        const cell = document.createElement("td");
        const input = document.createElement("input");
        input.className = "table-input";
        input.dataset.field = key;
        input.setAttribute("aria-label", `${label}, row ${index + 1}`);
        if (list) input.setAttribute("list", list);
        input.value = entry[key] || "";
        cell.append(input);
        row.append(cell);
      });
      rows.append(row);
    });
  }

  function rowComplete(row) {
    return ["driver", "truck", "origin", "destination"].every(key =>
      row.querySelector(`[data-field="${key}"]`).value.trim()
    );
  }

  function addBlankRow() {
    if (state.rows.length >= 100) return;
    state.rows.push({ driver: "", truck: "", origin: "", destination: "", remark: "" });
    renderRows();
    rows.lastElementChild.querySelector("input").focus();
  }

  function applyState() {
    fieldIds.forEach(id => {
      document.getElementById(id).value = state.fields[id] ?? "";
    });
    document.querySelectorAll(".signature-am").forEach(label => {
      const savedLabel = Array.isArray(state.labels)
        ? label.dataset.label === "approvedBy" ? state.labels[1] : ""
        : state.labels?.[label.dataset.label];
      if (savedLabel) label.textContent = savedLabel;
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
          ? parsed.rows.map(row => Object.fromEntries(["driver", "truck", "origin", "destination", "remark"].map(key => [key, String(row[key] || "")]))).slice(0, 100)
          : state.rows
      };
      if (state.fields.titleAm === "የውስጥ ጽሕፈት ማስታወሻ") {
        state.fields.titleAm = document.getElementById("titleAm").value;
      }
      if (!state.fields.checkedBy && parsed.fields?.signature) {
        state.fields.checkedBy = parsed.fields.signature;
      }
    }
  } catch (error) {
    state = defaultState();
  }
  window.TimsFormBridge = {
    formType: "panishform",
    getState: collectState,
    applyState(payload) {
      if (!payload || typeof payload !== "object") throw new Error("Invalid form data.");
      state = {
        ...state,
        ...payload,
        fields: { ...state.fields, ...(payload.fields || {}) },
        signatures: { ...state.signatures, ...(payload.signatures || {}) },
        rows: Array.isArray(payload.rows) && payload.rows.length
          ? payload.rows.map(row => Object.fromEntries(["driver", "truck", "origin", "destination", "remark"].map(key => [key, String(row[key] || "")]))).slice(0, 100)
          : state.rows,
        labels: payload.labels || state.labels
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
      const lastRow = rows.lastElementChild;
      if (lastRow && rowComplete(lastRow)) {
        addBlankRow();
      }
    }
    scheduleSave();
  });
  document.addEventListener("blur", event => {
    if (event.target.matches(".signature-label")) scheduleSave();
  }, true);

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
    scheduleSave();
  });
  document.querySelector("#newMemo").addEventListener("click", () => {
    if (!window.confirm("Start a new memo? The saved draft in this browser will be replaced.")) return;
    localStorage.removeItem(storageKey);
    window.location.reload();
  });
  document.querySelector("#printMemo").addEventListener("click", () => window.print());
})();