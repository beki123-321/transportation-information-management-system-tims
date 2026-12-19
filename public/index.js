/* TIMS - Transport Information Management System
   The interface loads and saves application state through api.php. */

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const fmt = n => Number(n).toLocaleString("en-US", { maximumFractionDigits: 2 });
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const todayISO = new Date().toISOString().slice(0, 10);
const num = v => (v === "" || v == null ? 0 : +v);

/* ================= 1. Pages (same fields as the old TIMS forms) =================
   field string: key|Label|type|flags   (type: n number, d date, t text area, s:module select, o:a/b/c select)
   flags: r required, h hidden in the table, x set by the system (not in the form)
   rows: values in field order, then optional approval state and who entered it */
const M = {};
const mod = (k, t, add, f, rows) => M[k] = { k, t, add, rows, f: f.split(";").map(s => { const [key, l, ty = "", fl = ""] = s.trim().split("|"); return { k: key, l, t: ty, r: fl.includes("r"), h: fl.includes("h"), x: fl.includes("x") }; }) };

mod("trucks", "Trucks", "Add truck", "plate|Plate number||r;type|Vehicle type|s:models|r;chassis|Chassis number||h;engine|Engine number||h;tyre|Tyre size||h;km|Service in KM|n|;price|Purchase price|n|h;prod|Production date|d|h;start|Service start date|d|", [
  ["A28446", "SINOTRUCK", "CH-1001", "EN-2001", "12R22.5", 182400, 3200000, "2023-04-05", "2023-05-01"],
  ["A28084", "SINOTRUCK", "CH-1002", "EN-2002", "12R22.5", 176250, 3200000, "2023-04-05", "2023-05-01"],
  ["A27981", "RENUELT", "CH-0903", "EN-1903", "11R22.5", 412800, 2600000, "2019-11-26", "2019-12-10"],
  ["A27955", "TRUCKER", "CH-0604", "EN-1604", "11R22.5", 538900, 1900000, "2006-07-26", "2006-08-20"],
  ["A28512", "SINOTRUCK", "CH-1005", "EN-2005", "12R22.5", 169700, 3200000, "2023-04-05", "2023-05-01", "waiting", "Record officer B"]]);
mod("models", "Truck models", "Add vehicle model", "name|Type / model name||r;company|Company||;prod|Production date|d|;comment|Comment|t|", [
  ["SINOTRUCK", "SINOTRUCK", "2023-04-05", "DE"], ["RENUELT", "RENUELT", "2019-11-26", "DE"], ["TRUCKER", "TRUCKER", "2006-07-26", ""], ["old", "old company producer", "2019-11-06", ""]]);
mod("drivers", "Drivers", "Add driver", "id|ID number||r;name|Full name||r;sex|Sex|o:Male/Female|r;birth|Birth date|d|rh;zone|Zone||h;woreda|Woreda||h;kebele|Kebele||h;house|House number||h;mobile|Mobile number||r;hired|Hired date|d|r", [
  ["D-0001", "Sample driver 1", "Male", "1988-04-17", "Addis Ababa", "Akaki", "02", "112", "09-00-000001", "2024-03-01"],
  ["D-0002", "Sample driver 2", "Male", "1981-02-12", "Adama", "Adama", "04", "35", "09-00-000002", "2023-08-15"],
  ["D-0003", "Sample driver 3", "Male", "1987-09-05", "Addis Ababa", "Lideta", "11", "00", "09-00-000003", "2025-01-10"],
  ["D-0004", "Sample driver 4", "Male", "1990-11-06", "Addis Ababa", "Akaki", "10", "07", "09-00-000004", "2022-05-02", "waiting", "Record officer A"]]);
mod("operations", "Operations", "Add operation", "id|Operation ID / requisition no.||r;customer|Customer name|s:customers|r;start|Starting date|d|r;region|Region name|s:regions|r;vol|Cargo volume in tone|n|;type|Cargo type|o:Commercial/Relief|r;tonkm|Tone KM|n|r;tariff|Tariff per ton KM|n|r", [
  ["003258", "DPPA", "2026-10-03", "TIGRAY", 2000, "Relief", 1000000, 6],
  ["003262", "DPPA", "2026-10-09", "AFAR", 4000, "Relief", 2400000, 6],
  ["ESL/UM/NCB/035/19/DJ-ASELA", "Ethiopian Shipping & Logistics", "2026-05-06", "DJIBOUTI", 2000, "Commercial", 1900000, 3.5],
  ["003259", "DPPA", "2026-10-03", "TIGRAY", 400, "Relief", 240000, 6, "waiting", "Record officer A"]]);
mod("regions", "Regions", "Add region", "name|Region name||r;comment|Comments|t|", [["OROMIA", ""], ["AFAR", ""], ["AMHARA", ""], ["TIGRAY", ""], ["DJIBOUTI", ""], ["ADDIS ABABA", ""], ["SNNPR", "includes all southern cities"]]);
mod("zones", "Zones", "Add zone", "name|Zone name||r;region|Region name|s:regions|r;comment|Comments|t|", [["E/SHWA", "OROMIA", ""], ["BORENA", "OROMIA", ""], ["AFEDIRA", "AFAR", ""], ["SOUTH GONDER", "AMHARA", ""]]);
mod("woredas", "Woredas", "Add woreda", "name|Woreda name||r;zone|Zone name|s:zones|r;comment|Comments|t|", [["ADAMA", "E/SHWA", ""], ["ABABOKSA", "AFEDIRA", ""], ["ADI ALI", "BORENA", ""]]);
mod("places", "Places", "Add place", "woreda|Woreda|s:woredas|r;name|Destination name||r;comment|Comments|t|", [
  ["ADAMA", "Adama", ""], ["ADAMA", "Abala", ""], ["ABABOKSA", "Megale", ""], ["ADI ALI", "Yalo", ""], ["ADAMA", "Nazreth", ""], ["ADAMA", "Addis Ababa", ""], ["ADAMA", "Djibouti", ""]]);
mod("distances", "Distances", "Add distance", "from|Origin place|s:places|r;to|Destination place|s:places|r;km|Distance in KM|n|r", [
  ["Adama", "Abala", 925], ["Adama", "Megale", 960], ["Adama", "Yalo", 638], ["Addis Ababa", "Nazreth", 92, "waiting", "Record officer B"]]);
mod("customers", "Customers", "Add customer", "name|Customer name||r;addr|Address||;office|Office no||;mobile|Mobile no||;remark|Remark|t|", [
  ["DPPA", "Addis Ababa", "011-000-0001", "09-00-000011", ""], ["Ethiopian Red Cross", "Addis Ababa", "", "", ""], ["FHI Ethiopia", "Addis Ababa", "", "", ""],
  ["Hadid Steel", "Addis Ababa", "", "09-00-000012", "No mobile on file", "returned", "Record officer A", "Please add the office number."]]);
mod("outsource", "Outsource customers", "Add outsource customer", "name|Customer name||r;addr|Address||;office|Office no||;mobile|Mobile no||;remark|Remark|t|", [
  ["Million Transport", "Nazreth", "", "09-00-000021", ""], ["Hailemariam Transport", "Nazreth", "", "09-00-000022", ""], ["Abel Solomon", "Addis Ababa", "", "09-00-000023", ""]]);
mod("performance", "Performance (ERTE)", "Add performance", "trip|Is that a trip?|o:Yes/No/Part of trip|r;load|Load type|o:Full load/Return load|rh;fo|FO number||r;op|Operation ID|s:operations|r;dt|Driver and truck|s:assign|r;date|Date dispatch|d|r;tons|Cargo volume in tone|n|r;from|Origin place|s:places|h;to|Destination place|s:places|r;dwc|Distance with cargo|n|h;dwoc|Distance without cargo|n|h;tonkm|Tone KM|n|r;litre|Fuel in litre|n|h;birr|Fuel in Birr|n|h;perdiem|Perdiem|n|h;opex|Operational expense|n|h;other|Other expenses|n|h;ret|Returned?|o:Not returned/Returned|;rdate|Returned date|d|h;comment|Comment|t|h", [
  ["Yes", "Full load", "0118406", "003258", "A28446 | Sample driver 1", "2026-10-09", 40, "Adama", "Abala", 925, 925, 37000, 1205, 216357.75, 12000, 2775, 14000, "Not returned", "", "", "waiting", "Record officer A"],
  ["Yes", "Full load", "0118436", "003262", "A28084 | Sample driver 2", "2026-10-09", 19.6, "Adama", "Megale", 960, 960, 18816, 1250, 112400, 12000, 2880, 14900, "Not returned", "", "", "waiting", "Record officer A"],
  ["Yes", "Full load", "0118435", "003262", "A27981 | Sample driver 3", "2026-10-09", 43.3, "Adama", "Yalo", 638, 638, 27625.4, 830, 149026.5, 12000, 957, 14900, "Not returned", "", "", "waiting", "Record officer B"],
  ["Yes", "Full load", "0118414", "003262", "A27955 | Sample driver 4", "2026-10-08", 43, "Adama", "Abala", 925, 925, 39775, 1262, 226592.1, 12000, 2775, 14900, "Returned", "2026-10-11", "", "approved", "Record officer B"],
  ["Yes", "Return load", "0118403", "003258", "A28084 | Sample driver 2", "2026-10-06", 40, "Abala", "Adama", 936, 430, 37440, 981, 176138.55, 12000, 1404, 14000, "Returned", "2026-10-09", "", "approved", "Record officer A"],
  ["Part of trip", "Full load", "0118417", "003262", "A28446 | Sample driver 1", "2026-10-02", 18.3, "Adama", "Abala", 925, 0, 16927.5, 0, 0, 0, 0, 0, "Returned", "2026-10-05", "", "approved", "Record officer A"]]);
mod("osperformance", "Performance (outsource)", "Add outsource performance", "trip|Is that a trip?|o:Yes/No/Part of trip|r;ctype|Cargo type|o:Commercial/Relief|rh;os|OS customer name|s:outsource|r;fo|FO number||r;op|Operation ID|s:operations|r;driver|Driver name||rh;plate|Plate number||r;date|Date dispatch|d|r;tons|Cargo volume in tone|n|r;tariff|Tariff|n|rh;from|Origin place|s:places|h;to|Destination place|s:places|r;dwc|Distance with cargo|n|h;dwoc|Distance without cargo|n|h;tonkm|Tone KM|n|r;comment|Comment|t|h", [
  ["Yes", "Commercial", "Million Transport", "57080", "ESL/UM/NCB/035/19/DJ-ASELA", "OS driver 1", "3/68709/05612", "2026-08-18", 43, 3.5, "Nazreth", "Djibouti", 790, 790, 33970, ""],
  ["Part of trip", "Commercial", "Hailemariam Transport", "57081", "ESL/UM/NCB/035/19/DJ-ASELA", "OS driver 2", "A27830/36466", "2026-08-18", 6.7, 3.5, "Nazreth", "Djibouti", 790, 790, 5293, "", "waiting", "Record officer B"]]);
mod("statuses", "Status", "Add daily status", "plate|Plate number||r;status|Status|s:statusgroups|r;date|Registered date|d|r", [
  ["A27979", "Fuel", "2026-04-08"], ["A28976", "Off load", "2026-04-08"], ["A28754", "On road", "2026-04-08"], ["A28753", "Waiting for driver", "2026-04-08"]]);
mod("statusgroups", "Status groups", "Add status group", "name|Name||r;group|Status group|o:Operational/Garage|r;comment|Comment|t|", [
  ["On road", "Operational", "Traveling on a loaded or empty line"], ["On garage in A/A", "Garage", "Under repair or maintenance in head office"], ["On queue", "Operational", "Waiting for loading cargo"],
  ["Insurance", "Garage", "Accident reported to the insurance company"], ["On garage at field", "Garage", "Garage or workshop in a branch office"], ["Road call", "Garage", "Stopped until the damage is repaired"],
  ["Off load", "Operational", "Stopped for unloading"], ["Load shortage", "Operational", "Stopped for lack of cargo"], ["Accident", "Garage", "Waiting for the garage"],
  ["Others (utility)", "Operational", ""], ["Fuel", "Operational", "Fuelling"], ["Waiting for driver", "Operational", "No driver available"]]);
mod("assign", "Truck driver assign", "Assign driver to truck", "plate|Plate number|s:trucks|r;driver|Driver name|s:drivers|r;recv|Date received|d|r;detach|Detach date|d|x;state|Status||x", [
  ["A28446", "Sample driver 1", "2026-07-11", "", "Attached"], ["A28084", "Sample driver 2", "2026-07-06", "", "Attached"], ["A27981", "Sample driver 3", "2026-06-22", "", "Attached"],
  ["A27955", "Sample driver 4", "2026-06-05", "", "Attached"], ["A28510", "Sample driver 1", "2023-06-09", "2026-06-26", "Detached"]]);

const PK = { models: "name", customers: "name", regions: "name", zones: "name", woredas: "name", places: "name", trucks: "plate", drivers: "name", operations: "id", outsource: "name", statusgroups: "name" };
const DEFAULT_STATUS = [["Fuel", 65], ["On garage at field", 34], ["On road", 29], ["On garage in A/A", 23], ["Off load", 16], ["Waiting for driver", 4], ["Others (utility)", 3], ["On queue", 2], ["Insurance", 2]];

/* ================= 2. Data store ================= */
let uid = 1, db;
const KEY = "tims-manager-v3";
function seed() {
  const d = { m: {}, prices: [
    { type: "Tariff per ton-KM (Birr)", name: "Relief cargo", value: 6, date: "2026-01-01" },
    { type: "Distance (KM)", name: "Addis Ababa to Nazreth", value: 92, date: "2026-01-01" }], daily: null };
  Object.values(M).forEach(m => d.m[m.k] = m.rows.map(r => {
    const o = { _id: uid++ }; m.f.forEach((f, i) => o[f.k] = r[i] ?? "");
    const n = m.f.length; o._st = r[n] || "approved"; o._by = r[n + 1] || "Record officer A"; if (r[n + 2]) o._note = r[n + 2]; return o;
  }));
  return d;
}
async function save() {
  try {
    const response = await fetch("api", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(db)
    });
    if (!response.ok) throw new Error("Database request failed");
    return true;
  } catch (error) {
    console.error(error);
    toast("Database save failed. Check the PHP and MySQL connection.");
    return false;
  }
}
async function initialize() {
  try {
    const response = await fetch("api", { cache: "no-store" });
    if (!response.ok) throw new Error("Database request failed");
    const result = await response.json();
    let state = result.state;
    if (!state) {
      try {
        const previous = JSON.parse(localStorage.getItem(KEY));
        if (previous && previous.m && previous.prices) state = previous;
      } catch (error) {
        console.warn("Could not read the previous browser data.", error);
      }
    }
    db = state || seed();
    uid = Math.max(1, ...Object.values(db.m).flat().map(r => r._id)) + 1;
    if (!result.state && await save()) localStorage.removeItem(KEY);
    go("home");
  } catch (error) {
    console.error(error);
    db = seed();
    uid = Math.max(1, ...Object.values(db.m).flat().map(r => r._id)) + 1;
    go("home");
    toast("Could not connect to the database. Changes will not be saved.");
  }
}
const rec = (k, id) => db.m[k].find(r => r._id == id);
const opts = src => src === "assign" ? db.m.assign.filter(a => a.state === "Attached").map(a => a.plate + " | " + a.driver) : db.m[src].map(r => r[PK[src]]);
const counts = () => db.daily ? Object.entries(Object.values(db.daily.map).reduce((a, s) => (a[s] = (a[s] || 0) + 1, a), {})).sort((a, b) => b[1] - a[1]) : DEFAULT_STATUS;

/* ================= 3. Helpers ================= */
function toast(msg) { $("#toastMsg").textContent = msg; bootstrap.Toast.getOrCreateInstance($("#toast"), { delay: 2800 }).show(); }
const cellVal = (f, v) => f.t === "n" && v !== "" ? fmt(v) : esc(v);
const pill = r => `<span class="pill ${r._st}">${{ waiting: "Waiting", approved: "Approved", returned: "Returned" }[r._st]}</span>${r._edited ? '<span class="pill edited">edited</span>' : ""}${r._note ? `<div class="note">${esc(r._note)}</div>` : ""}`;
const shown = m => m.f.filter(f => !f.h && !f.x || (f.x && m.k === "assign"));
function simpleTable(cols, rows, cls = "") {
  return `<table class="table align-middle ${cls}"><thead><tr>${cols.map((c, i) => `<th class="${rows[0] && typeof rows[0][i] === "number" ? "r" : ""}">${esc(c)}</th>`).join("")}</tr></thead><tbody>` +
    (rows.length ? rows.map(r => `<tr>${r.map(v => `<td class="${typeof v === "number" ? "r" : ""}">${typeof v === "number" ? fmt(v) : esc(v)}</td>`).join("")}</tr>`).join("") : `<tr><td colspan="${cols.length}" class="empty">No records found.</td></tr>`) + "</tbody></table>";
}
/* Real .xlsx with one sheet per entry (CSV fallback if the Excel library did not load) */
function exportExcel(file, sheets) {
  if (window.XLSX) {
    const wb = XLSX.utils.book_new();
    Object.entries(sheets).forEach(([name, rows]) => {
      const ws = XLSX.utils.aoa_to_sheet(rows);
      ws["!cols"] = rows[0].map((_, i) => ({ wch: Math.min(40, Math.max(10, ...rows.map(r => String(r[i] ?? "").length)) + 2) }));
      XLSX.utils.book_append_sheet(wb, ws, name.replace(/[\\/?*\[\]:]/g, " ").slice(0, 31));
    });
    XLSX.writeFile(wb, file + ".xlsx");
  } else {
    const csv = Object.values(sheets)[0].map(r => r.map(v => `"${String(v ?? "").replace(/"/g, '""')}"`).join(",")).join("\r\n");
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8" }));
    a.download = file + ".csv"; a.click(); URL.revokeObjectURL(a.href);
  }
  toast("Report downloaded.");
}
const modSheet = m => [[...m.f.map(f => f.l), "Approval", "Entered by", "Note"], ...db.m[m.k].map(r => [...m.f.map(f => r[f.k]), r._st, r._by, r._note || ""])];
function allSheets() {
  const s = { "Dashboard": [["Item", "Value"], ["Available trucks", ""], ["Number of drivers", ""], ["Active operations", ""], ["Total tonnage", ""], ["Uplifted tons ERTE", ""], ["Uplifted tons outsource", ""], ["Remaining tons", ""]],
    "Daily truck status": [["Status", "Number"], ...counts()] };
  Object.values(M).forEach(m => s[m.t] = modSheet(m));
  s["Prices and costs"] = [["Type", "Name or route", "Value", "Effective from"], ...db.prices.map(p => [p.type, p.name, p.value, p.date])];
  return s;
}

/* ================= 4. Menu (same as the old TIMS) ================= */
const REPORTS = []; /* filled in section 9 */
const MENU = () => [
  ["home", "Home", "bi-house-door"], ["approvals", "Approvals", "bi-check2-square"],
  [null, "Trucks", "bi-truck", [["m:trucks", "Trucks"], ["m:models", "Truck models"]]],
  ["m:drivers", "Driver", "bi-person-badge"],
  [null, "Operations", "bi-diagram-3", [["m:operations", "Operation"], ["m:regions", "Region"], ["m:zones", "Zone"], ["m:woredas", "Woreda"], ["m:places", "Place"], ["m:distances", "Distance"]]],
  ["m:customers", "Customers", "bi-people"], ["m:outsource", "Outsource customers", "bi-people"],
  [null, "Performance", "bi-speedometer2", [["m:performance", "ERTE"], ["m:osperformance", "Outsource"]]],
  [null, "Status", "bi-activity", [["m:statuses", "Status"], ["daily", "Daily status registration"], ["m:statusgroups", "Status group"]]],
  ["m:assign", "Truck driver assign", "bi-link-45deg"], ["prices", "Fuel price and costs", "bi-fuel-pump"],
  [null, "Reports", "bi-bar-chart-line", REPORTS.map(r => ["r:" + r.id, r.t])]];
let cur = "home", openGroup = "";
function renderMenu() {
  $("#nav").innerHTML = MENU().map(([id, t, ic, sub]) => sub
    ? `<button class="nl ${openGroup === t ? "open" : ""}" data-a="grp" data-t="${t}"><i class="bi ${ic}"></i>${t}<i class="bi bi-chevron-right chev"></i></button>
       <div class="sub ${openGroup === t ? "open" : ""}">${sub.map(([i2, t2]) => `<button class="nl ${i2 === cur ? "active" : ""}" data-go="${i2}">${t2}</button>`).join("")}</div>`
    : `<button class="nl ${id === cur ? "active" : ""}" data-go="${id}"><i class="bi ${ic}"></i>${t}${id === "approvals" ? '<span class="cnt" id="navBadge"></span>' : ""}</button>`).join("");
  badges();
}
function badges() {
  const n = Object.values(db.m).flat().filter(r => r._st === "waiting").length;
  const b = $("#navBadge"); if (b) { b.textContent = n; b.style.display = n ? "" : "none"; }
  $("#bell").textContent = n; $("#bell").style.display = n ? "" : "none";
}
function go(view) {
  cur = view;
  const g = MENU().find(x => x[3] && x[3].some(s => s[0] === view)); if (g) openGroup = g[1];
  renderMenu(); $("#sidebar").classList.remove("open"); window.scrollTo(0, 0);
  if (view === "home") home(); else if (view === "approvals") approvals(); else if (view === "prices") prices();
  else if (view === "daily") daily(); else if (view.startsWith("m:")) listPage(view.slice(2)); else if (view.startsWith("r:")) reportPage(view.slice(2));
}

/* ================= 5. Home (copy of the old dashboard + approvals) ================= */
function home() {
  const c = counts(), total = c.reduce((s, x) => s + x[1], 0), w = Object.values(db.m).flat();
  const kpi = (ic, col, l) => `<div class="kpi"><div class="ic c-${col}"><i class="bi ${ic}"></i></div><div class="lb"><span>${l}</span><i class="u-${col}"></i></div></div>`;
  const stat = (ic, col, l) => `<div class="box stat"><div class="ic c-${col}"><i class="bi ${ic}"></i></div><div><span>${l}</span></div></div>`;
  const waiting = w.filter(r => r._st === "waiting"), ret = w.filter(r => r._st === "returned").length;
  const fuel = db.prices.filter(p => p.type.startsWith("Fuel")).sort((a, b) => b.date.localeCompare(a.date))[0], tar = db.prices.filter(p => p.type.startsWith("Tariff")).sort((a, b) => b.date.localeCompare(a.date))[0];
  const last = [...db.m.statuses].sort((a, b) => b.date.localeCompare(a.date));
  $("#view").innerHTML = `
  <div class="head"><div><div class="crumb">Home</div><h1>Dashboard</h1></div>
    <div class="tools"><button class="btn btn-primary" data-a="allxlsx"><i class="bi bi-file-earmark-excel me-1"></i>Download all information (Excel)</button>
    <button class="btn btn-outline-primary" onclick="window.print()"><i class="bi bi-printer me-1"></i>Print dashboard</button></div></div>
  <div class="box kpis">${kpi("bi-truck", "blue", "Available<br>Trucks")}${kpi("bi-clipboard", "red", "Number of<br>Drivers")}${kpi("bi-journal-check", "green", "Active<br>Operation")}${kpi("bi-box-seam", "amber", "Total<br>Tonage")}</div>
  <div class="row g-3">
    <div class="col-lg-3"><div class="vstack gap-3">${stat("bi-envelope", "red", "Available tone")}${stat("bi-calendar-check", "green", "Uplifted tone ERTE")}${stat("bi-calendar-check", "green", "Uplifted tone outsource")}${stat("bi-send", "amber", "Remaining tone")}</div></div>
    <div class="col-lg-5"><div class="box h-100"><div class="d-flex justify-content-between"><strong>Daily truck status</strong><span class="muted">${db.daily ? db.daily.date : "2026-04-08"}</span></div>
      <table class="table table-sm align-middle mt-2"><thead><tr><th>#</th><th>Status</th><th>Number</th><th>%</th></tr></thead><tbody>${c.map(([n, v], i) => `<tr><td>${i + 1}</td><td>${esc(n)}</td><td>${v}</td><td>${(v / total * 100).toFixed(2)}% <span class="bar mt-1"><b style="width:${v / total * 100}%"></b></span></td></tr>`).join("")}</tbody></table></div></div>
    <div class="col-lg-4"><div class="vstack gap-3">
      <div class="box"><div class="t-title">Truck current Status</div><dl class="kv"><dt>Returned</dt><dd>4295</dd><dt>Not returned</dt><dd>16022</dd><dt>All</dt><dd>20317</dd></dl></div>
      <div class="box"><div class="t-title">Today Status</div><dl class="kv"><dt>Waiting for your approval</dt><dd>${waiting.length}</dd><dt>Returned to record officer</dt><dd>${ret}</dd><dt>Approved records</dt><dd>${w.filter(r => r._st === "approved").length}</dd></dl></div>
    </div></div>
  </div>
  <div class="row g-3 mt-0">
    <div class="col-lg-8"><div class="box"><div class="d-flex justify-content-between align-items-center mb-2"><div class="t-title mb-0">Waiting for your approval</div><button class="btn btn-sm btn-outline-primary" data-go="approvals">See all</button></div>
      ${waiting.length ? `<table class="table align-middle"><tbody>${waiting.slice(0, 5).map(r => { const k = ownerOf(r); return `<tr><td><strong>${M[k].t}</strong></td><td>${summary(k, r)}</td><td>${esc(r._by)}</td><td class="r text-nowrap">${actions(k, r)}</td></tr>`; }).join("")}</tbody></table>` : '<p class="muted mb-0">Nothing is waiting for approval.</p>'}</div></div>
    <div class="col-lg-4"><div class="vstack gap-3">
      <div class="box"><div class="t-title">Truck status of ${last[0] ? last[0].date : "today"}</div>${last.filter(r => r.date === (last[0] || {}).date).slice(0, 8).map(r => `<span class="chip">${esc(r.plate)}: ${esc(r.status)}</span>`).join("") || '<span class="muted">No status yet.</span>'}</div>
      <div class="box"><div class="t-title">Latest prices you added</div><dl class="kv"><dt>Fuel per litre</dt><dd>${fuel ? fmt(fuel.value) + " Birr" : "Not set"}</dd><dt>Tariff per ton-KM</dt><dd>${tar ? fmt(tar.value) + " Birr" : "Not set"}</dd></dl></div>
    </div></div>
  </div>`;
}
const ownerOf = r => Object.keys(db.m).find(k => db.m[k].includes(r));
const summary = (k, r) => esc(M[k].f.filter(f => !f.h && !f.x).slice(0, 3).map(f => r[f.k]).join(" | "));
const actions = (k, r) => `<button class="btn btn-sm btn-outline-primary" data-a="edit" data-k="${k}" data-id="${r._id}">Edit</button>` + (r._st === "waiting" ?
  ` <button class="btn btn-sm btn-primary" data-a="approve" data-k="${k}" data-id="${r._id}">Approve</button> <button class="btn btn-sm btn-outline-primary" data-a="suggest" data-k="${k}" data-id="${r._id}">Suggest</button>` : "");

/* ================= 6. Approvals ================= */
let aTab = "waiting";
function approvals() {
  const rows = Object.keys(db.m).flatMap(k => db.m[k].filter(r => r._st === aTab).map(r => [k, r]));
  const n = s => Object.values(db.m).flat().filter(r => r._st === s).length;
  $("#view").innerHTML = `<div class="head"><div><div class="crumb">Home / Approvals</div><h1>Approvals</h1><p class="muted mb-0">Data entered by record officers. Approve it, edit it, or send a suggestion back.</p></div>
    <div class="btn-group">${[["waiting", "Waiting"], ["returned", "Returned to officer"], ["approved", "Approved"]].map(([s, t]) => `<button class="btn btn-outline-primary ${aTab === s ? "active" : ""}" data-a="tab" data-s="${s}">${t} (${n(s)})</button>`).join("")}</div></div>
    <div class="box"><div class="table-responsive"><table class="table align-middle"><thead><tr><th>Page</th><th>Record</th><th>Entered by</th><th>Status</th><th class="r">Action</th></tr></thead><tbody>
    ${rows.length ? rows.map(([k, r]) => `<tr><td>${M[k].t}</td><td>${summary(k, r)}</td><td>${esc(r._by)}</td><td>${pill(r)}</td><td class="r text-nowrap">${actions(k, r)}</td></tr>`).join("") : '<tr><td colspan="5" class="empty">No records here.</td></tr>'}</tbody></table></div></div>`;
}

/* ================= 7. Generic list page (same columns as the old lists) ================= */
const LS = {};
const ls = k => LS[k] ??= { q: "", size: 10, page: 1, sort: "", dir: 1, flt: "all" };
function listPage(k) {
  const m = M[k], s = ls(k), n = f => db.m[k].filter(r => f === "all" || r._st === f).length;
  $("#view").innerHTML = `<div class="head"><div><div class="crumb">Home / ${m.t}</div><h1>${m.t}</h1></div>
    <div class="tools"><button class="btn btn-outline-primary" data-a="${k === "statuses" ? "godaily" : "add"}" data-k="${k}"><i class="bi bi-plus-lg me-1"></i>${m.add}</button>
    <button class="btn btn-primary" data-a="xlsx" data-k="${k}"><i class="bi bi-file-earmark-excel me-1"></i>Excel</button>
    <button class="btn btn-outline-primary" onclick="window.print()"><i class="bi bi-printer me-1"></i>Print</button></div></div>
    <div class="box"><div class="tools justify-content-between mb-3">
      <div class="btn-group">${[["all", "All"], ["waiting", "Waiting"], ["approved", "Approved"], ["returned", "Returned"]].map(([f, t]) => `<button class="btn btn-outline-primary btn-sm ${s.flt === f ? "active" : ""}" data-a="flt" data-k="${k}" data-f="${f}">${t} (${n(f)})</button>`).join("")}</div>
      <div class="tools"><label class="muted">Show <select class="form-select form-select-sm d-inline-block w-auto" data-a="size" data-k="${k}">${[10, 25, 50].map(x => `<option ${x === s.size ? "selected" : ""}>${x}</option>`).join("")}</select> entries</label>
      <input class="form-control form-control-sm" style="width:180px" placeholder="Search" aria-label="Search" data-a="q" data-k="${k}" value="${esc(s.q)}"></div></div>
      <div class="table-responsive" id="tbl"></div><div class="pager" id="pager"></div></div>`;
  listBody(k);
}
function listBody(k) {
  const m = M[k], s = ls(k), cols = shown(m);
  let list = db.m[k].filter(r => (s.flt === "all" || r._st === s.flt) && Object.values(r).join(" ").toLowerCase().includes(s.q.toLowerCase()));
  if (s.sort) list = [...list].sort((a, b) => (typeof a[s.sort] === "number" ? a[s.sort] - b[s.sort] : String(a[s.sort]).localeCompare(String(b[s.sort]))) * s.dir);
  const pages = Math.max(1, Math.ceil(list.length / s.size)); s.page = Math.min(s.page, pages);
  const from = (s.page - 1) * s.size, part = list.slice(from, from + s.size);
  $("#tbl").innerHTML = `<table class="table align-middle"><thead><tr><th>No</th>${cols.map(f => `<th data-a="sort" data-k="${k}" data-f="${f.k}" class="${f.t === "n" ? "r" : ""}">${f.l}${s.sort === f.k ? (s.dir > 0 ? " \u25B2" : " \u25BC") : ""}</th>`).join("")}<th>Entered by</th><th>Approval</th><th class="r">Action</th></tr></thead><tbody>` +
    (part.length ? part.map((r, i) => `<tr><td>${from + i + 1}</td>${cols.map(f => `<td class="${f.t === "n" ? "r" : ""}">${cellVal(f, r[f.k])}</td>`).join("")}<td>${esc(r._by)}</td><td>${pill(r)}</td><td class="r text-nowrap">${actions(k, r)}</td></tr>`).join("")
      : `<tr><td colspan="${cols.length + 4}" class="empty">No records found.</td></tr>`) + "</tbody></table>";
  const pg = [...Array(pages)].map((_, i) => i + 1).filter(p => p === 1 || p === pages || Math.abs(p - s.page) < 2);
  $("#pager").innerHTML = `<span>Showing ${list.length ? from + 1 : 0} to ${from + part.length} of ${list.length} entries</span><span class="d-flex gap-1">
    <button class="btn btn-outline-primary" data-a="page" data-k="${k}" data-p="${s.page - 1}" ${s.page < 2 ? "disabled" : ""}>Previous</button>
    ${pg.map(p => `<button class="btn ${p === s.page ? "btn-primary" : "btn-outline-primary"}" data-a="page" data-k="${k}" data-p="${p}">${p}</button>`).join("")}
    <button class="btn btn-outline-primary" data-a="page" data-k="${k}" data-p="${s.page + 1}" ${s.page >= pages ? "disabled" : ""}>Next</button></span>`;
}

/* ================= 8. Add / edit form, approve, suggest ================= */
let form = { k: "", id: null };
function control(f, v) {
  const id = "f_" + f.k, rq = f.r ? " required" : "";
  if (f.t.startsWith("s:") || f.t.startsWith("o:")) {
    const o = f.t[0] === "s" ? opts(f.t.slice(2)) : f.t.slice(2).split("/");
    return `<select class="form-select" id="${id}"${rq}><option value="">Select one</option>${o.map(x => `<option ${x == v ? "selected" : ""}>${esc(x)}</option>`).join("")}</select>`;
  }
  if (f.t === "t") return `<textarea class="form-control" id="${id}" rows="2">${esc(v)}</textarea>`;
  const type = f.t === "n" ? "number" : f.t === "d" ? "date" : "text";
  return `<input class="form-control" type="${type}"${f.t === "n" ? ' step="any" min="0"' : ""} id="${id}"${rq} value="${esc(v)}">`;
}
function openForm(k, id) {
  const m = M[k], r = id ? rec(k, id) : {}; form = { k, id };
  $("#formTitle").textContent = id ? "Edit: " + m.t : m.add;
  $("#formBody").innerHTML = m.f.filter(f => !f.x).map(f => `<div class="${f.t === "t" ? "col-12" : "col-md-6"}"><label class="form-label" for="f_${f.k}">${f.l}${f.r ? " *" : ""}</label>${control(f, r[f.k] ?? "")}</div>`).join("");
  $("#formTools").innerHTML = k === "performance" || k === "osperformance" ? '<button type="button" class="btn btn-outline-primary btn-sm" data-a="calcd">Calculate distance</button><button type="button" class="btn btn-outline-primary btn-sm" data-a="calck">Calculate ton-KM</button>' : "";
  bootstrap.Modal.getOrCreateInstance($("#formModal")).show();
}
function calcDistance() {
  const a = $("#f_from").value, b = $("#f_to").value;
  const d = db.m.distances.find(x => (x.from === a && x.to === b) || (x.from === b && x.to === a));
  if (!d) return toast("No distance saved for these two places. Add it in Operations > Distance.");
  $("#f_dwc").value = d.km; $("#f_dwoc").value = d.km; toast("Distance: " + fmt(d.km) + " KM");
}
function calcTonKm() { $("#f_tonkm").value = +(num($("#f_tons").value) * num($("#f_dwc").value)).toFixed(2); }
$("#formEl").addEventListener("submit", async e => {
  e.preventDefault();
  const { k, id } = form, m = M[k], v = {};
  m.f.filter(f => !f.x).forEach(f => { const x = $("#f_" + f.k).value.trim(); v[f.k] = f.t === "n" && x !== "" ? +x : x; });
  if (id) { Object.assign(rec(k, id), v, { _edited: true }); }
  else {
    const o = { _id: uid++, ...v, _st: "approved", _by: "Transport manager" };
    if (k === "assign") { db.m.assign.forEach(a => { if (a.state === "Attached" && (a.plate === v.plate || a.driver === v.driver)) { a.state = "Detached"; a.detach = v.recv; } }); o.detach = ""; o.state = "Attached"; }
    db.m[k].push(o);
  }
  if (!(await save())) return;
  bootstrap.Modal.getInstance($("#formModal")).hide(); badges(); go(cur); toast("Saved.");
});
$("#sugForm").addEventListener("submit", async e => {
  e.preventDefault(); const r = rec(form.k, form.id);
  r._st = "returned"; r._note = $("#sugText").value.trim();
  if (!(await save())) return;
  bootstrap.Modal.getInstance($("#sugModal")).hide(); badges(); go(cur); toast("Suggestion sent to " + r._by + ".");
});

/* ================= 9. Reports (the 12 old reports + all information) ================= */
const sum = (l, f) => l.reduce((s, x) => s + num(f(x)), 0);
function perf(f) {
  return db.m.performance.filter(p => p._st === "approved" && (!f.f || p.date >= f.f) && (!f.t || p.date <= f.t)).map(p => {
    const [plate, driver] = (p.dt || "").split(" | "), tr = db.m.trucks.find(t => t.plate === plate), op = db.m.operations.find(o => o.id === p.op), tariff = op ? +op.tariff : 0;
    return { ...p, plate, driver, model: tr ? tr.type : "", tariff, trips: p.trip === "Yes" ? 1 : 0, rev: num(p.tonkm) * tariff, exp: num(p.birr) + num(p.perdiem) + num(p.opex) + num(p.other) };
  });
}
const MC = ["Trip", "Tonage", "TonKM", "DWC", "DWOC", "fuel/Birr", "perdiem", "Operating Exp.", "Other Exp.", "Revenue", "Total Exp"];
const ms = l => [sum(l, x => x.trips), sum(l, x => x.tons), sum(l, x => x.tonkm), sum(l, x => x.dwc), sum(l, x => x.dwoc), sum(l, x => x.birr), sum(l, x => x.perdiem), sum(l, x => x.opex), sum(l, x => x.other), sum(l, x => x.rev), sum(l, x => x.exp)];
function grp(l, keys, labels) {
  const g = {}; l.forEach(x => (g[keys(x).join("|")] ??= { k: keys(x), l: [] }).l.push(x));
  return { cols: [...labels, ...MC], rows: Object.values(g).map(x => [...x.k, ...ms(x.l)]).sort((a, b) => b[labels.length + 1] - a[labels.length + 1]) };
}
const dayDiff = (a, b) => Math.round((new Date(b) - new Date(a)) / 864e5);
const free = (list, key, who) => list.filter(x => !db.m.assign.some(a => a.state === "Attached" && a[who] === x[key])).map(x => {
  const d = db.m.assign.filter(a => a[who] === x[key] && a.detach).map(a => a.detach).sort().pop(); return [who === "plate" ? "Truck" : "Driver", x[key], d || "-"]; });
const REP = [
  ["driver", "Performance by a driver", "dft", f => grp(perf(f).filter(x => !f.d || x.driver === f.d), x => [x.driver, x.plate], ["Driver name", "Plate"])],
  ["drivers", "Performance of all drivers", "ftv", f => f.v === "no" ? grp(perf(f), x => [x.driver], ["Driver name"]) : grp(perf(f), x => [x.driver, x.plate], ["Driver name", "Plate"])],
  ["truck", "Performance by truck", "pft", f => grp(perf(f).filter(x => !f.p || x.plate === f.p), x => [x.plate], ["Plate"])],
  ["trucks", "Performance of all trucks", "ft", f => grp(perf(f), x => [x.plate], ["Plate"])],
  ["operation", "Operation & performance", "ft", f => { const l = perf({}); return { cols: ["Operation ID", "Client", "Start date", "Cargo volume", "Tone KM", "Lifted tone ERTE", "Remaining tone", "Cargo type", "Tariff", "Revenue", "%", "Status"],
    rows: db.m.operations.filter(o => (!f.f || o.start >= f.f) && (!f.t || o.start <= f.t)).map(o => { const lf = sum(l.filter(x => x.op === o.id), x => x.tons), rm = num(o.vol) - lf; return [o.id, o.customer, o.start, num(o.vol), num(o.tonkm), lf, rm, o.type, num(o.tariff), num(o.tonkm) * num(o.tariff), num(o.vol) ? +(lf / o.vol * 100).toFixed(1) + "%" : "0%", rm > 0 ? "Active" : "Completed"]; }) }; }],
  ["statusdate", "Status by date", "pft", f => ({ cols: ["Plate", "Status", "Date"], rows: db.m.statuses.filter(s => (!f.p || s.plate === f.p) && (!f.f || s.date >= f.f) && (!f.t || s.date <= f.t)).map(s => [s.plate, s.status, s.date]) })],
  ["statusall", "Status of all", "ft", f => { const c = {}; db.m.statuses.filter(s => (!f.f || s.date >= f.f) && (!f.t || s.date <= f.t)).forEach(s => c[s.status] = (c[s.status] || 0) + 1); return { cols: ["Status", "Trucks"], rows: Object.entries(c) }; }],
  ["model", "Performance by model", "ft", f => grp(perf(f), x => [x.model], ["Model"])],
  ["datediff", "Dispatch and return date", "ftn", f => ({ cols: ["FO", "Plate", "Origin", "Destination", "Total KM", "Dispatch date", "Returned date", "Difference"],
    rows: perf(f).slice(0, +f.n || 25).map(x => [x.fo, x.plate, x.from, x.to, num(x.dwc) + num(x.dwoc), x.date, x.rdate || "", x.rdate ? dayDiff(x.date, x.rdate) + " days" : "Not returned"]) })],
  ["details", "Performance details", "ft", f => ({ cols: ["Driver", "Plate", "Model", "FO", "Date dispatch", "Destination", "Operation", "Trip", "Tonage", "TonKM", "DWC", "DWOC", "Fuel/Litre", "Fuel/Birr", "Perdiem", "Operating Exp.", "Other Exp.", "Total Exp", "Revenue", "Op profit"],
    rows: perf(f).map(x => [x.driver, x.plate, x.model, x.fo, x.date, x.to, x.op, x.trips, num(x.tons), num(x.tonkm), num(x.dwc), num(x.dwoc), num(x.litre), num(x.birr), num(x.perdiem), num(x.opex), num(x.other), x.exp, x.rev, x.rev - x.exp]) })],
  ["outsource", "Outsource performance report", "cft", f => ({ cols: ["Operation", "FO", "Plate", "Date", "Origin", "Destination", "Tone", "Ton KM", "DWC", "DWOC", "Total KM", "Tariff", "Revenue"],
    rows: db.m.osperformance.filter(x => x._st === "approved" && (!f.c || x.os === f.c) && (!f.f || x.date >= f.f) && (!f.t || x.date <= f.t)).map(x => [x.op, x.fo, x.plate, x.date, x.from, x.to, num(x.tons), num(x.tonkm), num(x.dwc), num(x.dwoc), num(x.dwc) + num(x.dwoc), num(x.tariff), num(x.tonkm) * num(x.tariff)]) })],
  ["free", "Free trucks and drivers", "", () => ({ cols: ["Type", "Plate or name", "Free since (date detached)"], rows: [...free(db.m.trucks, "plate", "plate"), ...free(db.m.drivers, "name", "driver")] })],
  ["all", "All information (Excel)", "", () => { const s = allSheets(); return { cols: ["Sheet in the Excel file", "Rows"], rows: Object.entries(s).map(([n, r]) => [n, r.length - 1]), sheets: s }; }]
];
REP.forEach(([id, t, fl, run]) => REPORTS.push({ id, t, fl, run }));
let rep = null, repF = {};
function reportPage(id) {
  const r = REPORTS.find(x => x.id === id), has = c => r.fl.includes(c);
  const sel = (key, label, o) => `<div class="col-md-3"><label class="form-label" for="rf_${key}">${label}</label><select class="form-select" id="rf_${key}"><option value="">All</option>${o.map(x => `<option>${esc(x)}</option>`).join("")}</select></div>`;
  repF = {};
  $("#view").innerHTML = `<div class="head"><div><div class="crumb">Home / Reports</div><h1>${r.t}</h1></div></div>
    <div class="box mb-3"><form class="row g-3 align-items-end" id="rForm">
      ${has("d") ? sel("d", "Driver name", db.m.drivers.map(x => x.name)) : ""}${has("p") ? sel("p", "Plate number", db.m.trucks.map(x => x.plate)) : ""}${has("c") ? sel("c", "Outsource customer", db.m.outsource.map(x => x.name)) : ""}
      ${has("f") ? '<div class="col-md-2"><label class="form-label" for="rf_f">Start date</label><input type="date" class="form-control" id="rf_f"></div><div class="col-md-2"><label class="form-label" for="rf_t">End date</label><input type="date" class="form-control" id="rf_t"></div>' : ""}
      ${has("v") ? '<div class="col-md-2"><label class="form-label" for="rf_v">View in details</label><select class="form-select" id="rf_v"><option value="yes">Yes</option><option value="no">No</option></select></div>' : ""}
      ${has("n") ? '<div class="col-md-2"><label class="form-label" for="rf_n">How many records</label><input type="number" min="1" class="form-control" id="rf_n" value="25"></div>' : ""}
      <div class="col-auto"><button class="btn btn-primary">Search</button></div></form></div>
    <div class="box"><div class="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3"><h2 class="mb-0">Report: ${r.t}</h2>
      <div class="tools"><button class="btn btn-primary" data-a="rxlsx"><i class="bi bi-file-earmark-excel me-1"></i>Excel</button><button class="btn btn-outline-primary" onclick="window.print()"><i class="bi bi-printer me-1"></i>Print</button></div></div>
      <div class="table-responsive" id="rOut"></div><p class="muted mt-2 mb-0">Only approved records are counted.</p></div>`;
  runReport(r);
}
function runReport(r) {
  $$("#rForm [id^=rf_]").forEach(el => repF[el.id.slice(3)] = el.value);
  const out = r.run(repF); rep = { r, out };
  $("#rOut").innerHTML = simpleTable(out.cols, out.rows, "blue");
}
$("#view").addEventListener("submit", e => { if (e.target.id === "rForm") { e.preventDefault(); runReport(rep.r); } });

/* ================= 10. Daily status registration and prices ================= */
function daily() {
  const names = db.m.statusgroups.map(s => s.name);
  $("#view").innerHTML = `<div class="head"><div><div class="crumb">Home / Status / Daily status</div><h1>Daily status registration</h1></div><button class="btn btn-outline-primary" data-go="m:statuses">Back</button></div>
    <div class="box"><div class="row g-3 mb-3"><div class="col-md-3"><label class="form-label" for="dDate">Registration date</label><input type="date" class="form-control" id="dDate" value="${todayISO}"></div></div>
    <div class="daily">${db.m.trucks.map(t => `<div><label for="d_${esc(t.plate)}">${esc(t.plate)}</label><select class="form-select" id="d_${esc(t.plate)}" data-plate="${esc(t.plate)}"><option value="">Select one</option>${names.map(n => `<option>${esc(n)}</option>`).join("")}</select></div>`).join("")}</div>
    <button class="btn btn-primary mt-3" data-a="savedaily">Save status</button></div>`;
}
function prices() {
  $("#view").innerHTML = `<div class="head"><div><div class="crumb">Home / Fuel price and costs</div><h1>Fuel price and costs</h1></div></div>
    <div class="row g-3"><div class="col-lg-4"><div class="box"><h2>Add information</h2><form id="pForm" class="vstack gap-3">
      <div><label class="form-label" for="pType">Type</label><select class="form-select" id="pType"><option>Fuel price per litre (Birr)</option><option>Distance (KM)</option><option>Tariff per ton-KM (Birr)</option><option>Perdiem rate (Birr)</option><option>Other information</option></select></div>
      <div><label class="form-label" for="pName">Name or route</label><input class="form-control" id="pName" placeholder="Diesel, or Addis Ababa to Nazreth" required></div>
      <div><label class="form-label" for="pValue">Value</label><input type="number" min="0" step="0.01" class="form-control" id="pValue" required></div>
      <div><label class="form-label" for="pDate">Effective from</label><input type="date" class="form-control" id="pDate" value="${todayISO}" required></div>
      <button class="btn btn-primary">Save</button></form></div></div>
    <div class="col-lg-8"><div class="box"><div class="d-flex justify-content-between align-items-center mb-2"><h2 class="mb-0">History</h2><button class="btn btn-sm btn-primary" data-a="pxlsx"><i class="bi bi-file-earmark-excel me-1"></i>Excel</button></div>
      <div class="table-responsive">${simpleTable(["Type", "Name or route", "Value", "Effective from"], [...db.prices].sort((a, b) => b.date.localeCompare(a.date)).map(p => [p.type, p.name, p.value, p.date]), "blue")}</div></div></div></div>`;
}
$("#view").addEventListener("submit", async e => {
  if (e.target.id !== "pForm") return; e.preventDefault();
  db.prices.push({ type: $("#pType").value, name: $("#pName").value.trim(), value: +$("#pValue").value, date: $("#pDate").value });
  if (!(await save())) return;
  prices(); toast("Saved.");
});

/* ================= 11. Click handling ================= */
document.addEventListener("click", async e => {
  const g = e.target.closest("[data-go]"); if (g) return go(g.dataset.go);
  const b = e.target.closest("[data-a]"); if (!b) return;
  const { a, k, id } = b.dataset;
  if (a === "grp") { openGroup = openGroup === b.dataset.t ? "" : b.dataset.t; return renderMenu(); }
  if (a === "add") openForm(k, null);
  if (a === "edit") openForm(k, id);
  if (a === "godaily") go("daily");
  if (a === "approve") { const r = rec(k, id); r._st = "approved"; delete r._note; if (await save()) { badges(); go(cur); toast("Approved."); } }
  if (a === "suggest") { form = { k, id }; $("#sugTitle").textContent = "Send suggestion to " + rec(k, id)._by; $("#sugText").value = ""; bootstrap.Modal.getOrCreateInstance($("#sugModal")).show(); }
  if (a === "tab") { aTab = b.dataset.s; approvals(); }
  if (a === "flt") { ls(k).flt = b.dataset.f; ls(k).page = 1; listPage(k); }
  if (a === "sort") { const s = ls(k); s.dir = s.sort === b.dataset.f ? -s.dir : 1; s.sort = b.dataset.f; listBody(k); }
  if (a === "page") { ls(k).page = +b.dataset.p; listBody(k); }
  if (a === "xlsx") exportExcel("TIMS_" + M[k].t.replace(/\W+/g, "_") + "_" + todayISO, { [M[k].t]: modSheet(M[k]) });
  if (a === "allxlsx") exportExcel("TIMS_all_information_" + todayISO, allSheets());
  if (a === "rxlsx") exportExcel("TIMS_" + rep.r.t.replace(/\W+/g, "_") + "_" + todayISO, rep.out.sheets || { [rep.r.t]: [rep.out.cols, ...rep.out.rows] });
  if (a === "pxlsx") exportExcel("TIMS_prices_" + todayISO, { "Prices and costs": allSheets()["Prices and costs"] });
  if (a === "calcd") calcDistance();
  if (a === "calck") calcTonKm();
  if (a === "savedaily") {
    const map = {}; $$("#view [data-plate]").forEach(s => { if (s.value) map[s.dataset.plate] = s.value; });
    if (!Object.keys(map).length) return toast("Choose a status for at least one truck.");
    const date = $("#dDate").value; db.daily = { date, map };
    Object.entries(map).forEach(([plate, status]) => db.m.statuses.push({ _id: uid++, plate, status, date, _st: "approved", _by: "Transport manager" }));
    if (await save()) { toast("Daily status saved."); go("home"); }
  }
});
document.addEventListener("input", e => {
  const b = e.target.closest("[data-a]"); if (!b) return;
  if (b.dataset.a === "q") { ls(b.dataset.k).q = b.value; ls(b.dataset.k).page = 1; listBody(b.dataset.k); }
});
document.addEventListener("change", e => {
  const b = e.target.closest("[data-a=size]"); if (b) { ls(b.dataset.k).size = +b.value; ls(b.dataset.k).page = 1; listBody(b.dataset.k); }
});
$("#menuBtn").addEventListener("click", () => { if (innerWidth >= 992) document.body.classList.toggle("nosb"); else $("#sidebar").classList.toggle("open"); });

initialize();