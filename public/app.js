/* TIMS front end: data is kept in the browser (localStorage) until a real back end is connected. */
const $ = (s, e = document) => e.querySelector(s);
const $$ = (s, e = document) => [...e.querySelectorAll(s)];
const compact = v => new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 2 }).format(v);
const money = v => v.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const STATUS = ["Fuel", "On Garage at Field", "On Road", "On Garage in A/A", "Off Load", "Waiting for Driver", "Others (Utility)", "On Queue", "Insurance", "Ready"];
const COUNTS = [65, 34, 29, 23, 16, 4, 3, 2, 2, 3];
const COLOR = { Fuel: "warning", "On Garage at Field": "secondary", "On Road": "success", "On Garage in A/A": "secondary", "Off Load": "info",
  "Waiting for Driver": "danger", "Others (Utility)": "dark", "On Queue": "primary", Insurance: "danger", Ready: "primary",
  Active: "success", "On leave": "warning", ERTE: "primary", Outsource: "info" };
const CHART = ["#f59e0b", "#64748b", "#22c55e", "#94a3b8", "#06b6d4", "#ef4444", "#475569", "#3b82f6", "#f43f5e", "#6366f1"];
const SET = { available: 3843690.27, erte: 668384.39, out: 260445.45 };

/* Each module: [field, label, type, options, optional] */
const M = {
  trucks: { title: "Trucks", add: "Add truck", cols: [["plate", "Plate no."], ["type", "Type", "select", ["Isuzu FSR", "Sino Truck", "Iveco", "Howo", "Scania"]],
    ["capacity", "Capacity (t)", "number"], ["status", "Status", "select", STATUS], ["driver", "Driver", "text", null, 1]] },
  drivers: { title: "Drivers", add: "Add driver", cols: [["name", "Full name"], ["license", "License no."], ["phone", "Phone"], ["status", "Status", "select", ["Active", "On leave"]]] },
  customers: { title: "Customers", add: "Add customer", cols: [["name", "Name"], ["kind", "Type", "select", ["ERTE", "Outsource"]], ["phone", "Phone"], ["tonnage", "Tonnage (t)", "number"]] },
};

/* ---------- Data ---------- */
function seed() {
  const fn = ["Abebe", "Kebede", "Tesfaye", "Alemu", "Dawit", "Yonas", "Getachew", "Mulugeta", "Habtamu", "Solomon", "Biruk", "Henok"];
  const ln = ["Bekele", "Tadesse", "Assefa", "Girma", "Desta", "Worku", "Tilahun", "Mekonnen", "Abera", "Negash"];
  const types = M.trucks.cols[1][3], caps = [10, 20, 30, 40];
  const drivers = [...Array(259)].map((_, i) => ({ id: i + 1, name: `${fn[i % 12]} ${ln[(i * 3 + 1) % 10]}`, license: `DL-${20000 + i * 17}`,
    phone: "09" + String(10000000 + i * 7351), status: i % 25 === 24 ? "On leave" : "Active" }));
  const trucks = []; let i = 0;
  STATUS.forEach((s, k) => { for (let n = 0; n < COUNTS[k]; n++, i++)
    trucks.push({ id: i + 1, plate: `ET-${10000 + (i * 137) % 90000}`, type: types[i % 5], capacity: caps[i % 4], status: s, driver: s === "Waiting for Driver" ? "" : drivers[i].name }); });
  const names = ["Ethiopian Grain Trade", "Food Security Office", "Addis Flour Mills", "Red Cross Ethiopia", "WFP Ethiopia", "Dashen Agro", "Habesha Cement", "Awash Sugar", "Mesfin Industrial", "Kality Foods"];
  const customers = names.map((n, j) => ({ id: j + 1, name: n, kind: j % 3 === 0 ? "Outsource" : "ERTE", phone: "011" + String(1000000 + j * 91733), tonnage: 5000 + j * 3150 }));
  return { trucks, drivers, customers };
}
let DB; try { DB = JSON.parse(localStorage.getItem("tims.v1")); } catch (e) {}
DB = DB || seed();
const persist = () => localStorage.setItem("tims.v1", JSON.stringify(DB));
const T = { mod: "trucks", f: "", sort: null, dir: 1, page: 1, edit: null };
const modal = new bootstrap.Modal("#modal");
let chart;

/* ---------- Helpers ---------- */
function toast(msg) {
  const e = document.createElement("div");
  e.className = "toast align-items-center text-bg-dark border-0";
  e.innerHTML = `<div class="d-flex"><div class="toast-body">${msg}</div><button class="btn-close btn-close-white me-2 m-auto" data-bs-dismiss="toast"></button></div>`;
  $("#toasts").append(e);
  new bootstrap.Toast(e, { delay: 2500 }).show();
  e.addEventListener("hidden.bs.toast", () => e.remove());
}
function csv(name, head, rows) {
  const q = v => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const b = new Blob(["\ufeff" + [head, ...rows].map(r => r.map(q).join(",")).join("\n")], { type: "text/csv" });
  const a = document.createElement("a"); a.href = URL.createObjectURL(b); a.download = name + ".csv"; a.click();
}
const badge = v => `<span class="badge rounded-pill bg-${COLOR[v] || "secondary"}-subtle text-${COLOR[v] || "secondary"}-emphasis">${v}</span>`;
const cnt = s => DB.trucks.filter(t => t.status === s).length;

/* ---------- Sidebar counts and alerts ---------- */
function counts() {
  ["trucks", "drivers", "customers"].forEach(k => $("#n-" + k).textContent = DB[k].length);
  const free = DB.drivers.filter(d => d.status === "Active" && !DB.trucks.some(t => t.driver === d.name)).length;
  const a = [["bi-person-exclamation", "danger", cnt("Waiting for Driver"), "trucks waiting for a driver"],
             ["bi-shield-exclamation", "warning", cnt("Insurance"), "trucks in insurance"],
             ["bi-person-check", "success", free, "drivers free to assign"]].filter(x => x[2]);
  $("#al").innerHTML = a.map(([ic, c, n, t]) => `<div class="alert-row"><span class="kpi-ic bg-${c}-subtle text-${c}" style="width:2.2rem;height:2.2rem;font-size:1rem"><i class="bi ${ic}"></i></span><div><b>${n}</b> ${t}</div></div>`).join("") || `<div class="px-2 py-2 text-secondary">No alerts.</div>`;
  $("#alCount").textContent = a.filter(x => x[1] !== "success").length || "";
}

/* ---------- Dashboard ---------- */
function dash() {
  const N = DB.trucks.length, rem = SET.available - SET.erte - SET.out, w = v => (v / SET.available * 100).toFixed(2);
  const rows = STATUS.map(s => [s, cnt(s)]).filter(r => r[1]).sort((a, b) => b[1] - a[1]);
  const kpi = (ic, c, l, v) => `<div class="col-6 col-xl-3"><div class="card h-100"><div class="card-body d-flex align-items-center gap-3"><span class="kpi-ic bg-${c}-subtle text-${c}"><i class="bi ${ic}"></i></span><div><div class="text-secondary small">${l}</div><div class="fs-4 fw-bold">${v}</div></div></div></div></div>`;
  $("#view").innerHTML = `
  <div class="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-4">
    <div><h1 class="h4 fw-bold mb-0">Dashboard</h1><div class="text-secondary small">Fleet overview for ${new Date().toLocaleDateString(undefined, { dateStyle: "long" })}</div></div>
    <div class="d-flex gap-2"><button class="btn btn-outline-secondary" data-act="print"><i class="bi bi-printer"></i> Print</button>
    <button class="btn btn-primary" data-act="csvd"><i class="bi bi-download"></i> Export report</button></div>
  </div>
  <div class="row g-3 mb-3">
    ${kpi("bi-truck", "primary", "Trucks in fleet", N)}${kpi("bi-person-vcard", "danger", "Drivers", DB.drivers.length)}
    ${kpi("bi-geo-alt", "success", "Trucks on the road", cnt("On Road"))}${kpi("bi-hourglass-split", "warning", "Remaining tonnage", compact(rem) + " t")}
  </div>
  <div class="row g-3">
    <div class="col-lg-7"><div class="card h-100"><div class="card-body">
      <h2 class="h6 fw-bold mb-3">Daily truck status</h2>
      <div class="table-responsive"><table class="table align-middle mb-0"><thead><tr><th>Status</th><th>Trucks</th><th>Share of fleet</th></tr></thead><tbody>
      ${rows.map(([s, n]) => { const p = n / N * 100; return `<tr><td>${s}</td><td class="fw-semibold">${n}</td><td style="width:42%"><div class="d-flex align-items-center gap-2"><div class="progress flex-grow-1" style="height:8px"><div class="progress-bar bg-${COLOR[s]}" style="width:${p}%"></div></div><span class="small text-secondary" style="width:3.6rem">${p.toFixed(2)}%</span></div></td></tr>`; }).join("")}
      </tbody></table></div></div></div></div>
    <div class="col-lg-5"><div class="card h-100"><div class="card-body"><h2 class="h6 fw-bold mb-3">Fleet by status</h2><canvas id="ch" height="270"></canvas></div></div></div>
    <div class="col-12"><div class="card"><div class="card-body">
      <h2 class="h6 fw-bold mb-3">Tonnage progress</h2>
      <div class="progress mb-3" style="height:14px"><div class="progress-bar bg-success" style="width:${w(SET.erte)}%"></div><div class="progress-bar bg-info" style="width:${w(SET.out)}%"></div></div>
      <div class="row g-3">${[["Available", SET.available, "secondary"], ["Uplifted by ERTE", SET.erte, "success"], ["Uplifted by outsource", SET.out, "info"], ["Remaining", rem, "warning"]]
        .map(([l, v, c]) => `<div class="col-6 col-lg-3"><div class="small text-secondary"><i class="bi bi-circle-fill text-${c}" style="font-size:.6rem"></i> ${l}</div><div class="fs-5 fw-bold">${money(v)}</div></div>`).join("")}</div>
    </div></div></div>
  </div>`;
  if (chart) chart.destroy();
  Chart.defaults.color = getComputedStyle(document.body).color;
  chart = new Chart($("#ch"), { type: "doughnut", data: { labels: rows.map(r => r[0]), datasets: [{ data: rows.map(r => r[1]), backgroundColor: CHART, borderWidth: 0 }] },
    options: { cutout: "68%", plugins: { legend: { position: "bottom", labels: { boxWidth: 8, usePointStyle: true } } } } });
}

/* ---------- Lists (trucks, drivers, customers) ---------- */
function rows() {
  const m = M[T.mod], sel = m.cols.find(c => c[2] === "select"), q = $("#gq").value.trim().toLowerCase();
  let r = DB[T.mod].filter(x => (!T.f || x[sel[0]] === T.f) && (!q || m.cols.some(c => String(x[c[0]] ?? "").toLowerCase().includes(q))));
  if (T.sort) r = [...r].sort((a, b) => (a[T.sort] > b[T.sort] ? 1 : -1) * T.dir);
  return r;
}
function view() {
  const m = M[T.mod], sel = m.cols.find(c => c[2] === "select");
  $("#gq").placeholder = `Search ${m.title.toLowerCase()}`;
  $("#view").innerHTML = `
  <div class="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
    <div><h1 class="h4 fw-bold mb-0">${m.title}</h1><div class="text-secondary small" id="cnt"></div></div>
    <div class="d-flex gap-2">
      <select id="f" class="form-select"><option value="">All ${sel[1].toLowerCase()}</option>${sel[3].map(o => `<option>${o}</option>`).join("")}</select>
      <button class="btn btn-outline-secondary" data-act="csv"><i class="bi bi-download"></i> Export</button>
      <button class="btn btn-primary" data-act="add"><i class="bi bi-plus-lg"></i> ${m.add}</button>
    </div>
  </div>
  <div class="card"><div class="table-responsive" id="tbl"></div></div>`;
  $("#f").onchange = e => { T.f = e.target.value; T.page = 1; table(); };
  table();
}
function table() {
  const m = M[T.mod], r = rows(), pages = Math.max(1, Math.ceil(r.length / 10));
  T.page = Math.min(T.page, pages);
  const p = r.slice((T.page - 1) * 10, T.page * 10);
  $("#cnt").textContent = `${r.length} of ${DB[T.mod].length} records`;
  $("#tbl").innerHTML = `<table class="table table-hover align-middle mb-0"><thead><tr>
    ${m.cols.map(c => `<th data-act="sort" data-k="${c[0]}">${c[1]} ${T.sort === c[0] ? (T.dir > 0 ? "▴" : "▾") : ""}</th>`).join("")}<th class="text-end">Actions</th></tr></thead><tbody>
    ${p.map(x => `<tr>${m.cols.map(c => `<td>${c[2] === "select" ? badge(x[c[0]]) : c[2] === "number" ? money(x[c[0]]) : (x[c[0]] || "<span class='text-secondary'>-</span>")}</td>`).join("")}
      <td class="text-end text-nowrap"><button class="btn btn-sm btn-light" data-act="edit" data-id="${x.id}" aria-label="Edit"><i class="bi bi-pencil"></i></button>
      <button class="btn btn-sm btn-light text-danger" data-act="del" data-id="${x.id}" aria-label="Delete"><i class="bi bi-trash"></i></button></td></tr>`).join("")
      || `<tr><td colspan="${m.cols.length + 1}" class="text-center text-secondary py-5">No records match. Clear the search or filter.</td></tr>`}
    </tbody></table>
    <div class="d-flex justify-content-between align-items-center p-3 border-top"><span class="small text-secondary">Page ${T.page} of ${pages}</span>
    <div class="btn-group"><button class="btn btn-sm btn-outline-secondary" data-act="page" data-p="-1" ${T.page < 2 ? "disabled" : ""}><i class="bi bi-chevron-left"></i></button>
    <button class="btn btn-sm btn-outline-secondary" data-act="page" data-p="1" ${T.page >= pages ? "disabled" : ""}><i class="bi bi-chevron-right"></i></button></div></div>`;
}
function form(id) {
  const m = M[T.mod], r = id ? DB[T.mod].find(x => x.id === id) : {};
  T.edit = id || null;
  $("#mt").textContent = id ? "Edit record" : m.add;
  $("#mb").innerHTML = m.cols.map(([k, l, t, o, opt]) => `<div class="mb-3"><label class="form-label fw-medium">${l}</label>` +
    (t === "select" ? `<select class="form-select" name="${k}">${o.map(x => `<option ${r[k] === x ? "selected" : ""}>${x}</option>`).join("")}</select>`
      : `<input class="form-control" name="${k}" type="${t || "text"}" ${t === "number" ? 'min="0" step="any"' : ""} value="${r[k] ?? ""}" ${opt ? "" : "required"}>`) + `</div>`).join("");
  modal.show();
}
$("#fm").onsubmit = e => {
  e.preventDefault();
  const fd = new FormData(e.target), o = {}, a = DB[T.mod];
  M[T.mod].cols.forEach(([k, , t]) => o[k] = t === "number" ? +fd.get(k) : String(fd.get(k)).trim());
  if (T.edit) Object.assign(a.find(x => x.id === T.edit), o); else a.push({ id: Math.max(0, ...a.map(x => x.id)) + 1, ...o });
  persist(); modal.hide(); table(); counts(); toast("Saved");
};

/* ---------- Events ---------- */
document.addEventListener("click", e => {
  const b = e.target.closest("[data-act]"); if (!b) return;
  const { act, id, k, p } = b.dataset, m = M[T.mod];
  if (act === "add") form();
  if (act === "edit") form(+id);
  if (act === "del" && confirm("Delete this record? This cannot be undone.")) { DB[T.mod] = DB[T.mod].filter(x => x.id !== +id); persist(); table(); counts(); toast("Deleted"); }
  if (act === "sort") { T.dir = T.sort === k ? -T.dir : 1; T.sort = k; table(); }
  if (act === "page") { T.page += +p; table(); }
  if (act === "csv") csv(T.mod, m.cols.map(c => c[1]), rows().map(r => m.cols.map(c => r[c[0]])));
  if (act === "csvd") csv("daily-truck-status", ["Status", "Trucks", "Share of fleet %"], STATUS.filter(cnt).map(s => [s, cnt(s), (cnt(s) / DB.trucks.length * 100).toFixed(2)]));
  if (act === "print") print();
  if (act === "logout") toast("Log in will be added with the back end.");
  if (act === "reset" && confirm("Replace all data with the demo data?")) { localStorage.removeItem("tims.v1"); location.reload(); }
});
$("#gq").addEventListener("input", () => {
  if (!location.hash || location.hash === "#dashboard") location.hash = "#trucks";
  T.page = 1; if ($("#tbl")) table();
});
$("#menuBtn").onclick = () => $("#sidebar").classList.toggle("show");
$("#themeBtn").onclick = () => {
  const d = document.documentElement, t = d.dataset.bsTheme === "dark" ? "light" : "dark";
  d.dataset.bsTheme = t; localStorage.setItem("tims.theme", t); route();
};
function route() {
  const h = (location.hash || "#dashboard").slice(1), v = M[h] ? h : "dashboard";
  $$("#nav a").forEach(a => a.classList.toggle("active", a.dataset.v === v));
  $("#sidebar").classList.remove("show");
  if (v === "dashboard") { $("#gq").placeholder = "Search trucks, drivers, customers"; dash(); }
  else { if (T.mod !== v) { T.mod = v; T.f = ""; T.sort = null; T.page = 1; } view(); }
}
addEventListener("hashchange", () => { $("#gq").value = ""; route(); });
document.documentElement.dataset.bsTheme = localStorage.getItem("tims.theme") || "light";
counts(); route();