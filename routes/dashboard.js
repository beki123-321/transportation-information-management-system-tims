const express = require('express');
const router = express.Router();
const path = require('path');
const fs = require('fs');
const { dbAll, dbOne, dbVal, dbRun, getConnection, V_ERTE_PERFORMANCE, V_OPERATION_PROGRESS, V_OUTSOURCE_PERFORMANCE } = require('../config/db');
const {
  ensureSessionCsrf,
  verifyBcryptPassword,
  hashPassword,
  validPersonName,
  validMobileNumber,
  validDate,
  friendlyDb,
  audit,
  requireAuth
} = require('../middleware/auth');
const { uploadProfilePhoto, profilesDir } = require('../middleware/upload');

// Director, Record Officer, Data analysis, and Team leader - applied directly to dashboard routes
router.use(['/', '/index', '/index.php', '/recordoff', '/recordoff.php'], requireAuth(['director', 'record_officer', 'data_analysis', 'team_leader']));

const MODS = {
  trucks: {
    title: 'Trucks', one: 'truck', table: 'trucks', pk: 'truck_id',
    ui: { crumb: ['Trucks'], head: 'All Trucks', add: 'Add Truck', act: 'Details', size: 0 },
    sql: 'SELECT t.*, m.name AS model_name FROM trucks t LEFT JOIN truck_models m ON m.model_id = t.model_id',
    fields: {
      plate: ['plate_number', 's', 1], type: ['model_id', 'i', 1], chassis: ['chassis_number', 's'],
      engine: ['engine_number', 's'], tyre: ['tyre_size', 's'], km: ['service_km', 'n'],
      price: ['purchase_price', 'n'], prod: ['production_date', 'd'], start: ['service_start_date', 'd'],
      status: ['active_status', 'e', 1, ['Active', 'Deactivated']]
    },
    sel: { type: 'models' },
    cols: [['truck_id', 'No', 'i'], ['plate_number', 'Plate Number'], ['model_name', 'Model'], ['service_km', 'SIIKM', 'i'],
      ['purchase_price', 'Purchase Price', 'm'], ['production_date', 'Production Date', 'd'], ['service_start_date', 'Start Date', 'd'],
      ['active_status', 'Status', 'a']]
  },
  models: {
    title: 'Truck models', one: 'truck model', table: 'truck_models', pk: 'model_id',
    ui: { crumb: ['Trucks', 'Truck models'], head: 'All Truck Models', add: 'Add Model' },
    sql: 'SELECT * FROM truck_models',
    fields: { name: ['name', 's', 1], company: ['company', 's'], prod: ['production_date', 'd'], comment: ['comment', 's'] },
    cols: [['model_id', 'No', 'i'], ['name', 'Model'], ['company', 'Company'], ['production_date', 'Production Date', 'd'], ['comment', 'Comment']]
  },
  drivers: {
    title: 'Drivers', one: 'driver', table: 'drivers', pk: 'driver_id',
    ui: { crumb: ['Driver'], head: 'All Drivers', add: 'Add Driver' },
    sql: 'SELECT * FROM drivers',
    fields: {
      id: ['id_number', 's'], name: ['full_name', 's', 1], sex: ['sex', 'e', 1, ['Male', 'Female']],
      birth: ['birth_date', 'd'], zone: ['zone', 's'], woreda: ['woreda', 's'], kebele: ['kebele', 's'],
      house: ['house_number', 's'], mobile: ['mobile_number', 's'], hired: ['hired_date', 'd']
    },
    cols: [['driver_id', 'No', 'i'], ['id_number', 'drivereID'], ['full_name', 'Name'], ['sex', 'Sex'], ['birth_date', 'birthdate', 'd'],
      ['zone', 'Zone'], ['woreda', 'Woreda'], ['kebele', 'Kebele'], ['house_number', 'HouseNumber'],
      ['mobile_number', 'Telephone'], ['hired_date', 'HireDate', 'd']]
  },
  operations: {
    title: 'Operations', one: 'operation', table: 'operations', pk: 'operation_id',
    ui: { crumb: ['Operations', 'Operation'], head: 'All Operations', add: 'Add Operation' },
    sql: `SELECT o.*, c.name AS customer_name, r.name AS region_name,
            CASE WHEN COALESCE(o.cargo_volume_tons, 0) > 0 AND
              (SELECT COALESCE(SUM(p.cargo_volume_tons), 0) FROM erte_performance p WHERE p.operation_id = o.operation_id AND p.approval_status = 'approved')
              + (SELECT COALESCE(SUM(s.cargo_volume_tons), 0) FROM outsource_performance s WHERE s.operation_id = o.operation_id AND s.approval_status = 'approved')
              >= o.cargo_volume_tons THEN 'Completed' ELSE 'On going' END AS op_status
          FROM operations o
          JOIN customers c ON c.customer_id = o.customer_id JOIN regions r ON r.region_id = o.region_id`,
    fields: {
      id: ['operation_code', 's', 1], customer: ['customer_id', 'i', 1], start: ['starting_date', 'd', 1],
      region: ['region_id', 'i', 1], vol: ['cargo_volume_tons', 'n'], type: ['cargo_type', 'e', 1, ['Commercial', 'Relief']],
      tonkm: ['ton_km', 'n', 1], tariff: ['tariff_per_ton_km', 'n', 1]
    },
    sel: { customer: 'customers', region: 'regions' },
    cols: [['operation_id', 'No', 'i'], ['operation_code', 'Operation Id'], ['customer_name', 'Client Name'], ['starting_date', 'start Date', 'd'],
      ['region_name', 'Region'], ['cargo_volume_tons', 'Volum MT', 'n'], ['cargo_type', 'Cargo Type'],
      ['ton_km', 'TonKM', 'n'], ['tariff_per_ton_km', 'Tarif', 'm'], ['op_status', 'Status']]
  },
  regions: {
    title: 'Regions', one: 'region', table: 'regions', pk: 'region_id',
    ui: { crumb: ['Operations', 'Region'], head: 'All Regions', add: 'Add Region' },
    sql: 'SELECT * FROM regions',
    fields: { name: ['name', 's', 1], comment: ['comment', 's'] },
    cols: [['region_id', 'Number', 'i'], ['name', 'Region'], ['comment', 'Comment']]
  },
  zones: {
    title: 'Zones', one: 'zone', table: 'zones', pk: 'zone_id',
    ui: { crumb: ['Operations', 'Operational Region'], add: 'Add zone', solid: 1 },
    sql: 'SELECT z.*, r.name AS region_name FROM zones z JOIN regions r ON r.region_id = z.region_id',
    fields: { name: ['name', 's', 1], region: ['region_id', 'i', 1], comment: ['comment', 's'] },
    sel: { region: 'regions' },
    cols: [['zone_id', 'Number', 'i'], ['name', 'Zone Name'], ['region_name', 'Region'], ['comment', 'Comment']]
  },
  woredas: {
    title: 'Woredas', one: 'woreda', table: 'woredas', pk: 'woreda_id',
    ui: { crumb: ['Operations', 'Woreda'], add: 'Add Woreda', solid: 1 },
    sql: `SELECT w.*, z.name AS zone_name, r.name AS region_name FROM woredas w
          JOIN zones z ON z.zone_id = w.zone_id JOIN regions r ON r.region_id = z.region_id`,
    fields: { name: ['name', 's', 1], zone: ['zone_id', 'i', 1], comment: ['comment', 's'] },
    sel: { zone: 'zones' },
    cols: [['woreda_id', 'Number', 'i'], ['name', 'Woreda Name'], ['zone_name', 'Zone'], ['region_name', 'Region'], ['comment', 'Comment']]
  },
  places: {
    title: 'Places', one: 'place', table: 'places', pk: 'place_id',
    ui: { crumb: ['Operations', 'Operation Place'], head: 'All Places', add: 'Add Place' },
    sql: `SELECT p.*, w.name AS woreda_name, z.name AS zone_name, r.name AS region_name FROM places p
          JOIN woredas w ON w.woreda_id = p.woreda_id JOIN zones z ON z.zone_id = w.zone_id
          JOIN regions r ON r.region_id = z.region_id`,
    fields: { woreda: ['woreda_id', 'i', 1], name: ['name', 's', 1], comment: ['comment', 's'] },
    sel: { woreda: 'woredas' },
    cols: [['place_id', 'no', 'i'], ['region_name', 'Region'], ['zone_name', 'Zone'], ['woreda_name', 'Woreda'],
      ['name', 'Place Name'], ['comment', 'Comment']]
  },
  distances: {
    title: 'Distances', one: 'distance', table: 'distances', pk: 'distance_id',
    ui: { crumb: ['Distance'], head: 'City and There distance', add: 'Add Distance' },
    sql: `SELECT x.*, po.name AS origin_name, pd.name AS destination_name FROM distances x
          JOIN places po ON po.place_id = x.origin_place_id JOIN places pd ON pd.place_id = x.destination_place_id`,
    fields: { from: ['origin_place_id', 'i', 1], to: ['destination_place_id', 'i', 1], km: ['distance_km', 'n', 1] },
    sel: { from: 'places', to: 'places' },
    cols: [['distance_id', 'No', 'i'], ['origin_name', 'Origin Name'], ['destination_name', 'Destination Name'], ['distance_km', 'Distance KM', 'i']]
  },
  customers: {
    title: 'Customers', one: 'customer', table: 'customers', pk: 'customer_id',
    ui: { crumb: ['Customers'], head: 'All Customers', add: 'Add Customer', split: 1 },
    sql: 'SELECT * FROM customers',
    fields: { name: ['name', 's', 1], addr: ['address', 's'], office: ['office_number', 's'], mobile: ['mobile_number', 's'], remark: ['remark', 's'] },
    cols: [['customer_id', 'Number', 'i'], ['name', 'Customer Name'], ['address', 'Address'], ['office_number', 'Office No'], ['mobile_number', 'Mobile'], ['remark', 'Remark']]
  },
  outsource: {
    title: 'Outsource customers', one: 'outsource customer', table: 'outsource_customers', pk: 'outsource_customer_id',
    ui: { crumb: ['Outsource Customers'], head: 'All Outsource Customers', add: 'Add Customer', split: 1 },
    sql: 'SELECT * FROM outsource_customers',
    fields: { name: ['name', 's', 1], addr: ['address', 's'], office: ['office_number', 's'], mobile: ['mobile_number', 's'], remark: ['remark', 's'] },
    cols: [['outsource_customer_id', 'Number', 'i'], ['name', 'Customer Name'], ['address', 'Address'], ['office_number', 'Office No'], ['mobile_number', 'Mobile'], ['remark', 'Remark']]
  },
  performance: {
    title: 'Performance (ERTE)', one: 'ERTE performance', table: 'erte_performance', pk: 'performance_id',
    ui: { crumb: ['Performance', 'ERTE'], head: 'ERTE Performance', add: 'Add Performance' },
    sql: `SELECT p.*, o.operation_code, c.name AS customer_name, t.plate_number, d.full_name AS driver_name,
                 po.name AS origin_name, pd.name AS destination_name
          FROM erte_performance p
          JOIN operations o ON o.operation_id = p.operation_id
          JOIN customers c ON c.customer_id = o.customer_id
          JOIN truck_driver_assignments a ON a.assignment_id = p.assignment_id
          JOIN trucks t ON t.truck_id = a.truck_id
          JOIN drivers d ON d.driver_id = a.driver_id
          LEFT JOIN places po ON po.place_id = p.origin_place_id
          JOIN places pd ON pd.place_id = p.destination_place_id`,
    fields: {
      trip: ['trip_type', 'e', 1, ['Yes', 'No', 'Part of trip']], load: ['load_type', 'e', 1, ['Main Load', 'Return load']],
      fo: ['fo_number', 's', 1], op: ['operation_id', 'i', 1], dt: ['assignment_id', 'i', 1],
      date: ['dispatch_date', 'd', 1], tons: ['cargo_volume_tons', 'n', 1], from: ['origin_place_id', 'i'],
      to: ['destination_place_id', 'i', 1], dwc: ['distance_with_cargo_km', 'n'], dwoc: ['distance_without_cargo_km', 'n'],
      tonkm: ['ton_km', 'n', 1], litre: ['fuel_litres', 'n'], birr: ['fuel_cost_birr', 'n'],
      perdiem: ['per_diem', 'n'], opex: ['operational_expense', 'n'], other: ['other_expenses', 'n'],
      ret: ['return_status', 'e', 0, ['Not returned', 'Returned']], rdate: ['return_date', 'd'], comment: ['comment', 's']
    },
    sel: { op: 'operations', dt: 'assignments', from: 'places', to: 'places' },
    cols: [['performance_id', 'No', 'i'], ['fo_number', 'FO'], ['driver_name', 'Driver'], ['plate_number', 'Plate'],
      ['dispatch_date', 'Date Dispach', 'd'], ['destination_name', 'Destination'], ['ton_km', 'Ton KM', 'n'],
      ['cargo_volume_tons', 'VolumMT', 'n'], ['return_status', 'Is Returned?'], ['load_type', 'Type of Trip']]
  },
  osperformance: {
    title: 'Performance (Outsource)', one: 'outsource performance', table: 'outsource_performance', pk: 'outsource_performance_id',
    ui: { crumb: ['Performance', 'Outsource'], head: 'Outsource Performance', add: 'Add Performance' },
    sql: `SELECT s.*, oc.name AS outsource_name, o.operation_code, po.name AS origin_name, pd.name AS destination_name
          FROM outsource_performance s
          JOIN outsource_customers oc ON oc.outsource_customer_id = s.outsource_customer_id
          JOIN operations o ON o.operation_id = s.operation_id
          LEFT JOIN places po ON po.place_id = s.origin_place_id
          JOIN places pd ON pd.place_id = s.destination_place_id`,
    fields: {
      trip: ['trip_type', 'e', 1, ['Yes', 'No', 'Part of trip']], ctype: ['cargo_type', 'e', 1, ['Commercial', 'Relief']],
      os: ['outsource_customer_id', 'i', 1], fo: ['fo_number', 's', 1], op: ['operation_id', 'i', 1],
      driver: ['driver_name', 's', 1], plate: ['plate_number', 's', 1], date: ['dispatch_date', 'd', 1],
      tons: ['cargo_volume_tons', 'n', 1], tariff: ['tariff', 'n', 1], from: ['origin_place_id', 'i'],
      to: ['destination_place_id', 'i', 1], dwc: ['distance_with_cargo_km', 'n'], dwoc: ['distance_without_cargo_km', 'n'],
      tonkm: ['ton_km', 'n', 1], comment: ['comment', 's']
    },
    sel: { os: 'outsource', op: 'operations', from: 'places', to: 'places' },
    cols: [['outsource_performance_id', 'No', 'i'], ['operation_code', 'Operation'], ['fo_number', 'FO'], ['plate_number', 'Plate'],
      ['dispatch_date', 'Date Dis', 'd'], ['origin_name', 'Origion'], ['destination_name', 'Destination'], ['cargo_volume_tons', 'Tone', 'n'],
      ['ton_km', 'Ton KM', 'n'], ['distance_with_cargo_km', 'DWC', 'n'], ['distance_without_cargo_km', 'DWOC', 'n'], ['tariff', 'Tariff', 'm']]
  },
  statuses: {
    title: 'Truck status', one: 'truck status', table: 'truck_statuses', pk: 'truck_status_id',
    ui: { crumb: ['Status'], head: 'Truck Status', add: 'Add Status', act: 'Edit' },
    sql: `SELECT s.*, t.plate_number, g.name AS status_name, g.group_type, g.sub_group FROM truck_statuses s
          JOIN trucks t ON t.truck_id = s.truck_id JOIN status_groups g ON g.status_group_id = s.status_group_id`,
    fields: { plate: ['truck_id', 'plate', 1, 'plate_number'], status: ['status_group_id', 'i', 1], date: ['registered_date', 'd', 1] },
    sel: { status: 'statusgroups' },
    cols: [['truck_status_id', 'Number', 'i'], ['status_group_id', 'ID', 'i'], ['status_name', 'status'], ['plate_number', 'plateNumber'],
      ['registered_date', 'Registed Date', 'd']]
  },
  statusgroups: {
    title: 'Status groups', one: 'status', table: 'status_groups', pk: 'status_group_id',
    ui: { crumb: ['Status', 'Status group'], head: 'Status Groups', add: 'Add Status' },
    sql: 'SELECT * FROM status_groups',
    fields: { name: ['name', 's', 1], group: ['group_type', 'e', 1, ['Operational', 'Garage']], subgroup: ['sub_group', 'e', 0, ['Others']], comment: ['comment', 's'] },
    cols: [['status_group_id', 'Number', 'i'], ['name', 'Name'], ['group_type', 'Status group'], ['sub_group', 'Sub-group'], ['comment', 'Comment']]
  },
  assign: {
    title: 'Truck driver assign', one: 'assignment', table: 'truck_driver_assignments', pk: 'assignment_id',
    ui: { crumb: ['Truck Driver Assign'], head: 'Truck Driver Assign', add: 'Assign Truck', act: 'Show' },
    sql: `SELECT a.*, t.plate_number, d.full_name AS driver_name, d.id_number AS driver_code FROM truck_driver_assignments a
          JOIN trucks t ON t.truck_id = a.truck_id JOIN drivers d ON d.driver_id = a.driver_id`,
    fields: { plate: ['truck_id', 'i', 1], driver: ['driver_id', 'i', 1], recv: ['date_received', 'd', 1] },
    sel: { plate: 'freetrucks', driver: 'freedrivers' },
    cols: [['assignment_id', 'No', 'i'], ['truck_id', 'ID', 'i'], ['plate_number', 'Plate'], ['driver_code', 'Driver ID'],
      ['driver_name', 'Driver Name'], ['date_received', 'Recived Date', 'd'], ['detach_date', 'Dettach Date', 'd'], ['assignment_status', 'Status']]
  }
};

function modGet(k) {
  if (!k || typeof k !== 'string' || !MODS[k]) throw new Error('Unknown module.');
  return MODS[k];
}

async function listModule(k, status = null) {
  const M = modGet(k);
  const p = [];
  let sql = `SELECT x.*, eu.full_name AS entered_name, ed.full_name AS edited_name
             FROM (${M.sql}) x
             LEFT JOIN users eu ON eu.user_id = x.entered_by
             LEFT JOIN users ed ON ed.user_id = x.edited_by`;
  if (status) {
    sql += ' WHERE x.approval_status = ?';
    p.push(status);
  }
  sql += ` ORDER BY x.\`${M.pk}\` DESC`;
  return await dbAll(sql, p);
}

async function optionLists() {
  const q = {
    models: "SELECT model_id AS id, name AS label, (approval_status='approved') AS a FROM truck_models ORDER BY name",
    customers: "SELECT customer_id AS id, name AS label, (approval_status='approved') AS a FROM customers ORDER BY name",
    outsource: "SELECT outsource_customer_id AS id, name AS label, (approval_status='approved') AS a FROM outsource_customers ORDER BY name",
    regions: "SELECT region_id AS id, name AS label, (approval_status='approved') AS a FROM regions ORDER BY name",
    zones: "SELECT z.zone_id AS id, CONCAT(z.name,' (',r.name,')') AS label, (z.approval_status='approved') AS a FROM zones z JOIN regions r ON r.region_id=z.region_id ORDER BY z.name",
    woredas: "SELECT w.woreda_id AS id, CONCAT(w.name,' (',z.name,')') AS label, (w.approval_status='approved') AS a FROM woredas w JOIN zones z ON z.zone_id=w.zone_id ORDER BY w.name",
    places: "SELECT p.place_id AS id, CONCAT(p.name,' - ',w.name) AS label, (p.approval_status='approved') AS a FROM places p JOIN woredas w ON w.woreda_id=p.woreda_id ORDER BY p.name",
    operations: "SELECT operation_id AS id, operation_code AS label, (approval_status='approved') AS a FROM operations ORDER BY operation_id DESC",
    assignments: "SELECT a.assignment_id AS id, CONCAT(t.plate_number, ' | ', d.full_name) AS label, (a.approval_status='approved' AND a.assignment_status='Attached') AS a FROM truck_driver_assignments a JOIN trucks t ON t.truck_id=a.truck_id JOIN drivers d ON d.driver_id=a.driver_id ORDER BY label",
    statusgroups: "SELECT status_group_id AS id, name, group_type, sub_group, CONCAT(name,' (',group_type,')') AS label, (approval_status='approved') AS a FROM status_groups ORDER BY sort_order ASC, status_group_id ASC",
    trucks: "SELECT truck_id AS id, plate_number AS label, (approval_status='approved') AS a FROM trucks ORDER BY plate_number",
    drivers: "SELECT driver_id AS id, IF(id_number IS NOT NULL AND id_number != '', CONCAT(full_name,' (',id_number,')'), full_name) AS label, (approval_status='approved') AS a FROM drivers ORDER BY full_name",
    freetrucks: `SELECT t.truck_id AS id, t.plate_number AS label,
                 (t.approval_status='approved' AND NOT EXISTS (SELECT 1 FROM truck_driver_assignments a WHERE a.truck_id=t.truck_id AND a.assignment_status='Attached')) AS a
                 FROM trucks t ORDER BY t.plate_number`,
    freedrivers: `SELECT d.driver_id AS id, IF(d.id_number IS NOT NULL AND d.id_number != '', CONCAT(d.full_name,' (',d.id_number,')'), d.full_name) AS label,
                  (d.approval_status='approved' AND NOT EXISTS (SELECT 1 FROM truck_driver_assignments a WHERE a.driver_id=d.driver_id AND a.assignment_status='Attached')) AS a
                  FROM drivers d ORDER BY d.full_name`
  };

  const out = {};
  for (const [k, sql] of Object.entries(q)) {
    const rows = await dbAll(sql);
    out[k] = rows.map(r => ({ ...r, a: parseInt(r.a || 0, 10) }));
  }
  return out;
}

async function cleanValue(f, d, raw) {
  const [col, type, req, extra] = [d[0], d[1], Boolean(d[2]), d[3]];
  if (typeof raw === 'string') raw = raw.trim();
  if (raw === null || raw === undefined || raw === '') {
    if (req) throw new Error(`Please fill all required fields (missing: ${f}).`);
    return null;
  }
  switch (type) {
    case 's': return String(raw);
    case 'i': {
      const val = parseInt(raw, 10);
      if (isNaN(val) || val < 1) throw new Error(`Please select a valid value for ${f}.`);
      return val;
    }
    case 'n': {
      const num = Number(raw);
      if (isNaN(num) || num < 0) throw new Error(`Please enter a valid number (0 or more) for ${f}.`);
      return String(raw);
    }
    case 'd': {
      const v = validDate(String(raw));
      if (!v) throw new Error(`Please enter a valid date for ${f}.`);
      return v;
    }
    case 'e': {
      if (!extra || !extra.includes(raw)) throw new Error(`Please select a valid value for ${f}.`);
      return String(raw);
    }
    case 'plate': {
      const id = await dbVal("SELECT truck_id FROM trucks WHERE plate_number = ? AND approval_status = 'approved'", [String(raw)]);
      if (!id) throw new Error(`Plate number '${raw}' was not found in the trucks list.`);
      return parseInt(id, 10);
    }
  }
  return null;
}

async function recordEditHistory(entity, id, changes, userId) {
  if (!changes || !changes.length) return;
  await dbRun(
    'INSERT INTO record_edit_history (entity_type, entity_id, changes_json, edited_by) VALUES (?, ?, ?, ?)',
    [entity, id, JSON.stringify(changes), userId]
  );
}

async function saveModule(k, id, data, user) {
  const UID = user.user_id;
  const isReviewer = ['director', 'data_analysis'].includes(user.role);
  const canEditAll = ['director', 'data_analysis', 'record_officer'].includes(user.role);
  const isReadOnly = user.role === 'team_leader';
  if (isReadOnly) {
    throw new Error('Team leader accounts are read-only and cannot add or edit records.');
  }
  const M = modGet(k);

  const cols = [];
  const vals = {};
  for (const [f, d] of Object.entries(M.fields)) {
    cols.push(d[0]);
    vals[d[0]] = await cleanValue(f, d, data[f]);
  }

  if (k === 'drivers') {
    const normalizedName = String(vals.full_name || '').trim().replace(/\s+/g, ' ');
    if (!validPersonName(normalizedName)) {
      throw new Error('Driver name can contain letters, spaces, apostrophes, or hyphens only.');
    }
    const existingDriver = await dbOne(
      `SELECT driver_id, full_name FROM drivers WHERE LOWER(TRIM(full_name)) = LOWER(?) ${id ? 'AND driver_id != ?' : ''} LIMIT 1`,
      id ? [normalizedName, id] : [normalizedName]
    );
    if (existingDriver) {
      throw new Error(`Driver "${existingDriver.full_name}" already exists. Please include the grandfather name.`);
    }
    vals.full_name = normalizedName;
  }
  if (k === 'osperformance' && !validPersonName(String(vals.driver_name || ''))) {
    throw new Error('Driver name can contain letters, spaces, apostrophes, or hyphens only.');
  }
  if (['drivers', 'customers', 'outsource'].includes(k) && vals.mobile_number !== null && !validMobileNumber(String(vals.mobile_number || ''))) {
    throw new Error('Mobile number must be 10 digits and start with 09.');
  }
  if (k === 'distances' && vals.origin_place_id === vals.destination_place_id) {
    throw new Error('Origin and destination must be different places.');
  }
  if (k === 'statuses' && vals.registered_date > new Date().toISOString().slice(0, 10)) {
    throw new Error('The registered date cannot be in the future.');
  }
  if (k === 'statusgroups' && vals.group_type !== 'Operational') {
    vals.sub_group = null;
  }

  const now = new Date().toISOString().slice(0, 19).replace('T', ' ');
  const status = 'approved';
  const rev = isReviewer ? UID : null;
  const revAt = isReviewer ? now : null;
  const table = M.table;

  if (id) {
    const old = await dbOne(`SELECT * FROM \`${table}\` WHERE \`${M.pk}\` = ?`, [id]);
    if (!old) throw new Error('Record not found.');
    if (!canEditAll && Number(old.entered_by) !== Number(UID)) {
      throw new Error('You can only edit records you entered.');
    }

    const changes = [];
    for (const [field, definition] of Object.entries(M.fields)) {
      const col = definition[0];
      const before = old[col] !== undefined ? old[col] : null;
      const after = vals[col] !== undefined ? vals[col] : null;
      if (String(before || '') === String(after || '')) continue;

      let label = field;
      for (const displayCol of M.cols) {
        if (displayCol[0] === col) {
          label = displayCol[1];
          break;
        }
      }
      changes.push({ field: label, old: before, new: after });
    }

    const statusChanged = String(old.approval_status) !== status;
    const noteChanged = String(old.approval_note || '').trim() !== '';
    if (!changes.length && !statusChanged && !noteChanged) {
      return { id };
    }

    const setClauses = cols.map(c => `\`${c}\` = ?`).join(', ');
    const params = Object.values(vals);
    const hasChanges = changes.length > 0 ? 1 : 0;
    params.push(hasChanges, hasChanges, UID, status, rev, revAt, id);

    await dbRun(
      `UPDATE \`${table}\` SET ${setClauses}, is_edited = IF(?, 1, is_edited), edited_by = IF(?, ?, edited_by),
              approval_status = ?, reviewed_by = ?, reviewed_at = ?, approval_note = NULL
       WHERE \`${M.pk}\` = ?`,
      params
    );

    await recordEditHistory(k, id, changes, UID);
    const auditParts = [];
    if (changes.length) auditParts.push('Fields: ' + changes.map(c => c.field).join(', '));
    if (statusChanged) auditParts.push(`Approval status: ${old.approval_status} to ${status}`);
    if (noteChanged) auditParts.push('Reviewer note cleared');
    await audit(UID, 'update', k, id, auditParts.join('; '));
    return { id };
  }

  // Insert
  const colNames = cols.map(c => `\`${c}\``).join(', ');
  const ph = cols.map(() => '?').join(', ');
  const params = Object.values(vals);
  params.push(status, UID, rev, revAt);

  const insertRes = await dbRun(
    `INSERT INTO \`${table}\` (${colNames}, approval_status, entered_by, reviewed_by, reviewed_at) VALUES (${ph}, ?, ?, ?, ?)`,
    params
  );
  const newId = insertRes.insertId;
  await audit(UID, 'create', k, newId);
  return { id: newId };
}

// Reports helper
function aggSql(a = '') {
  const c = col => (a ? `${a}.${col}` : col);
  return `COALESCE(SUM(${c('trip_count')}), 0) AS trips,
  COALESCE(SUM(${c('cargo_volume_tons')}), 0) AS tons,
  COALESCE(SUM(${c('ton_km')}), 0) AS ton_km,
  COALESCE(SUM(${c('distance_with_cargo_km')}), 0) AS dwc,
  COALESCE(SUM(${c('distance_without_cargo_km')}), 0) AS dwoc,
  COALESCE(SUM(${c('fuel_litres')}), 0) AS litres,
  COALESCE(SUM(${c('fuel_cost_birr')}), 0) AS fuel,
  COALESCE(SUM(${c('per_diem')}), 0) AS perdiem,
  COALESCE(SUM(${c('operational_expense')}), 0) AS opex,
  COALESCE(SUM(${c('other_expenses')}), 0) AS other,
  COALESCE(SUM(${c('total_expense')}), 0) AS expense,
  COALESCE(SUM(${c('revenue')}), 0) AS revenue,
  COALESCE(SUM(${c('operating_profit')}), 0) AS profit`;
}

function numbered(rows) {
  return rows.map((r, i) => ({ no: i + 1, ...r }));
}

function sumKeys(cols) {
  return cols.filter(c => ['n', 'm'].includes(c[2])).map(c => c[0]);
}

function section(title, cols, rows, sumCols = []) {
  let totals = null;
  if (sumCols.length && rows.length) {
    const labelKey = cols[0][0] === 'no' && cols[1] ? cols[1][0] : cols[0][0];
    totals = { [labelKey]: 'Total' };
    for (const k of sumCols) {
      totals[k] = rows.reduce((acc, r) => acc + (parseFloat(r[k]) || 0), 0);
    }
  }
  return { title, cols, rows, totals };
}

function perfCols(first, revenue, totalExp, revLabel = 'Revenu', totLabel = 'Total Exp.') {
  const c = [
    ['no', 'No', 'i'],
    ...first,
    ['trips', 'Trip', 'n'],
    ['tons', 'Tonage', 'n'],
    ['ton_km', 'TonKM', 'n'],
    ['dwc', 'DWC', 'n'],
    ['dwoc', 'DWOC', 'n'],
    ['fuel', 'fuel/Birr', 'm'],
    ['perdiem', 'perdiem', 'm'],
    ['opex', 'Oprating Exp.', 'm'],
    ['other', 'Other Exp.', 'm']
  ];
  if (revenue) c.push(['revenue', revLabel, 'm']);
  if (totalExp) c.push(['expense', totLabel, 'm']);
  return c;
}

async function handleReport(r, q) {
  const from = validDate(q.from || '');
  const to = validDate(q.to || '');
  const driver = parseInt(q.driver, 10) || 0;
  const truck = parseInt(q.truck, 10) || 0;
  const op = parseInt(q.op, 10) || 0;
  const os = parseInt(q.os, 10) || 0;

  let w = "approval_status = 'approved'";
  const p = [];
  if (from) { w += ' AND dispatch_date >= ?'; p.push(from); }
  if (to)   { w += ' AND dispatch_date <= ?'; p.push(to); }

  let perfJoin = "p.approval_status = 'approved'";
  const perfParams = [];
  if (from) { perfJoin += ' AND p.dispatch_date >= ?'; perfParams.push(from); }
  if (to)   { perfJoin += ' AND p.dispatch_date <= ?'; perfParams.push(to); }
  const S = [];

  const perfSection = (title, first, rows, rev, tot, revLabel = 'Revenu') => {
    const cols = perfCols(first, rev, tot, revLabel);
    return section(title, cols, numbered(rows), sumKeys(cols));
  };

  const who = [['driver_name', 'Driver Name'], ['plate_number', 'Plate']];

  const driverReport = async (title, filterDriverId, rev, tot) => {
    const params = [...perfParams];
    let where = "d.approval_status = 'approved'";
    if (filterDriverId) { where += ' AND d.driver_id = ?'; params.push(filterDriverId); }
    const rows = await dbAll(
      `SELECT d.full_name AS driver_name,
              COALESCE(p.plate_number, cur_t.plate_number) AS plate_number,
              ${aggSql('p')}
       FROM drivers d
       LEFT JOIN truck_driver_assignments cur_a ON cur_a.driver_id = d.driver_id AND cur_a.assignment_status = 'Attached'
       LEFT JOIN trucks cur_t ON cur_t.truck_id = cur_a.truck_id
       LEFT JOIN ${V_ERTE_PERFORMANCE} p ON p.driver_id = d.driver_id AND ${perfJoin}
       WHERE ${where}
       GROUP BY d.driver_id, d.full_name, COALESCE(p.truck_id, cur_t.truck_id), COALESCE(p.plate_number, cur_t.plate_number)
       ORDER BY COALESCE(SUM(p.revenue), 0) DESC, d.full_name ASC`,
      params
    );
    return perfSection(title, who, rows, rev, tot);
  };

  const truckReport = async (title, filterTruckId, rev, tot, revLabel = 'Revenu') => {
    const params = [...perfParams];
    let where = "t.approval_status = 'approved'";
    if (filterTruckId) { where += ' AND t.truck_id = ?'; params.push(filterTruckId); }
    const rows = await dbAll(
      `SELECT t.plate_number, ${aggSql('p')}
       FROM trucks t
       LEFT JOIN ${V_ERTE_PERFORMANCE} p ON p.truck_id = t.truck_id AND ${perfJoin}
       WHERE ${where}
       GROUP BY t.truck_id, t.plate_number
       ORDER BY COALESCE(SUM(p.revenue), 0) DESC, t.plate_number ASC`,
      params
    );
    return perfSection(title, [['plate_number', 'Plate']], rows, rev, tot, revLabel);
  };

  switch (r) {
    case 'driver':
      S.push(await driverReport('Performance by driver', driver, true, true));
      break;
    case 'drivers':
      S.push(await driverReport('Performance of all drivers', 0, true, false));
      break;
    case 'truck':
      if (!truck) return { sections: [], msg: 'Select a truck first.' };
      S.push(await truckReport('Performance by truck', truck, false, false));
      break;
    case 'trucks':
      S.push(await truckReport('Performance of all trucks', 0, true, false, 'Revenue'));
      break;
    case 'model': {
      const rows = await dbAll(
        `SELECT m.name AS model_name, ${aggSql('p')}
         FROM truck_models m
         LEFT JOIN trucks t ON t.model_id = m.model_id AND t.approval_status = 'approved'
         LEFT JOIN ${V_ERTE_PERFORMANCE} p ON p.truck_id = t.truck_id AND ${perfJoin}
         WHERE m.approval_status = 'approved'
         GROUP BY m.model_id, m.name
         ORDER BY COALESCE(SUM(p.revenue), 0) DESC, m.name ASC`,
        perfParams
      );
      S.push(perfSection('Performance by model', [['model_name', 'Model']], rows, false, false));
      break;
    }
    case 'details': {
      if (driver) { w += ' AND driver_id = ?'; p.push(driver); }
      if (truck)  { w += ' AND truck_id = ?'; p.push(truck); }
      const rows = await dbAll(
        `SELECT driver_name, plate_number, model_name, fo_number, dispatch_date, destination_name, operation_code,
                trip_count AS trips, cargo_volume_tons AS tons, ton_km, distance_with_cargo_km AS dwc,
                distance_without_cargo_km AS dwoc, (distance_with_cargo_km + distance_without_cargo_km) AS total_km,
                fuel_litres AS litres, fuel_cost_birr AS fuel, per_diem AS perdiem, operational_expense AS opex,
                other_expenses AS other, total_expense AS expense, revenue, operating_profit AS profit
         FROM ${V_ERTE_PERFORMANCE} AS v WHERE ${w} ORDER BY dispatch_date DESC, performance_id DESC`,
        p
      );
      const cols = [
        ['no', 'No', 'i'], ['driver_name', 'Driver Name'], ['plate_number', 'Plate'], ['model_name', 'Model'],
        ['fo_number', 'FOnumber'], ['dispatch_date', 'DateDispach', 'd'], ['destination_name', 'Destination'],
        ['operation_code', 'operationID'], ['trips', 'Trip', 'n'], ['tons', 'Tonage', 'n'], ['ton_km', 'TonKM', 'n'],
        ['dwc', 'DWC', 'n'], ['dwoc', 'DWOC', 'n'], ['total_km', 'Total Distance', 'n'], ['litres', 'fuel/Litter', 'n'],
        ['fuel', 'fuel/Birr', 'm'], ['perdiem', 'perdiem', 'm'], ['opex', 'Oprating Exp.', 'm'], ['other', 'Other Exp.', 'm'],
        ['expense', 'Total Exp', 'm'], ['revenue', 'Revenu', 'm'], ['profit', 'Op Profit', 'm']
      ];
      S.push(section('Performance details', cols, numbered(rows), sumKeys(cols)));
      break;
    }
    case 'datediff': {
      const today = new Date().toISOString().slice(0, 10);
      const rows = await dbAll(
        `SELECT fo_number, plate_number, origin_name, destination_name,
                (distance_with_cargo_km + distance_without_cargo_km) AS total_km, dispatch_date, return_date,
                DATEDIFF(COALESCE(return_date, ?), dispatch_date) AS days
         FROM ${V_ERTE_PERFORMANCE} AS v WHERE ${w} ORDER BY dispatch_date DESC`,
        [today, ...p]
      );
      S.push(section('Performances by dispatch and return date', [
        ['no', 'No', 'i'], ['fo_number', 'FO'], ['plate_number', 'Plate'], ['origin_name', 'Origion'],
        ['destination_name', 'Destination'], ['total_km', 'Toatl KM', 'n'], ['dispatch_date', 'Dispach Date', 'd'],
        ['return_date', 'Returnded Date', 'd'], ['days', 'Differance', 'n']
      ], numbered(rows)));
      break;
    }
    case 'operation': {
      let w2 = "approval_status = 'approved'";
      const p2 = [];
      if (from) { w2 += ' AND starting_date >= ?'; p2.push(from); }
      if (to)   { w2 += ' AND starting_date <= ?'; p2.push(to); }
      if (op)   { w2 += ' AND operation_id = ?'; p2.push(op); }
      const rows = await dbAll(
        `SELECT operation_code, customer_name, starting_date, cargo_volume_tons, ton_km, lifted_erte, lifted_outsource,
                GREATEST(cargo_volume_tons - lifted_erte - lifted_outsource, 0) AS remaining,
                cargo_type, tariff_per_ton_km, revenue
         FROM ${V_OPERATION_PROGRESS} AS v WHERE ${w2} ORDER BY starting_date DESC`,
        p2
      );
      for (const x of rows) {
        const vol = parseFloat(x.cargo_volume_tons) || 0;
        const lifted = (parseFloat(x.lifted_erte) || 0) + (parseFloat(x.lifted_outsource) || 0);
        x.progress = vol > 0 ? Math.round((lifted / vol) * 1000) / 10 : null;
        x.op_status = (vol > 0 && lifted >= vol) ? 'Completed' : 'On going';
      }
      S.push(section('Performance by operations', [
        ['no', 'S/No', 'i'], ['operation_code', 'Operation ID'], ['customer_name', 'Clinate Name'],
        ['starting_date', 'Start Date', 'd'], ['cargo_volume_tons', 'Cargo Volume', 'n'], ['ton_km', 'Tone KM', 'n'],
        ['lifted_erte', 'Lifted Tone ERTE', 'n'], ['remaining', 'Remaining Tone', 'n'], ['cargo_type', 'Cargo Type'],
        ['tariff_per_ton_km', 'Tariff', 'm'], ['revenue', 'Revenue', 'm'], ['progress', '%', 'p'], ['op_status', 'Status']
      ], numbered(rows), ['cargo_volume_tons', 'ton_km', 'lifted_erte', 'remaining', 'revenue']));
      break;
    }
    case 'statusdate': {
      const date = validDate(q.date || '') || new Date().toISOString().slice(0, 10);
      const rows = await dbAll(
        `SELECT t.plate_number, m.name AS model_name, g.name AS status_name, g.group_type
         FROM trucks t LEFT JOIN truck_models m ON m.model_id = t.model_id
         LEFT JOIN truck_statuses s ON s.truck_id = t.truck_id AND s.registered_date = ? AND s.approval_status = 'approved'
         LEFT JOIN status_groups g ON g.status_group_id = s.status_group_id
         WHERE t.approval_status = 'approved' ORDER BY t.plate_number`,
        [date]
      );
      const count = {};
      for (const x of rows) {
        if (!x.status_name) {
          x.status_name = 'Not registered';
          x.group_type = '';
        }
        count[x.status_name] = (count[x.status_name] || 0) + 1;
      }
      const sum = Object.entries(count).map(([n, c]) => ({ status_name: n, c }));
      S.push(section(`Summary for ${date}`, [['status_name', 'Status'], ['c', 'Trucks', 'n']], sum, ['c']));
      S.push(section(`Status of each truck on ${date}`, [
        ['plate_number', 'Plate'], ['model_name', 'Model'], ['status_name', 'Status'], ['group_type', 'Group']
      ], rows));
      break;
    }
    case 'statusall': {
      const today = new Date().toISOString().slice(0, 10);
      const f = from || today.slice(0, 7) + '-01';
      const t = to || today;
      const groups = await dbAll("SELECT status_group_id AS id, name FROM status_groups WHERE approval_status = 'approved' ORDER BY sort_order ASC, status_group_id ASC");
      const trucks = await dbAll("SELECT truck_id, plate_number FROM trucks WHERE approval_status = 'approved' ORDER BY plate_number");
      const cnt = await dbAll(
        `SELECT truck_id, status_group_id, COUNT(*) AS c FROM truck_statuses
         WHERE approval_status = 'approved' AND registered_date BETWEEN ? AND ? GROUP BY truck_id, status_group_id`,
        [f, t]
      );
      const map = {};
      for (const c of cnt) {
        if (!map[c.truck_id]) map[c.truck_id] = {};
        map[c.truck_id][c.status_group_id] = parseInt(c.c, 10);
      }
      const cols = [['plate_number', 'Plate']];
      for (const g of groups) {
        cols.push(['g' + g.id, g.name, 'n']);
      }
      cols.push(['total', 'Total days', 'n']);
      const rows = [];
      for (const tr of trucks) {
        const row = { plate_number: tr.plate_number };
        let tot = 0;
        for (const g of groups) {
          const val = map[tr.truck_id]?.[g.id] || 0;
          row['g' + g.id] = val;
          tot += val;
        }
        row.total = tot;
        rows.push(row);
      }
      S.push(section(`Days per status, ${f} to ${t}`, cols, rows, cols.slice(1).map(c => c[0])));
      break;
    }
    case 'statusbygroup': {
      const today = new Date().toISOString().slice(0, 10);
      const f = from || today.slice(0, 7) + '-01';
      const t = to || today;
      if (f > t) throw new Error('The start date must be on or before the end date.');

      const [groups, models, counts] = await Promise.all([
        dbAll("SELECT status_group_id AS id, name FROM status_groups WHERE approval_status = 'approved' ORDER BY sort_order ASC, status_group_id ASC"),
        dbAll("SELECT model_id AS id, name FROM truck_models WHERE approval_status = 'approved' ORDER BY name ASC, model_id ASC"),
        dbAll(
          `SELECT s.status_group_id, t.model_id, COUNT(*) AS c
           FROM truck_statuses s
           JOIN trucks t ON t.truck_id = s.truck_id AND t.approval_status = 'approved'
           WHERE s.approval_status = 'approved' AND s.registered_date BETWEEN ? AND ?
           GROUP BY s.status_group_id, t.model_id`,
          [f, t]
        )
      ]);
      const countByGroupModel = new Map(
        counts.map(row => [`${row.status_group_id}:${row.model_id}`, Number(row.c)])
      );
      const modelCols = models.map(model => [`model_${model.id}`, model.name, 'n']);
      const rows = groups.map(group => {
        const row = { status_name: group.name };
        let total = 0;
        for (const model of models) {
          const count = countByGroupModel.get(`${group.id}:${model.id}`) || 0;
          row[`model_${model.id}`] = count;
          total += count;
        }
        row.total = total;
        return row;
      });
      const cols = [['status_name', 'Status'], ...modelCols, ['total', 'Total', 'n']];
      const reportSection = section(`Status by group, ${f} to ${t}`, cols, rows, cols.slice(1).map(col => col[0]));
      const dayCount = Math.round((Date.parse(`${t}T00:00:00Z`) - Date.parse(`${f}T00:00:00Z`)) / 864e5) + 1;
      reportSection.countLabel = `${dayCount} day${dayCount === 1 ? '' : 's'}`;
      S.push(reportSection);
      break;
    }
    case 'outsource': {
      let w3 = "v.approval_status = 'approved'";
      const p3 = [];
      if (from) { w3 += ' AND v.dispatch_date >= ?'; p3.push(from); }
      if (to)   { w3 += ' AND v.dispatch_date <= ?'; p3.push(to); }
      if (os)   { w3 += ' AND v.outsource_customer_id = ?'; p3.push(os); }
      const rows = await dbAll(
        `SELECT v.operation_code, v.fo_number, v.driver_name, v.plate_number,
                CASE WHEN op.trip_type = 'Yes' THEN 1 ELSE 0 END AS trip_type,
                v.dispatch_date, v.origin_name, v.destination_name,
                v.cargo_volume_tons, v.ton_km, v.distance_with_cargo_km AS dwc, v.distance_without_cargo_km AS dwoc,
                (v.distance_with_cargo_km + v.distance_without_cargo_km) AS total_km, v.tariff, v.revenue
         FROM ${V_OUTSOURCE_PERFORMANCE} v
         JOIN outsource_performance op ON op.outsource_performance_id = v.outsource_performance_id
         WHERE ${w3} ORDER BY v.dispatch_date DESC`,
        p3
      );
      const cols = [
        ['no', 'No', 'i'], ['operation_code', 'Operation'], ['fo_number', 'FO'], ['driver_name', 'Driver name'],
        ['plate_number', 'Plate'], ['trip_type', 'Trip', 'i'],
        ['dispatch_date', 'Date Dis', 'd'], ['origin_name', 'Origion'], ['destination_name', 'Destination'],
        ['cargo_volume_tons', 'Tone', 'n'], ['ton_km', 'Ton KM', 'n'], ['dwc', 'DWC', 'n'], ['dwoc', 'DWOC', 'n'],
        ['total_km', 'Total KM', 'n'], ['tariff', 'Tariff', 'm'], ['revenue', 'Revenue', 'm']
      ];
      S.push(section('Performance by outsource', cols, numbered(rows), ['cargo_volume_tons', 'ton_km', 'dwc', 'dwoc', 'total_km', 'revenue']));
      break;
    }
    case 'freetrucks': {
      const rows = await dbAll(
        `SELECT t.plate_number, m.name AS model_name, t.service_km, t.production_date, t.service_start_date FROM trucks t
         LEFT JOIN truck_models m ON m.model_id = t.model_id
         WHERE t.approval_status = 'approved' AND NOT EXISTS
           (SELECT 1 FROM truck_driver_assignments a WHERE a.truck_id = t.truck_id AND a.assignment_status = 'Attached')
         ORDER BY t.plate_number`
      );
      S.push(section('All free trucks', [
        ['no', 'No', 'i'], ['plate_number', 'Plate Number'], ['model_name', 'Model'], ['service_km', 'SIIKM', 'i'],
        ['production_date', 'Production Date', 'd'], ['service_start_date', 'Start Date', 'd']
      ], numbered(rows)));
      break;
    }
    case 'freedrivers': {
      const rows = await dbAll(
        `SELECT d.id_number, d.full_name, d.sex, d.mobile_number, d.hired_date FROM drivers d
         WHERE d.approval_status = 'approved' AND NOT EXISTS
           (SELECT 1 FROM truck_driver_assignments a WHERE a.driver_id = d.driver_id AND a.assignment_status = 'Attached')
         ORDER BY d.full_name`
      );
      S.push(section('All free drivers', [
        ['no', 'No', 'i'], ['id_number', 'drivereID'], ['full_name', 'Name'], ['sex', 'Sex'],
        ['mobile_number', 'Telephone'], ['hired_date', 'HireDate', 'd']
      ], numbered(rows)));
      break;
    }
    default:
      throw new Error('Unknown report.');
  }

  return { sections: S };
}

function getProfilePhoto(userId) {
  for (const ext of ['jpg', 'png', 'webp']) {
    const photoPath = path.join(profilesDir, `${userId}.${ext}`);
    if (fs.existsSync(photoPath)) {
      const stat = fs.statSync(photoPath);
      return `image/profiles/${userId}.${ext}?v=${Math.floor(stat.mtimeMs)}`;
    }
  }
  return null;
}

// Router handler for '/', '/index', '/index.php', '/recordoff', '/recordoff.php'
router.all(['/', '/index', '/index.php', '/recordoff', '/recordoff.php'], uploadProfilePhoto.single('photo'), async (req, res) => {
  ensureSessionCsrf(req);
  const user = req.user;
  const UID = user.user_id;
  const isReviewer = ['director', 'data_analysis'].includes(user.role);
  const canEditAll = ['director', 'data_analysis', 'record_officer'].includes(user.role);
  const isReadOnly = user.role === 'team_leader';

  const isRecordOfficerRoute = req.path.includes('recordoff');
  if (isRecordOfficerRoute && user.role !== 'record_officer') {
    if (req.query.api !== undefined) {
      return res.status(403).json({ ok: false, error: 'The Record Officer dashboard is only available to Record Officers.' });
    }
    return res.redirect('/index');
  }
  if (!isRecordOfficerRoute && user.role === 'record_officer' && req.query.api === undefined) {
    return res.redirect('/recordoff');
  }

  const dashboardEndpoint = isRecordOfficerRoute ? 'recordoff' : 'index';

  if (req.query.logout !== undefined) {
    return req.session.destroy(() => res.redirect('/login'));
  }

  const isApi = req.query.api !== undefined;
  const profilePhoto = getProfilePhoto(UID);

  // Render view
  if (!isApi && req.method === 'GET') {
    const nameParts = (user.full_name || '').trim().split(/\s+/);
    return res.render('index', {
      roleName: user.role_name,
      userName: user.full_name,
      profileFirstName: nameParts[0] || '',
      profileLastName: nameParts.slice(1).join(' ') || '',
      profilePhone: user.phone_number || '',
      initials: (user.full_name || 'U').slice(0, 2).toUpperCase(),
      hasProfilePhoto: Boolean(profilePhoto),
      profilePhoto,
      U: user,
      CSRF: req.session.csrf,
      dashboardEndpoint,
      isRecordOfficerRoute
    });
  }

  // -----------------------------------------------------------
  // API ROUTING
  // -----------------------------------------------------------
  const action = req.query.api;
  const isPost = req.method === 'POST';
  const body = req.body || {};

  if (isPost && action !== 'profile_photo') {
    const token = req.headers['x-csrf-token'] || body.csrf || '';
    if (token !== req.session.csrf) {
      return res.status(403).json({ ok: false, error: 'Security check failed. Reload the page and try again.' });
    }
  }

  const writeActions = [
    'save', 'delete', 'detach', 'daily_save', 'profile_save',
    'password_change', 'profile_photo', 'profile_photo_remove', 'notifications_read',
    'message_reply', 'message_replies_read', 'activity_notifications_read'
  ];
  if (writeActions.includes(action) && !isPost) {
    return res.status(405).json({ ok: false, error: 'Use POST for this action.' });
  }

  try {
    switch (action) {
      case 'profile_save': {
        const firstName = (body.first_name || '').trim();
        const lastName = (body.last_name || '').trim();
        const phone = (body.phone_number || '').trim();

        if (!firstName || !lastName) throw new Error('First name and last name are required.');
        if (firstName.length > 75 || lastName.length > 75) throw new Error('Names must be 75 characters or fewer.');
        if (!validPersonName(firstName) || !validPersonName(lastName)) {
          throw new Error('Names can contain letters, spaces, apostrophes, or hyphens only.');
        }

        const fullName = `${firstName} ${lastName}`;
        if (fullName.length > 150) throw new Error('Combined name must be 150 characters or fewer.');
        if (phone && !validMobileNumber(phone)) throw new Error('Phone number must be 10 digits and start with 09.');

        const profileChanges = [];
        if (user.full_name !== fullName) profileChanges.push('full_name');
        if (user.phone_number !== phone) profileChanges.push('phone_number');

        if (profileChanges.length) {
          await dbRun('UPDATE users SET full_name = ? WHERE user_id = ?', [fullName, UID]);
          await dbRun(
            'INSERT INTO tims_user_profiles (user_id, phone_number) VALUES (?, ?) ON DUPLICATE KEY UPDATE phone_number = VALUES(phone_number)',
            [UID, phone]
          );
          await audit(UID, 'profile_update', 'users', UID, 'Fields: ' + profileChanges.join(', '));
        }

        return res.json({ ok: true, name: fullName, phone });
      }

      case 'password_change': {
        const current = String(body.current_password || '');
        const newPw = String(body.new_password || '');
        const confirm = String(body.confirm_password || '');

        const hash = await dbVal('SELECT password_hash FROM users WHERE user_id = ?', [UID]);
        if (!current || !verifyBcryptPassword(current, hash)) throw new Error('Current password is incorrect.');
        if (newPw.length < 8 || newPw.length > 72) throw new Error('New password must be between 8 and 72 characters.');
        if (newPw !== confirm) throw new Error('New password and confirmation do not match.');
        if (verifyBcryptPassword(newPw, hash)) throw new Error('Choose a new password different from your current password.');

        let newUsername = user.username;
        if (user.role === 'director' && body.username) {
          const requestedUsername = String(body.username).trim();
          if (requestedUsername && requestedUsername !== user.username) {
            if (!/^[A-Za-z0-9._-]{3,80}$/.test(requestedUsername)) {
              throw new Error('Username must be 3 to 80 characters: letters, digits, dot, dash or underscore.');
            }
            const inUse = await dbVal('SELECT 1 FROM users WHERE username = ? AND user_id <> ?', [requestedUsername, UID]);
            if (inUse) throw new Error('This username is already in use.');
            newUsername = requestedUsername;
          }
        }
        await dbRun('UPDATE users SET username = ?, password_hash = ? WHERE user_id = ?', [newUsername, hashPassword(newPw), UID]);
        await audit(UID, 'password_change', 'users', UID);
        return res.json({ ok: true, username: newUsername });
      }

      case 'profile_photo': {
        if (!req.file) throw new Error('Choose an image to upload.');
        const ext = req.file.mimetype === 'image/jpeg' ? 'jpg' : (req.file.mimetype === 'image/png' ? 'png' : 'webp');
        const dest = path.join(profilesDir, `${UID}.${ext}`);
        fs.writeFileSync(dest, req.file.buffer);

        for (const otherExt of ['jpg', 'png', 'webp']) {
          if (otherExt !== ext) {
            const old = path.join(profilesDir, `${UID}.${otherExt}`);
            if (fs.existsSync(old)) fs.unlinkSync(old);
          }
        }
        await audit(UID, 'profile_photo', 'users', UID, 'Uploaded profile photo');
        return res.json({ ok: true, photo: `image/profiles/${UID}.${ext}?v=${Date.now()}` });
      }

      case 'profile_photo_remove': {
        for (const ext of ['jpg', 'png', 'webp']) {
          const old = path.join(profilesDir, `${UID}.${ext}`);
          if (fs.existsSync(old)) fs.unlinkSync(old);
        }
        await audit(UID, 'profile_photo_remove', 'users', UID, 'Removed profile photo');
        return res.json({ ok: true });
      }

      case 'boot': {
        const mods = {};
        for (const [k, M] of Object.entries(MODS)) {
          const f = {};
          for (const [fn, d] of Object.entries(M.fields)) {
            f[fn] = d[1] === 'plate' ? (d[3] || d[0]) : d[0];
          }
          mods[k] = {
            title: M.title,
            one: M.one,
            pk: M.pk,
            fields: f,
            cols: M.cols,
            ui: M.ui || {},
            sel: M.sel || {}
          };
        }
        return res.json({
          ok: true,
          mods,
          pending: {},
          total: 0,
          can: { review: isReviewer, write: !isReadOnly, edit: canEditAll, reports: user.role !== 'record_officer' },
          user: { id: UID, name: user.full_name, role: user.role_name, role_code: user.role },
          today: new Date().toISOString().slice(0, 10)
        });
      }

      case 'pending': {
        return res.json({ ok: true, pending: {}, total: 0 });
      }

      case 'notification_count': {
        if (user.role !== 'director') return res.json({ ok: true, count: 0 });
        const unreadMessages = parseInt(await dbVal(
          'SELECT COUNT(*) FROM director_message_recipients WHERE recipient_id = ? AND read_at IS NULL',
          [UID]
        ) || 0, 10);
        const unreadReplies = parseInt(await dbVal(
          'SELECT COUNT(*) FROM director_message_replies WHERE director_id = ? AND sender_id <> ? AND director_read_at IS NULL',
          [UID, UID]
        ) || 0, 10);
        return res.json({ ok: true, count: unreadMessages + unreadReplies });
      }

      case 'activity_notification_count': {
        const count = parseInt(await dbVal(
          'SELECT COUNT(*) FROM director_notifications WHERE recipient_id = ? AND read_at IS NULL',
          [UID]
        ) || 0, 10);
        return res.json({ ok: true, count });
      }

      case 'activity_notifications': {
        const notifications = await dbAll(
          `SELECT n.notification_id, n.event_type, n.entity_type, n.entity_id, n.message,
                  n.created_at, n.read_at, u.full_name AS actor_name
           FROM director_notifications n
           LEFT JOIN users u ON u.user_id = n.actor_id
           WHERE n.recipient_id = ?
           ORDER BY n.notification_id DESC LIMIT 100`,
          [UID]
        );
        return res.json({ ok: true, rows: notifications });
      }

      case 'activity_notifications_read': {
        let ids = body.ids || [];
        if (!Array.isArray(ids)) throw new Error('Invalid notification selection.');
        ids = [...new Set(ids.map(Number).filter(id => id > 0))].slice(0, 100);
        if (ids.length) {
          await dbRun(
            `UPDATE director_notifications SET read_at = NOW()
             WHERE recipient_id = ? AND read_at IS NULL AND notification_id IN (${ids.map(() => '?').join(',')})`,
            [UID, ...ids]
          );
        }
        return res.json({ ok: true });
      }

      case 'notifications': {
        if (user.role !== 'director') throw new Error('Notifications are available to Directors only.');
        const notifications = await dbAll(
          `SELECT m.message_id, m.message, m.sent_at, u.full_name AS sender_name, r.read_at
           FROM director_message_recipients r
           JOIN director_messages m ON m.message_id = r.message_id
           LEFT JOIN users u ON u.user_id = m.sender_id
           WHERE r.recipient_id = ?
           ORDER BY m.message_id DESC LIMIT 100`,
          [UID]
        );

        const messageIds = [...new Set(notifications.map(n => n.message_id))];
        const repliesByMessage = {};
        if (messageIds.length) {
          const replies = await dbAll(
            `SELECT x.message_id, x.reply_id, x.message, x.sent_at, x.sender_id, x.director_read_at,
                    u.full_name AS sender_name
             FROM director_message_replies x
             LEFT JOIN users u ON u.user_id = x.sender_id
             WHERE x.director_id = ? AND x.message_id IN (${messageIds.map(() => '?').join(',')})
             ORDER BY x.message_id, x.reply_id`,
            [UID, ...messageIds]
          );
          for (const rep of replies) {
            if (!repliesByMessage[rep.message_id]) repliesByMessage[rep.message_id] = [];
            repliesByMessage[rep.message_id].push(rep);
          }
        }
        for (const notif of notifications) {
          notif.replies = repliesByMessage[notif.message_id] || [];
        }
        return res.json({ ok: true, rows: notifications });
      }

      case 'message_reply': {
        if (user.role !== 'director') throw new Error('Only Directors can reply to these messages.');
        const messageId = parseInt(body.message_id, 10);
        const message = (body.message || '').trim();
        if (!messageId || !(await dbVal('SELECT 1 FROM director_message_recipients WHERE message_id = ? AND recipient_id = ?', [messageId, UID]))) {
          throw new Error('This message thread is not available to your account.');
        }
        if (!message || message.length > 2000) throw new Error('Enter a reply of 1 to 2000 characters.');

        await dbRun(
          'INSERT INTO director_message_replies (message_id, director_id, sender_id, message) VALUES (?, ?, ?, ?)',
          [messageId, UID, UID, message]
        );
        await audit(UID, 'reply_admin_message', 'users', null, `Replied to System Admin message #${messageId}`);
        return res.json({ ok: true });
      }

      case 'message_replies_read': {
        if (user.role !== 'director') throw new Error('Only Directors can update message read status.');
        let ids = body.ids || [];
        if (!Array.isArray(ids)) throw new Error('Invalid reply selection.');
        ids = [...new Set(ids.map(Number).filter(id => id > 0))].slice(0, 200);
        if (ids.length) {
          await dbRun(
            `UPDATE director_message_replies SET director_read_at = NOW()
             WHERE director_id = ? AND sender_id <> ? AND director_read_at IS NULL AND reply_id IN (${ids.map(() => '?').join(',')})`,
            [UID, UID, ...ids]
          );
        }
        return res.json({ ok: true });
      }

      case 'notifications_read': {
        if (user.role !== 'director') throw new Error('Notifications are available to Directors only.');
        let ids = body.ids || [];
        if (!Array.isArray(ids)) throw new Error('Invalid notification selection.');
        ids = [...new Set(ids.map(Number).filter(id => id > 0))].slice(0, 100);
        if (ids.length) {
          await dbRun(
            `UPDATE director_message_recipients SET read_at = NOW()
             WHERE recipient_id = ? AND read_at IS NULL AND message_id IN (${ids.map(() => '?').join(',')})`,
            [UID, ...ids]
          );
        }
        return res.json({ ok: true });
      }

      case 'options': {
        return res.json({ ok: true, opt: await optionLists() });
      }

      case 'list': {
        const k = req.query.m;
        modGet(k);
        return res.json({ ok: true, rows: await listModule(k) });
      }

      case 'edit_history': {
        const k = req.query.m;
        const M = modGet(k);
        const id = parseInt(req.query.id, 10);
        if (!id || id < 1) throw new Error('Select a valid record.');

        const record = await dbOne(
          `SELECT x.is_edited, x.approval_note, x.edited_by, u.full_name AS edited_name
           FROM \`${M.table}\` x LEFT JOIN users u ON u.user_id = x.edited_by
           WHERE x.\`${M.pk}\` = ?`,
          [id]
        );
        if (!record) throw new Error('Record not found.');

        const history = await dbAll(
          `SELECT h.changes_json, h.edited_at, u.full_name AS edited_name
           FROM record_edit_history h
           LEFT JOIN users u ON u.user_id = h.edited_by
           WHERE h.entity_type = ? AND h.entity_id = ?
           ORDER BY h.history_id ASC`,
          [k, id]
        );

        for (const h of history) {
          h.changes = JSON.parse(h.changes_json);
          delete h.changes_json;
        }

        return res.json({
          ok: true,
          is_edited: parseInt(record.is_edited || 0, 10),
          approval_note: record.approval_note,
          edited_name: record.edited_name,
          history
        });
      }

      case 'save': {
        const k = body.m;
        const id = body.id !== undefined && body.id !== null && body.id !== '' ? parseInt(body.id, 10) : null;
        const conn = await getConnection();
        try {
          await conn.beginTransaction();
          const r = await saveModule(k, id, body.data || {}, user);
          await conn.commit();
          return res.json({ ok: true, id: r.id });
        } catch (err) {
          await conn.rollback();
          throw err;
        } finally {
          conn.release();
        }
      }

      case 'delete': {
        if (!isReviewer) throw new Error('Only authorized roles can do this.');
        const k = body.m;
        const M = modGet(k);
        const id = parseInt(body.id, 10);
        if (!id || id < 1) throw new Error('Select a valid record to delete.');

        const conn = await getConnection();
        try {
          await conn.beginTransaction();
          const [rows] = await conn.query(`SELECT * FROM \`${M.table}\` WHERE \`${M.pk}\` = ? FOR UPDATE`, [id]);
          if (!rows.length) throw new Error('The selected record was not found.');

          const snap = rows[0];
          await conn.query(
            'INSERT INTO deleted_records (entity_type, table_name, record_id, row_json, deleted_by) VALUES (?, ?, ?, ?, ?)',
            [k, M.table, id, JSON.stringify(snap), UID]
          );
          await conn.query(`DELETE FROM \`${M.table}\` WHERE \`${M.pk}\` = ?`, [id]);
          await conn.commit();
          await audit(UID, 'delete', k, id, 'Deletion awaiting System Admin approval');
          return res.json({ ok: true, pending_admin_approval: true });
        } catch (err) {
          await conn.rollback();
          throw err;
        } finally {
          conn.release();
        }
      }

      case 'detach': {
        if (!isReviewer) throw new Error('Only authorized roles can do this.');
        const id = parseInt(body.id, 10);
        if (!id || id < 1) throw new Error('Select a valid assignment.');

        const conn = await getConnection();
        try {
          await conn.beginTransaction();
          const [rows] = await conn.query('SELECT assignment_status, detach_date FROM truck_driver_assignments WHERE assignment_id = ? FOR UPDATE', [id]);
          if (!rows.length || rows[0].assignment_status !== 'Attached') {
            throw new Error('This assignment is already detached.');
          }
          const old = rows[0];
          const detachDate = new Date().toISOString().slice(0, 10);
          await conn.query(
            "UPDATE truck_driver_assignments SET assignment_status = 'Detached', detach_date = ?, is_edited = 1, edited_by = ? WHERE assignment_id = ?",
            [detachDate, UID, id]
          );
          await recordEditHistory('assign', id, [
            { field: 'Assignment status', old: old.assignment_status, new: 'Detached' },
            { field: 'Detach date', old: old.detach_date, new: detachDate }
          ], UID);
          await conn.commit();
          await audit(UID, 'detach', 'assign', id);
          return res.json({ ok: true });
        } catch (err) {
          await conn.rollback();
          throw err;
        } finally {
          conn.release();
        }
      }

      case 'distance': {
        const f = parseInt(req.query.from, 10) || 0;
        const t = parseInt(req.query.to, 10) || 0;
        const km = await dbVal(
          `SELECT distance_km FROM distances WHERE approval_status = 'approved'
           AND ((origin_place_id = ? AND destination_place_id = ?) OR (origin_place_id = ? AND destination_place_id = ?))
           ORDER BY distance_id DESC LIMIT 1`,
          [f, t, t, f]
        );
        return res.json({ ok: true, km });
      }

      case 'daily_get': {
        const date = validDate(req.query.date || '') || new Date().toISOString().slice(0, 10);
        const rows = await dbAll(
          `SELECT t.truck_id, t.plate_number, m.name AS model_name, s.status_group_id, s.approval_status AS st
           FROM trucks t LEFT JOIN truck_models m ON m.model_id = t.model_id
           LEFT JOIN truck_statuses s ON s.truck_id = t.truck_id AND s.registered_date = ?
           WHERE t.approval_status = 'approved' ORDER BY t.plate_number`,
          [date]
        );
        const groups = await dbAll("SELECT status_group_id AS id, name, group_type, sub_group FROM status_groups WHERE approval_status = 'approved' ORDER BY sort_order ASC, status_group_id ASC");
        return res.json({ ok: true, date, rows, groups });
      }

      case 'daily_save': {
        if (isReadOnly) throw new Error('Team leader accounts are read-only and cannot modify daily status.');
        const date = validDate(body.date || '');
        if (!date) throw new Error('Select a valid date.');
        if (date > new Date().toISOString().slice(0, 10)) throw new Error('The registered date cannot be in the future.');

        const items = Array.isArray(body.items) ? body.items : [];
        if (!items.length) throw new Error('Nothing to save.');

        const now = new Date().toISOString().slice(0, 19).replace('T', ' ');
        const status = 'approved';
        const rev = isReviewer ? UID : null;
        const revAt = isReviewer ? now : null;

        let n = 0;
        const conn = await getConnection();
        try {
          await conn.beginTransaction();
          for (const it of items) {
            const tid = parseInt(it.truck_id, 10);
            const gid = parseInt(it.status_group_id, 10);
            if (!tid || !gid) throw new Error('Select a valid truck and status for every change.');

            const [existingRows] = await conn.query('SELECT * FROM truck_statuses WHERE truck_id = ? AND registered_date = ? FOR UPDATE', [tid, date]);
            const existing = existingRows[0] || null;

            if (!canEditAll && existing && Number(existing.entered_by) !== Number(UID)) {
              throw new Error('You can only change daily status records you entered.');
            }

            if (existing && existing.status_group_id === gid && existing.approval_status === status && !String(existing.approval_note || '').trim()) {
              continue;
            }

            await conn.query(
              `INSERT INTO truck_statuses (truck_id, status_group_id, registered_date, approval_status, entered_by, reviewed_by, reviewed_at)
               VALUES (?, ?, ?, ?, ?, ?, ?)
               ON DUPLICATE KEY UPDATE status_group_id = VALUES(status_group_id), approval_status = VALUES(approval_status),
                 reviewed_by = VALUES(reviewed_by), reviewed_at = VALUES(reviewed_at), approval_note = NULL, is_edited = 1, edited_by = VALUES(entered_by)`,
              [tid, gid, date, status, UID, rev, revAt]
            );

            if (existing) {
              const changes = [];
              if (existing.status_group_id !== gid) {
                changes.push({ field: 'Status group ID', old: existing.status_group_id, new: gid });
              }
              if (existing.approval_status !== status) {
                changes.push({ field: 'Approval status', old: existing.approval_status, new: status });
              }
              await recordEditHistory('statuses', existing.truck_status_id, changes, UID);
            }
            n++;
          }

          await audit(UID, 'daily_status', 'statuses', null, `${n} trucks on ${date}`);
          await conn.commit();
          return res.json({ ok: true, n });
        } catch (err) {
          await conn.rollback();
          throw err;
        } finally {
          conn.release();
        }
      }

      case 'dashboard': {
        const today = new Date().toISOString().slice(0, 10);
        const ms = today.slice(0, 7) + '-01';

        const counts = {
          trucks: parseInt(await dbVal("SELECT COUNT(*) FROM trucks WHERE approval_status = 'approved'") || 0, 10),
          drivers: parseInt(await dbVal("SELECT COUNT(*) FROM drivers WHERE approval_status = 'approved'") || 0, 10),
          operations: parseInt(await dbVal("SELECT COUNT(*) FROM operations WHERE approval_status = 'approved'") || 0, 10),
          customers: parseInt(await dbVal("SELECT COUNT(*) FROM customers WHERE approval_status = 'approved'") || 0, 10),
          my_waiting: 0,
          free_trucks: parseInt(await dbVal(
            `SELECT COUNT(*) FROM trucks t WHERE t.approval_status = 'approved' AND NOT EXISTS
             (SELECT 1 FROM truck_driver_assignments a WHERE a.truck_id = t.truck_id AND a.assignment_status = 'Attached')`
          ) || 0, 10),
          free_drivers: parseInt(await dbVal(
            `SELECT COUNT(*) FROM drivers d WHERE d.approval_status = 'approved' AND NOT EXISTS
             (SELECT 1 FROM truck_driver_assignments a WHERE a.driver_id = d.driver_id AND a.assignment_status = 'Attached')`
          ) || 0, 10)
        };

        const month = (await dbOne(
          `SELECT COALESCE(SUM(trip_count), 0) AS trips,
                  COALESCE(SUM(ton_km), 0) AS ton_km,
                  COALESCE(SUM(revenue), 0) AS revenue,
                  COALESCE(SUM(total_expense), 0) AS expense,
                  COALESCE(SUM(operating_profit), 0) AS profit
           FROM ${V_ERTE_PERFORMANCE} AS v WHERE approval_status = 'approved' AND dispatch_date >= ?`,
          [ms]
        )) || { trips: 0, ton_km: 0, revenue: 0, expense: 0, profit: 0 };

        const osm = (await dbOne(
          `SELECT COALESCE(SUM(ton_km), 0) AS ton_km, COALESCE(SUM(revenue), 0) AS revenue
           FROM ${V_OUTSOURCE_PERFORMANCE} AS v WHERE approval_status = 'approved' AND dispatch_date >= ?`,
          [ms]
        )) || { ton_km: 0, revenue: 0 };

        const groups = await dbAll(
          `SELECT g.name, g.group_type, COUNT(s.truck_status_id) AS c FROM status_groups g
           LEFT JOIN truck_statuses s ON s.status_group_id = g.status_group_id AND s.registered_date = ? AND s.approval_status = 'approved'
           WHERE g.approval_status = 'approved' GROUP BY g.status_group_id, g.name, g.group_type, g.sort_order ORDER BY g.sort_order ASC, g.status_group_id ASC`,
          [today]
        );

        const ops = await dbAll(
          `SELECT operation_code, customer_name, cargo_volume_tons, (lifted_erte + lifted_outsource) AS lifted
           FROM ${V_OPERATION_PROGRESS} AS v WHERE approval_status = 'approved' ORDER BY starting_date DESC, operation_id DESC LIMIT 8`
        );

        const monthLabel = new Date().toLocaleString('en-US', { month: 'long', year: 'numeric' });
        return res.json({ ok: true, counts, month, os: osm, groups, ops, month_label: monthLabel, today });
      }

      case 'report': {
        if (user.role === 'record_officer') throw new Error('You do not have permission to view reports.');
        const reportResult = await handleReport(String(req.query.r || ''), req.query);
        return res.json({ ok: true, ...reportResult });
      }

      case 'export_all': {
        if (user.role === 'record_officer') throw new Error('You do not have permission to view reports.');
        const sections = [];
        for (const [k, M] of Object.entries(MODS)) {
          const keys = M.cols.map(c => c[0]);
          const rows = await listModule(k, 'approved');
          const cleanRows = rows.map(r => {
            const out = {};
            for (const key of keys) {
              out[key] = r[key];
            }
            return out;
          });
          sections.push({ title: M.title, cols: M.cols, rows: cleanRows, totals: null });
        }
        return res.json({ ok: true, sections });
      }

      default:
        throw new Error('Unknown action.');
    }
  } catch (err) {
    console.error('Dashboard API error:', err);
    return res.status(400).json({ ok: false, error: friendlyDb(err) || err.message });
  }
});

module.exports = router;
