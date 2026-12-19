const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { dbOne, dbRun } = require('../config/db');

function ensureSessionCsrf(req) {
  if (!req.session.csrf) req.session.csrf = crypto.randomBytes(16).toString('hex');
  if (!req.session.recovery_csrf) req.session.recovery_csrf = crypto.randomBytes(32).toString('hex');
  if (!req.session.oil_csrf) req.session.oil_csrf = crypto.randomBytes(32).toString('hex');
  if (!req.session.form_workflow_csrf) req.session.form_workflow_csrf = crypto.randomBytes(32).toString('hex');
  if (!req.session.documents_csrf) req.session.documents_csrf = crypto.randomBytes(32).toString('hex');
}

function verifyBcryptPassword(password, hash) {
  if (!hash || !password) return false;
  const normalizedHash = hash.startsWith('$2y$') ? hash.replace(/^\$2y\$/, '$2a$') : hash;
  try {
    return bcrypt.compareSync(password, normalizedHash);
  } catch (e) {
    return false;
  }
}

function hashPassword(password) {
  return bcrypt.hashSync(password, 10);
}

function validPersonName(name) {
  if (!name || typeof name !== 'string') return false;
  return /^\p{L}+(?:[ '\u2019-]\p{L}+)*$/u.test(name.trim());
}

function validMobileNumber(phone) {
  if (!phone || typeof phone !== 'string') return false;
  return /^09[0-9]{8}$/.test(phone.trim());
}

function validDate(d) {
  if (!d || typeof d !== 'string') return null;
  const m = d.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const year = parseInt(m[1], 10);
  const month = parseInt(m[2], 10);
  const day = parseInt(m[3], 10);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const dt = new Date(year, month - 1, day);
  return dt.getFullYear() === year && dt.getMonth() === month - 1 && dt.getDate() === day ? d : null;
}

function validDatetime(value) {
  if (!value || typeof value !== 'string') return null;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return null;
  const [datePart, timePart] = value.split('T');
  if (!validDate(datePart)) return null;
  return `${datePart} ${timePart}:00`;
}

function friendlyDb(err) {
  if (!err) return null;
  const code = err.errno || err.code;
  if (!code && !err.sqlState && !err.sqlMessage) {
    return null; // Regular validation or application error, use err.message directly
  }
  const msg = err.message || '';
  if (code === 1062 || code === 'ER_DUP_ENTRY') {
    const map = {
      'uq_trucks_plate': 'This plate number already exists.',
      'uq_drivers_id_number': 'This driver ID number already exists.',
      'uq_truck_models_name': 'This truck model already exists.',
      'uq_regions_name': 'This region already exists.',
      'uq_zones_region_name': 'This zone already exists in the selected region.',
      'uq_woredas_zone_name': 'This woreda already exists in the selected zone.',
      'uq_places_woreda_name': 'This place already exists in the selected woreda.',
      'uq_distances_pair': 'A distance for this origin and destination already exists.',
      'uq_customers_name': 'This customer already exists.',
      'uq_outsource_customers_name': 'This outsource customer already exists.',
      'uq_operations_code': 'This operation ID already exists.',
      'uq_erte_performance_fo': 'This FO number is already registered.',
      'uq_status_groups_name': 'This status name already exists.',
      'uq_truck_status_day': 'This truck already has a status for that date.',
      'uq_assign_one_driver_per_truck': 'This truck already has an attached driver. Detach it first.',
      'uq_assign_one_truck_per_driver': 'This driver is already attached to another truck. Detach it first.',
      'uq_users_username': 'This username already exists.'
    };
    for (const [key, text] of Object.entries(map)) {
      if (msg.includes(key)) return text;
    }
    return 'This record already exists (duplicate value).';
  }
  if (code === 1451 || code === 'ER_ROW_IS_REFERENCED_2') {
    return 'This record cannot be deleted because other records use it.';
  }
  if (code === 1452 || code === 'ER_NO_REFERENCED_ROW_2') {
    return 'A selected value does not exist any more. Refresh the page and try again.';
  }
  if (code === 1406 || code === 'ER_DATA_TOO_LONG') {
    return 'One of the values is too long.';
  }
  if (code === 1264 || code === 1366 || code === 1292) {
    return 'A number or date value is not valid.';
  }
  console.error('TIMS DB Error:', err);
  return err.sqlMessage ? `Database error: ${err.sqlMessage}` : 'Database error.';
}

async function audit(userId, action, entity, id, details = '') {
  try {
    await dbRun(
      'INSERT INTO audit_log (user_id, action, entity_type, entity_id, details) VALUES (?,?,?,?,?)',
      [userId, action, entity, id, details]
    );
  } catch (err) {
    console.error('Audit log failed:', err.message);
  }
}

function auditRealActionCondition(alias = 'a') {
  return `NOT ((${alias}.action = 'update' AND ${alias}.details = 'No field values changed')
    OR (${alias}.action = 'approve_all' AND ${alias}.details = '0 records')
    OR (${alias}.action = 'daily_status' AND ${alias}.details LIKE '0 trucks on %')
    OR (${alias}.action = 'activity_clear' AND ${alias}.details = '0 actions and 0 logins cleared'))`;
}

async function getCurrentUser(userId) {
  if (!userId) return null;
  return await dbOne(
    `SELECT u.user_id, u.full_name, u.username, u.gender, COALESCE(p.phone_number, '') AS phone_number,
            r.code AS role, r.name AS role_name, u.is_active
     FROM users u
     JOIN roles r ON r.role_id = u.role_id
     LEFT JOIN tims_user_profiles p ON p.user_id = u.user_id
     WHERE u.user_id = ? AND u.is_active = 1`,
    [userId]
  );
}

function requireAuth(allowedRoles = []) {
  return async (req, res, next) => {
    ensureSessionCsrf(req);
    const userId = req.session.user_id;
    const isApi = req.query.api !== undefined || req.headers.accept?.includes('application/json');

    if (!userId) {
      if (isApi) {
        return res.status(401).json({ ok: false, error: 'Session expired. Please log in again.' });
      }
      return res.redirect('/login');
    }

    const user = await getCurrentUser(userId);
    if (!user) {
      req.session.destroy();
      if (isApi) {
        return res.status(401).json({ ok: false, error: 'Access denied.' });
      }
      return res.redirect('/login');
    }

    if (allowedRoles.length > 0 && !allowedRoles.includes(user.role)) {
      if (isApi) {
        return res.status(403).json({ ok: false, error: 'Access denied for this role.' });
      }
      if (user.role === 'system_admin') return res.redirect('/admin');
      if (user.role === 'record_officer') return res.redirect('/recordoff');
      return res.redirect('/index');
    }

    req.user = user;
    next();
  };
}

module.exports = {
  ensureSessionCsrf,
  verifyBcryptPassword,
  hashPassword,
  validPersonName,
  validMobileNumber,
  validDate,
  validDatetime,
  friendlyDb,
  audit,
  auditRealActionCondition,
  getCurrentUser,
  requireAuth
};
