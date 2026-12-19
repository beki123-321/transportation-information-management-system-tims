const express = require('express');
const router = express.Router();
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { dbAll, dbOne, dbVal, dbRun, getConnection, V_ERTE_PERFORMANCE, V_OPERATION_PROGRESS, V_OUTSOURCE_PERFORMANCE } = require('../config/db');
const {
  ensureSessionCsrf,
  verifyBcryptPassword,
  hashPassword,
  validPersonName,
  validMobileNumber,
  validDatetime,
  friendlyDb,
  audit,
  auditRealActionCondition,
  requireAuth
} = require('../middleware/auth');
const { uploadProfilePhoto, profilesDir } = require('../middleware/upload');

// System Admin only - applied directly to admin routes
router.use(['/admin', '/admin.php'], requireAuth(['system_admin']));

const TABLES = {
  trucks: ['trucks', 'truck_id', 'Trucks', 'truck'],
  models: ['truck_models', 'model_id', 'Truck models', 'truck model'],
  drivers: ['drivers', 'driver_id', 'Drivers', 'driver'],
  operations: ['operations', 'operation_id', 'Operations', 'operation'],
  regions: ['regions', 'region_id', 'Regions', 'region'],
  zones: ['zones', 'zone_id', 'Zones', 'zone'],
  woredas: ['woredas', 'woreda_id', 'Woredas', 'woreda'],
  places: ['places', 'place_id', 'Places', 'place'],
  distances: ['distances', 'distance_id', 'Distances', 'distance'],
  customers: ['customers', 'customer_id', 'Customers', 'customer'],
  outsource: ['outsource_customers', 'outsource_customer_id', 'Outsource customers', 'outsource customer'],
  performance: ['erte_performance', 'performance_id', 'Performance (ERTE)', 'ERTE performance'],
  osperformance: ['outsource_performance', 'outsource_performance_id', 'Performance (Outsource)', 'outsource performance'],
  statuses: ['truck_statuses', 'truck_status_id', 'Truck status', 'truck status'],
  statusgroups: ['status_groups', 'status_group_id', 'Status groups', 'status group'],
  assign: ['truck_driver_assignments', 'assignment_id', 'Truck driver assign', 'assignment']
};

const LABEL_COL = {
  trucks: 'plate_number',
  models: 'name',
  drivers: 'full_name',
  operations: 'operation_code',
  regions: 'name',
  zones: 'name',
  woredas: 'name',
  places: 'name',
  customers: 'name',
  outsource: 'name',
  performance: 'fo_number',
  osperformance: 'fo_number',
  statusgroups: 'name'
};

async function nm(table, col, pk, id) {
  if (!id) return null;
  const val = await dbVal(`SELECT \`${col}\` FROM \`${table}\` WHERE \`${pk}\` = ?`, [parseInt(id, 10)]);
  return val !== null ? String(val) : null;
}

async function recordLabel(k, row, recordId) {
  if (k === 'assign') {
    const p = (await nm('trucks', 'plate_number', 'truck_id', row.truck_id)) || `truck #${row.truck_id || '?'}`;
    const d = (await nm('drivers', 'full_name', 'driver_id', row.driver_id)) || `driver #${row.driver_id || '?'}`;
    return `${p} / ${d}`;
  }
  if (k === 'distances') {
    const a = (await nm('places', 'name', 'place_id', row.origin_place_id)) || '?';
    const b = (await nm('places', 'name', 'place_id', row.destination_place_id)) || '?';
    return `${a} to ${b} (${row.distance_km || '?'} KM)`;
  }
  if (k === 'statuses') {
    const p = (await nm('trucks', 'plate_number', 'truck_id', row.truck_id)) || `truck #${row.truck_id || '?'}`;
    return `${p} on ${row.registered_date || '?'}`;
  }
  const col = LABEL_COL[k] || '';
  if (col && row[col]) {
    return `${k === 'performance' || k === 'osperformance' ? 'FO ' : ''}${row[col]}`;
  }
  return `ID ${recordId}`;
}

async function notifyDeletedDecision(deleted, decision, actorId) {
  const entityType = deleted.entity_type;
  const recordId = deleted.record_id;
  let row = {};
  try {
    row = JSON.parse(deleted.row_json || '{}');
  } catch (e) {}

  const moduleTitle = TABLES[entityType]?.[2] || entityType.charAt(0).toUpperCase() + entityType.slice(1);
  const label = await recordLabel(entityType, row, recordId);
  const restored = decision === 'restore';
  const eventType = restored ? 'deleted_request_rejected' : 'deleted_request_approved';
  const outcome = restored ? 'rejected; the record has been restored' : 'approved; the record has been permanently deleted';
  const message = `System Admin ${outcome} the deletion request for ${moduleTitle} (${label}).`;

  const recipientIds = [...new Set([deleted.deleted_by, row.entered_by].filter(id => id && id > 0))];
  if (!recipientIds.length) return;

  const eligible = await dbAll(
    `SELECT u.user_id FROM users u JOIN roles r ON r.role_id = u.role_id
     WHERE u.is_active = 1 AND r.code IN ('director', 'record_officer', 'data_analysis')
       AND u.user_id IN (${recipientIds.map(() => '?').join(',')})`,
    recipientIds
  );

  for (const recipient of eligible) {
    await dbRun(
      `INSERT INTO director_notifications
       (recipient_id, actor_id, event_type, entity_type, entity_id, message)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [recipient.user_id, actorId, eventType, entityType, recordId, message]
    );
  }
}

async function usersList() {
  return await dbAll(
    `SELECT u.user_id, u.full_name, u.username, u.gender,
            COALESCE((SELECT p.phone_number FROM tims_user_profiles p WHERE p.user_id = u.user_id LIMIT 1), '') AS phone_number,
            u.is_active, u.created_at,
            r.role_id, r.code AS role, r.name AS role_name,
            (SELECT COUNT(*) FROM login_log l WHERE l.user_id = u.user_id) AS logins,
            (SELECT COUNT(*) FROM login_log l WHERE l.user_id = u.user_id AND l.logged_in_at >= (NOW() - INTERVAL 30 DAY)) AS logins_30d,
            COALESCE((SELECT MAX(l.logged_in_at) FROM login_log l WHERE l.user_id = u.user_id), u.last_login_at) AS last_login,
            (SELECT COUNT(*) FROM audit_log a WHERE a.user_id = u.user_id) AS actions
     FROM users u
     JOIN roles r ON r.role_id = u.role_id
     ORDER BY u.user_id`
  );
}

async function pendingDeleted() {
  return parseInt(await dbVal("SELECT COUNT(*) FROM deleted_records WHERE decision = 'pending'") || 0, 10);
}

async function otherActiveAdminExists(exceptId) {
  const count = await dbVal(
    `SELECT COUNT(*) FROM users u JOIN roles r ON r.role_id = u.role_id
     WHERE r.code = 'system_admin' AND u.is_active = 1 AND u.user_id <> ?`,
    [exceptId]
  );
  return parseInt(count || 0, 10) > 0;
}

function makePassword(len = 10) {
  const abc = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789@#';
  let p = '';
  for (let i = 0; i < len; i++) {
    p += abc[crypto.randomInt(0, abc.length)];
  }
  return p + crypto.randomInt(10, 99);
}

async function restoreRecord(deleted) {
  const k = deleted.entity_type;
  if (!TABLES[k]) throw new Error('Unknown record type.');
  const [table, pk] = [TABLES[k][0], TABLES[k][1]];
  let row;
  try {
    row = JSON.parse(deleted.row_json);
  } catch (e) {
    throw new Error('No saved copy of this file exists, so it cannot be restored.');
  }
  if (!row || typeof row !== 'object') throw new Error('No saved copy of this file exists, so it cannot be restored.');

  const columnsData = await dbAll(
    `SELECT COLUMN_NAME AS c FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?
       AND EXTRA NOT LIKE '%STORED GENERATED%' AND EXTRA NOT LIKE '%VIRTUAL GENERATED%'`,
    [table]
  );
  const allowed = columnsData.map(col => col.c);

  const cols = [];
  const vals = [];
  for (const [c, v] of Object.entries(row)) {
    if (!allowed.includes(c)) continue;
    cols.push(`\`${c}\``);
    vals.push(typeof v === 'object' && v !== null ? null : v);
  }

  if (!cols.length) throw new Error('The saved copy is empty.');
  const exists = await dbVal(`SELECT 1 FROM \`${table}\` WHERE \`${pk}\` = ?`, [deleted.record_id]);
  if (exists) throw new Error('A record with this ID already exists in the database.');

  await dbRun(
    `INSERT INTO \`${table}\` (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`,
    vals
  );
}

function getProfilePhotoPath(userId) {
  for (const ext of ['jpg', 'png', 'webp']) {
    const photoPath = path.join(profilesDir, `${userId}.${ext}`);
    if (fs.existsSync(photoPath)) {
      const stat = fs.statSync(photoPath);
      return `image/profiles/${userId}.${ext}?v=${Math.floor(stat.mtimeMs)}`;
    }
  }
  return null;
}

// GET & POST /admin and /admin.php
router.all(['/admin', '/admin.php'], uploadProfilePhoto.single('photo'), async (req, res) => {
  ensureSessionCsrf(req);
  const user = req.user;
  const UID = user.user_id;

  // Logout
  if (req.query.logout !== undefined) {
    return req.session.destroy(() => res.redirect('/login'));
  }

  const isApi = req.query.api !== undefined;
  const profilePhoto = getProfilePhotoPath(UID);

  // Non-API view rendering
  if (!isApi && req.method === 'GET') {
    return res.render('admin', {
      roleName: user.role_name,
      userName: user.full_name,
      initials: user.full_name.slice(0, 2).toUpperCase(),
      profilePhone: user.phone_number || '',
      hasProfilePhoto: Boolean(profilePhoto),
      profilePhoto,
      U: user,
      CSRF: req.session.csrf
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
    'user_save', 'user_reset', 'user_toggle', 'user_delete', 'deleted_decide', 'password_change',
    'recovery_reset', 'recovery_settings_save', 'profile_save', 'profile_photo', 'profile_photo_remove',
    'activity_clear', 'director_message_send', 'director_message_reply', 'director_message_replies_read'
  ];
  if (writeActions.includes(action) && !isPost) {
    return res.status(405).json({ ok: false, error: 'Use POST for this action.' });
  }

  try {
    switch (action) {
      case 'director_messages': {
        const threads = await dbAll(
          `SELECT m.message_id, m.message, m.sent_at, r.recipient_id AS director_id,
                  u.full_name AS director_name, r.read_at
           FROM director_messages m
           JOIN director_message_recipients r ON r.message_id = m.message_id
           JOIN users u ON u.user_id = r.recipient_id
           WHERE m.sender_id = ?
           ORDER BY m.message_id DESC, r.recipient_id LIMIT 200`,
          [UID]
        );
        const messageIds = [...new Set(threads.map(t => t.message_id))];
        const repliesByThread = {};
        if (messageIds.length) {
          const replies = await dbAll(
            `SELECT x.message_id, x.director_id, x.reply_id, x.message, x.sent_at, x.sender_id, x.admin_read_at,
                    u.full_name AS sender_name
             FROM director_message_replies x
             LEFT JOIN users u ON u.user_id = x.sender_id
             WHERE x.message_id IN (${messageIds.map(() => '?').join(',')})
             ORDER BY x.message_id, x.director_id, x.reply_id`,
            messageIds
          );
          for (const rep of replies) {
            const key = `${rep.message_id}:${rep.director_id}`;
            if (!repliesByThread[key]) repliesByThread[key] = [];
            repliesByThread[key].push(rep);
          }
        }
        for (const thread of threads) {
          thread.replies = repliesByThread[`${thread.message_id}:${thread.director_id}`] || [];
        }
        return res.json({ ok: true, threads });
      }

      case 'director_reply_count': {
        const count = await dbVal(
          `SELECT COUNT(*) FROM director_message_replies x
           JOIN director_messages m ON m.message_id = x.message_id
           WHERE m.sender_id = ? AND x.sender_id <> ? AND x.admin_read_at IS NULL`,
          [UID, UID]
        );
        return res.json({ ok: true, count: parseInt(count || 0, 10) });
      }

      case 'director_message_reply': {
        const messageId = parseInt(body.message_id, 10);
        const directorId = parseInt(body.director_id, 10);
        const message = (body.message || '').trim();
        if (!messageId || !directorId || !(await dbVal(
          `SELECT 1 FROM director_messages m
           JOIN director_message_recipients r ON r.message_id = m.message_id
           WHERE m.message_id = ? AND m.sender_id = ? AND r.recipient_id = ?`,
          [messageId, UID, directorId]
        ))) {
          throw new Error('This Director message thread could not be found.');
        }
        if (!message || message.length > 2000) throw new Error('Enter a reply of 1 to 2000 characters.');

        await dbRun(
          'INSERT INTO director_message_replies (message_id, director_id, sender_id, message) VALUES (?, ?, ?, ?)',
          [messageId, directorId, UID, message]
        );
        await audit(UID, 'reply_director_message', 'users', null, `Replied to thread #${messageId} for director #${directorId}`);
        return res.json({ ok: true });
      }

      case 'director_message_replies_read': {
        let ids = body.ids || [];
        if (!Array.isArray(ids)) throw new Error('Invalid reply selection.');
        ids = [...new Set(ids.map(Number).filter(id => id > 0))].slice(0, 200);
        if (ids.length) {
          await dbRun(
            `UPDATE director_message_replies x
             JOIN director_messages m ON m.message_id = x.message_id
             SET x.admin_read_at = NOW()
             WHERE m.sender_id = ? AND x.sender_id <> ? AND x.admin_read_at IS NULL
               AND x.reply_id IN (${ids.map(() => '?').join(',')})`,
            [UID, UID, ...ids]
          );
        }
        return res.json({ ok: true });
      }

      case 'director_message_send': {
        const message = (body.message || '').trim();
        if (!message || message.length > 2000) throw new Error('Enter a message of 1 to 2000 characters.');
        const directors = await dbAll(
          "SELECT u.user_id FROM users u JOIN roles r ON r.role_id = u.role_id WHERE u.is_active = 1 AND r.code = 'director'"
        );
        if (!directors.length) throw new Error('No active Directors found to receive this message.');

        const conn = await getConnection();
        try {
          await conn.beginTransaction();
          const [insertRes] = await conn.query(
            'INSERT INTO director_messages (sender_id, message) VALUES (?, ?)',
            [UID, message]
          );
          const messageId = insertRes.insertId;
          for (const d of directors) {
            await conn.query(
              'INSERT INTO director_message_recipients (message_id, recipient_id) VALUES (?, ?)',
              [messageId, d.user_id]
            );
          }
          await conn.commit();
          await audit(UID, 'message_director', 'users', null, `Sent message #${messageId} to ${directors.length} directors`);
          return res.json({ ok: true, count: directors.length });
        } catch (err) {
          await conn.rollback();
          throw err;
        } finally {
          conn.release();
        }
      }

      case 'boot': {
        const ent = {};
        for (const [k, t] of Object.entries(TABLES)) {
          ent[k] = [t[2], t[3]];
        }
        ent.prices = ['Fuel prices and costs', 'price'];
        ent.users = ['User accounts', 'user account'];

        const roles = await dbAll(
          `SELECT role_id, code, name FROM roles
           WHERE code IN ('system_admin', 'director', 'record_officer', 'data_analysis', 'team_leader')
           ORDER BY FIELD(code, 'system_admin', 'director', 'record_officer', 'data_analysis', 'team_leader')`
        );

        const pending = await pendingDeleted();
        const recoveryCount = parseInt(await dbVal("SELECT COUNT(*) FROM password_recovery_requests WHERE status = 'pending'") || 0, 10);

        return res.json({
          ok: true,
          ent,
          roles,
          user: {
            id: UID,
            name: user.full_name,
            username: user.username,
            gender: user.gender,
            phone: user.phone_number || '',
            role: user.role_name
          },
          admin: user.full_name,
          pending_deleted: pending,
          deleted: pending,
          recovery: recoveryCount,
          today: new Date().toISOString().slice(0, 10)
        });
      }

      case 'deleted_count': {
        const pending = await pendingDeleted();
        return res.json({ ok: true, n: pending, count: pending });
      }

      case 'recovery_count': {
        const count = parseInt(await dbVal("SELECT COUNT(*) FROM password_recovery_requests WHERE status = 'pending'") || 0, 10);
        return res.json({ ok: true, n: count, count });
      }

      case 'recovery_requests': {
        const requests = await dbAll(
          `SELECT r.request_id, r.full_name, r.phone_number, r.requested_at
           FROM password_recovery_requests r
           WHERE r.status = 'pending'
           ORDER BY r.requested_at ASC`
        );
        return res.json({ ok: true, rows: requests, count: requests.length });
      }

      case 'recovery_settings': {
        const resetUsername = await dbVal('SELECT reset_username FROM tims_password_recovery_settings WHERE setting_id = 1');
        return res.json({ ok: true, reset_username: resetUsername || 'user' });
      }

      case 'recovery_settings_save': {
        const resetUsername = (body.reset_username || '').trim();
        if (!/^[A-Za-z0-9._-]{3,80}$/.test(resetUsername)) {
          throw new Error('Reset username must be 3 to 80 characters: letters, digits, dot, dash or underscore.');
        }
        await dbRun(
          'INSERT INTO tims_password_recovery_settings (setting_id, reset_username) VALUES (1, ?) ON DUPLICATE KEY UPDATE reset_username = VALUES(reset_username)',
          [resetUsername]
        );
        return res.json({ ok: true, reset_username: resetUsername });
      }

      case 'recovery_reset': {
        const requestId = parseInt(body.request_id, 10);
        const targetId = parseInt(body.user_id, 10);
        if (!requestId || requestId < 1) throw new Error('Select a valid recovery request.');

        const reqRow = await dbOne('SELECT * FROM password_recovery_requests WHERE request_id = ? AND status = \'pending\'', [requestId]);
        if (!reqRow) throw new Error('This recovery request is no longer pending or already handled.');

        let targetUser = null;
        if (targetId && targetId > 0) {
          targetUser = await dbOne('SELECT user_id, full_name, username FROM users WHERE user_id = ?', [targetId]);
        }
        if (!targetUser) {
          const normalizedPhone = reqRow.phone_number.replace(/\D/g, '');
          targetUser = await dbOne(
            `SELECT u.user_id, u.full_name, u.username FROM users u
             LEFT JOIN tims_user_profiles p ON p.user_id = u.user_id
             WHERE u.full_name = ? OR (? <> '' AND p.phone_number = ?)
             LIMIT 1`,
            [reqRow.full_name, normalizedPhone, normalizedPhone]
          );
        }
        if (!targetUser) throw new Error('Selected or matching user account could not be found.');

        const resetSetting = (await dbVal('SELECT reset_username FROM tims_password_recovery_settings WHERE setting_id = 1')) || 'user';
        const inUse = await dbVal('SELECT 1 FROM users WHERE username = ? AND user_id <> ?', [resetSetting, targetUser.user_id]);
        const usernameToSet = inUse ? targetUser.username : resetSetting;

        const temporaryPassword = String(crypto.randomInt(1000, 9999));
        const conn = await getConnection();
        try {
          await conn.beginTransaction();
          await conn.query(
            'UPDATE users SET username = ?, password_hash = ? WHERE user_id = ?',
            [usernameToSet, hashPassword(temporaryPassword), targetUser.user_id]
          );
          await conn.query(
            "UPDATE password_recovery_requests SET status = 'reset', reset_user_id = ?, resolved_by = ?, resolved_at = NOW() WHERE request_id = ?",
            [targetUser.user_id, UID, requestId]
          );
          await conn.commit();
          await audit(UID, 'reset_password', 'users', targetUser.user_id, `Recovery request #${requestId}; username: ${usernameToSet}`);
          return res.json({
            ok: true,
            username: usernameToSet,
            name: targetUser.full_name,
            password: temporaryPassword,
            phone_number: reqRow.phone_number
          });
        } catch (err) {
          await conn.rollback();
          throw err;
        } finally {
          conn.release();
        }
      }

      case 'dashboard': {
        const today = new Date().toISOString().slice(0, 10);
        const monthStart = today.slice(0, 7) + '-01';

        const userStats = (await dbOne(
          'SELECT COUNT(*) AS total, COALESCE(SUM(is_active = 1), 0) AS active FROM users'
        )) || { total: 0, active: 0 };

        const counts = {
          users: parseInt(userStats.total || 0, 10),
          active_users: parseInt(userStats.active || 0, 10),
          logins_today: parseInt(await dbVal(
            'SELECT COUNT(*) FROM login_log WHERE DATE(logged_in_at) = CURDATE()'
          ) || 0, 10),
          logins_month: parseInt(await dbVal(
            "SELECT COUNT(*) FROM login_log WHERE logged_in_at >= DATE_FORMAT(CURDATE(), '%Y-%m-01')"
          ) || 0, 10),
          actions_today: parseInt(await dbVal(
            `SELECT COUNT(*) FROM audit_log a
             WHERE DATE(a.created_at) = CURDATE()
               AND ${auditRealActionCondition('a')}`
          ) || 0, 10),
          actions_all: parseInt(await dbVal(
            `SELECT COUNT(*) FROM audit_log a WHERE ${auditRealActionCondition('a')}`
          ) || 0, 10),
          deleted_pending: await pendingDeleted(),
          trucks: parseInt(await dbVal("SELECT COUNT(*) FROM trucks WHERE approval_status = 'approved'") || 0, 10),
          drivers: parseInt(await dbVal("SELECT COUNT(*) FROM drivers WHERE approval_status = 'approved'") || 0, 10),
          operations: parseInt(await dbVal("SELECT COUNT(*) FROM operations WHERE approval_status = 'approved'") || 0, 10),
          customers: parseInt(await dbVal("SELECT COUNT(*) FROM customers WHERE approval_status = 'approved'") || 0, 10),
          waiting: 0,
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
           FROM ${V_ERTE_PERFORMANCE} AS v
           WHERE approval_status = 'approved' AND dispatch_date >= ?`,
          [monthStart]
        )) || { trips: 0, ton_km: 0, revenue: 0, expense: 0, profit: 0 };

        const osm = (await dbOne(
          `SELECT COALESCE(SUM(ton_km), 0) AS ton_km,
                  COALESCE(SUM(revenue), 0) AS revenue
           FROM ${V_OUTSOURCE_PERFORMANCE} AS v
           WHERE approval_status = 'approved' AND dispatch_date >= ?`,
          [monthStart]
        )) || { ton_km: 0, revenue: 0 };

        const recent = await dbAll(
          `SELECT a.created_at, a.action, a.entity_type, a.entity_id, u.full_name, r.name AS role_name
           FROM audit_log a
           LEFT JOIN users u ON u.user_id = a.user_id
           LEFT JOIN roles r ON r.role_id = u.role_id
           WHERE ${auditRealActionCondition('a')}
           ORDER BY a.audit_id DESC LIMIT 10`
        );

        const users = await usersList();

        const monthName = new Date().toLocaleString('en-US', { month: 'long', year: 'numeric' });
        return res.json({
          ok: true,
          counts,
          month,
          os: osm,
          recent,
          users,
          month_label: monthName,
          today
        });
      }

      case 'dashboard_detail': {
        const type = req.query.type;
        let title = '';
        let rows = [];

        switch (type) {
          case 'users':
            title = 'User accounts';
            rows = await dbAll(
              `SELECT u.user_id, u.full_name, u.username, r.name AS role, u.is_active, u.last_login_at
               FROM users u JOIN roles r ON r.role_id = u.role_id ORDER BY u.full_name`
            );
            break;
          case 'logins_today':
            title = "Today's logins";
            rows = await dbAll(
              `SELECT l.user_id, u.full_name, l.logged_in_at, l.ip_address
               FROM login_log l LEFT JOIN users u ON u.user_id = l.user_id
               WHERE l.logged_in_at >= CURDATE() AND l.logged_in_at < CURDATE() + INTERVAL 1 DAY
               ORDER BY l.logged_in_at DESC`
            );
            break;
          case 'actions_today':
            title = "Today's recorded activity";
            rows = await dbAll(
              `SELECT a.user_id, u.full_name, a.action, a.entity_type, a.entity_id, a.details, a.created_at
               FROM audit_log a LEFT JOIN users u ON u.user_id = a.user_id
               WHERE a.created_at >= CURDATE() AND a.created_at < CURDATE() + INTERVAL 1 DAY
                 AND ${auditRealActionCondition('a')}
               ORDER BY a.created_at DESC LIMIT 300`
            );
            break;
          case 'deleted_pending':
            title = 'Deleted files awaiting decision';
            rows = await dbAll(
              `SELECT entity_type, record_id, deleted_at, deleted_by FROM deleted_records
               WHERE decision = 'pending' ORDER BY deleted_at DESC LIMIT 200`
            );
            break;
          case 'trucks':
            title = 'Trucks';
            rows = await dbAll(
              `SELECT t.plate_number, m.name AS model, t.service_start_date
               FROM trucks t LEFT JOIN truck_models m ON m.model_id = t.model_id
               WHERE t.approval_status = 'approved' ORDER BY t.plate_number`
            );
            break;
          case 'drivers':
            title = 'Drivers';
            rows = await dbAll(
              `SELECT full_name, mobile_number, hired_date FROM drivers
               WHERE approval_status = 'approved' ORDER BY full_name`
            );
            break;
          case 'operations':
            title = 'Operations';
            rows = await dbAll(
              `SELECT operation_code, customer_name, starting_date, cargo_volume_tons
               FROM ${V_OPERATION_PROGRESS} AS v WHERE approval_status = 'approved'
               ORDER BY starting_date DESC LIMIT 300`
            );
            break;
          case 'customers':
            title = 'Customers';
            rows = await dbAll(
              `SELECT name AS customer_name, address, mobile_number FROM customers
               WHERE approval_status = 'approved' ORDER BY name`
            );
            break;
          case 'trips':
          case 'ton_km':
          case 'revenue':
          case 'profit': {
            const titles = {
              trips: "This month's ERTE trips",
              ton_km: "This month's ERTE ton-KM",
              revenue: "This month's ERTE revenue",
              profit: "This month's operating profit"
            };
            title = titles[type];
            const ms = new Date().toISOString().slice(0, 7) + '-01';
            rows = await dbAll(
              `SELECT fo_number, plate_number, driver_name, operation_code, dispatch_date,
                      trip_count, ton_km, revenue, operating_profit
               FROM ${V_ERTE_PERFORMANCE} AS v
               WHERE approval_status = 'approved' AND dispatch_date >= ?
               ORDER BY dispatch_date DESC LIMIT 500`,
              [ms]
            );
            break;
          }
          default:
            throw new Error('Unknown dashboard detail.');
        }

        return res.json({ ok: true, title, rows });
      }

      case 'profile_save': {
        const name = (body.full_name || '').trim();
        const username = (body.username || '').trim();
        const gender = body.gender || '';
        const phone = (body.phone_number || '').trim();

        if (name.length < 2 || name.length > 150) throw new Error('Full name must be 2 to 150 characters.');
        if (!validPersonName(name)) throw new Error('Full name can contain letters, spaces, apostrophes, or hyphens only.');
        if (!/^[A-Za-z0-9._-]{3,80}$/.test(username)) throw new Error('Username must be 3 to 80 characters: letters, digits, dot, dash or underscore.');
        if (!['', 'Male', 'Female'].includes(gender)) throw new Error('Select a valid gender.');
        if (phone && !validMobileNumber(phone)) throw new Error('Phone number must be 10 digits and start with 09.');

        const exists = await dbVal('SELECT 1 FROM users WHERE username = ? AND user_id <> ?', [username, UID]);
        if (exists) throw new Error('This username already exists.');

        const genderValue = gender === '' ? null : gender;
        const profileChanges = [];
        if (user.full_name !== name) profileChanges.push('full_name');
        if (user.username !== username) profileChanges.push('username');
        if ((user.gender || null) !== genderValue) profileChanges.push('gender');
        if ((user.phone_number || '') !== phone) profileChanges.push('phone_number');

        if (profileChanges.length) {
          await dbRun('UPDATE users SET full_name = ?, username = ?, gender = ? WHERE user_id = ?', [name, username, genderValue, UID]);
          await dbRun(
            'INSERT INTO tims_user_profiles (user_id, phone_number) VALUES (?, ?) ON DUPLICATE KEY UPDATE phone_number = VALUES(phone_number)',
            [UID, phone]
          );
          await audit(UID, 'profile_update', 'users', UID, 'Fields: ' .concat(profileChanges.join(', ')));
        }

        return res.json({ ok: true, name, username, gender: genderValue, phone });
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
        return res.json({ ok: true, photo: `image/profiles/${UID}.${ext}?v=${Date.now()}` });
      }

      case 'profile_photo_remove': {
        for (const ext of ['jpg', 'png', 'webp']) {
          const old = path.join(profilesDir, `${UID}.${ext}`);
          if (fs.existsSync(old)) fs.unlinkSync(old);
        }
        return res.json({ ok: true });
      }

      case 'users': {
        return res.json({ ok: true, rows: await usersList() });
      }

      case 'user_save': {
        const id = body.id ? parseInt(body.id, 10) : null;
        const name = (body.full_name || '').trim();
        const uname = (body.username || '').trim();
        const gender = body.gender || '';
        const rid = parseInt(body.role_id, 10);

        if (!name || name.length < 2 || name.length > 150) throw new Error('Enter the full name (2 to 150 characters).');
        if (!validPersonName(name)) throw new Error('Full name can contain letters, spaces, apostrophes, or hyphens only.');
        if (!/^[A-Za-z0-9._-]{3,80}$/.test(uname)) throw new Error('Username must be 3 to 80 characters: letters, digits, dot, dash or underscore.');
        if (!['Male', 'Female'].includes(gender)) throw new Error('Select the gender.');

        const newCode = await dbVal('SELECT code FROM roles WHERE role_id = ?', [rid]);
        if (!['system_admin', 'director', 'record_officer', 'data_analysis', 'team_leader'].includes(newCode)) throw new Error('Select a valid role.');

        const exists = await dbVal('SELECT 1 FROM users WHERE username = ? AND user_id <> ?', [uname, id || 0]);
        if (exists) throw new Error('This username already exists.');

        if (id) {
          const old = await dbOne(
            'SELECT u.user_id, u.full_name, u.username, u.gender, u.role_id, r.code FROM users u JOIN roles r ON r.role_id = u.role_id WHERE u.user_id = ?',
            [id]
          );
          if (!old) throw new Error('User not found.');
          if (old.code === 'system_admin' && newCode !== 'system_admin') {
            throw new Error('System Admin accounts cannot be changed to another role here.');
          }
          if (old.code !== 'system_admin' && !['director', 'record_officer', 'data_analysis', 'team_leader'].includes(newCode)) {
            throw new Error('Only Directors, Record Officers, Data analysis, and Team leaders can be assigned to existing non-admin accounts.');
          }

          const userChanges = [];
          if (old.full_name !== name) userChanges.push('full_name');
          if (old.username !== uname) userChanges.push('username');
          if (old.gender !== gender) userChanges.push('gender');
          if (old.role_id !== rid) userChanges.push('role_id');

          if (userChanges.length) {
            await dbRun('UPDATE users SET full_name = ?, username = ?, gender = ?, role_id = ? WHERE user_id = ?', [name, uname, gender, rid, id]);
            await audit(UID, 'update_user', 'users', id, 'Fields: ' + userChanges.join(', '));
          }
          return res.json({ ok: true, id });
        }

        // New user
        if (!['director', 'record_officer', 'data_analysis', 'team_leader'].includes(newCode)) {
          throw new Error('You can create only Director, Record Officer, Data analysis, or Team leader accounts.');
        }

        let pw = String(body.password || '');
        let generated = false;
        if (!pw) {
          pw = makePassword();
          generated = true;
        } else if (pw.length < 8 || pw.length > 72) {
          throw new Error('Password must be between 8 and 72 characters.');
        }

        const insertRes = await dbRun(
          'INSERT INTO users (full_name, username, gender, password_hash, role_id, is_active) VALUES (?, ?, ?, ?, ?, 1)',
          [name, uname, gender, hashPassword(pw), rid]
        );
        const newId = insertRes.insertId;
        await audit(UID, 'create_user', 'users', newId, `${uname} (${newCode})`);
        return res.json({ ok: true, id: newId, username: uname, password: pw, generated });
      }

      case 'user_reset': {
        const id = parseInt(body.id, 10);
        if (!id || id < 1) throw new Error('Select a valid user.');
        const row = await dbOne('SELECT user_id, full_name, username FROM users WHERE user_id = ?', [id]);
        if (!row) throw new Error('User not found.');

        const resetSetting = (await dbVal('SELECT reset_username FROM tims_password_recovery_settings WHERE setting_id = 1')) || 'user';
        const inUse = await dbVal('SELECT 1 FROM users WHERE username = ? AND user_id <> ?', [resetSetting, id]);
        // If the configured reset_username is free or belongs to this user, use it.
        // If it is already in use by another user account, retain the user's current username.
        const usernameToSet = inUse ? row.username : resetSetting;

        const temporaryPassword = String(crypto.randomInt(1000, 9999));
        await dbRun('UPDATE users SET username = ?, password_hash = ? WHERE user_id = ?', [usernameToSet, hashPassword(temporaryPassword), id]);
        await audit(UID, 'reset_password', 'users', id, `Temporary recovery code issued (username: ${usernameToSet})`);
        return res.json({ ok: true, username: usernameToSet, name: row.full_name, password: temporaryPassword });
      }

      case 'user_toggle': {
        const id = parseInt(body.id, 10);
        const active = body.active ? 1 : 0;
        const row = await dbOne('SELECT u.user_id, u.is_active, r.code FROM users u JOIN roles r ON r.role_id = u.role_id WHERE u.user_id = ?', [id]);
        if (!row) throw new Error('User not found.');
        if (id === UID) throw new Error('You cannot deactivate your own account.');
        if (!active && row.code === 'system_admin' && !(await otherActiveAdminExists(id))) {
          throw new Error('There must be at least one active System Admin.');
        }

        if (row.is_active !== active) {
          await dbRun('UPDATE users SET is_active = ? WHERE user_id = ?', [active, id]);
          await audit(UID, 'user_active', 'users', id, active ? 'activated' : 'deactivated');
        }
        return res.json({ ok: true });
      }

      case 'user_delete': {
        const id = parseInt(body.id, 10);
        if (!id || id < 1) throw new Error('Select a valid user.');
        if (id === UID) throw new Error('You cannot delete your own account.');

        const target = await dbOne('SELECT u.user_id, u.username, r.code AS role FROM users u JOIN roles r ON r.role_id = u.role_id WHERE u.user_id = ?', [id]);
        if (!target) throw new Error('User not found.');
        if (target.role === 'system_admin' && !(await otherActiveAdminExists(id))) {
          throw new Error('You cannot delete the last active System Admin.');
        }

        await audit(UID, 'user_delete', 'users', id, target.username);
        await dbRun('UPDATE tims_documents SET entered_by = ? WHERE entered_by = ?', [UID, id]);
        await dbRun('DELETE FROM tims_user_profiles WHERE user_id = ?', [id]);
        await dbRun('DELETE FROM login_log WHERE user_id = ?', [id]);
        await dbRun('DELETE FROM users WHERE user_id = ?', [id]);

        for (const ext of ['jpg', 'png', 'webp']) {
          const photoPath = path.join(profilesDir, `${id}.${ext}`);
          if (fs.existsSync(photoPath)) fs.unlinkSync(photoPath);
        }
        return res.json({ ok: true });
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

        await dbRun('UPDATE users SET password_hash = ? WHERE user_id = ?', [hashPassword(newPw), UID]);
        await audit(UID, 'password_change', 'users', UID);
        return res.json({ ok: true });
      }

      case 'activity': {
        const uid = parseInt(req.query.user, 10);
        if (!uid || uid < 1) throw new Error('Select a user before viewing activity.');
        if (!(await dbVal('SELECT 1 FROM users WHERE user_id = ?', [uid]))) throw new Error('Selected user was not found.');

        const fromValue = req.query.from || '';
        const toValue = req.query.to || '';
        const from = fromValue ? validDatetime(fromValue) : null;
        const to = toValue ? validDatetime(toValue) : null;
        if (fromValue && !from) throw new Error('Select a valid start date and time.');
        if (toValue && !to) throw new Error('Select a valid end date and time.');
        if (from && to && from > to) throw new Error('Start date and time must be before the end.');

        let w = 'a.user_id = ?';
        const p = [uid];
        if (from) { w += ' AND a.created_at >= ?'; p.push(from); }
        if (to)   { w += ' AND a.created_at <= ?'; p.push(to); }

        const base = `FROM audit_log a LEFT JOIN users u ON u.user_id = a.user_id LEFT JOIN roles r ON r.role_id = u.role_id WHERE ${w}`;

        const summary = await dbAll(
          `SELECT u.full_name, r.name AS role_name, a.entity_type, a.action, COUNT(*) AS c, MAX(a.created_at) AS last_at,
                  GROUP_CONCAT(DISTINCT CASE
                    WHEN a.action = 'update' AND a.details LIKE 'Fields: %'
                    THEN SUBSTRING(a.details, 9)
                  END SEPARATOR ', ') AS fields_changed
           ${base} GROUP BY a.user_id, u.full_name, r.name, a.entity_type, a.action ORDER BY u.full_name, c DESC`,
          p
        );

        const log = await dbAll(
          `SELECT a.audit_id, a.created_at, a.action, a.entity_type, a.entity_id, a.details, u.full_name, r.name AS role_name
           ${base} ORDER BY a.audit_id DESC LIMIT 500`,
          p
        );

        let historyWhere = 'edited_by = ?';
        const historyParams = [uid];
        if (from) { historyWhere += ' AND edited_at >= DATE_SUB(?, INTERVAL 5 SECOND)'; historyParams.push(from); }
        if (to)   { historyWhere += ' AND edited_at <= DATE_ADD(?, INTERVAL 5 SECOND)'; historyParams.push(to); }

        const historyRows = await dbAll(
          `SELECT history_id, entity_type, entity_id, changes_json, edited_at
           FROM record_edit_history WHERE ${historyWhere} ORDER BY edited_at, history_id`,
          historyParams
        );

        const historyByRecord = {};
        for (const h of historyRows) {
          const key = `${h.entity_type}:${h.entity_id}`;
          if (!historyByRecord[key]) historyByRecord[key] = [];
          historyByRecord[key].push({
            at: Math.floor(new Date(h.edited_at).getTime() / 1000),
            changes: JSON.parse(h.changes_json),
            used: false
          });
        }

        const recordIds = {};
        for (const entry of log) {
          if (entry.entity_id && TABLES[entry.entity_type]) {
            if (!recordIds[entry.entity_type]) recordIds[entry.entity_type] = [];
            recordIds[entry.entity_type].push(entry.entity_id);
          }
        }

        const recordLabels = {};
        for (const [entity, ids] of Object.entries(recordIds)) {
          const uniqueIds = [...new Set(ids)];
          const [table, pk] = TABLES[entity];
          const rows = await dbAll(
            `SELECT * FROM \`${table}\` WHERE \`${pk}\` IN (${uniqueIds.map(() => '?').join(',')})`,
            uniqueIds
          );
          if (!recordLabels[entity]) recordLabels[entity] = {};
          for (const rec of rows) {
            const recId = rec[pk];
            recordLabels[entity][recId] = await recordLabel(entity, rec, recId);
          }
        }

        for (const entry of log) {
          const entity = entry.entity_type;
          const recId = entry.entity_id;
          entry.record_label = recordLabels[entity]?.[recId] || null;
          entry.change_summary = null;

          if (entry.action === 'update') {
            const key = `${entity}:${recId}`;
            let best = null;
            let bestDistance = 6;
            const candidates = historyByRecord[key] || [];
            const entryTime = Math.floor(new Date(entry.created_at).getTime() / 1000);

            for (let i = 0; i < candidates.length; i++) {
              if (candidates[i].used) continue;
              const dist = Math.abs(candidates[i].at - entryTime);
              if (dist < bestDistance) {
                best = i;
                bestDistance = dist;
              }
            }

            if (best !== null) {
              candidates[best].used = true;
              entry.change_summary = candidates[best].changes.map(ch =>
                `${ch.field || 'Field'}: ${ch.old === null || ch.old === '' ? 'Not set' : ch.old} → ${ch.new === null || ch.new === '' ? 'Not set' : ch.new}`
              ).join('; ');
            } else if (String(entry.details || '').startsWith('Fields: ')) {
              entry.change_summary = 'Changed fields: ' + entry.details.slice(8);
            } else if (entry.details === 'No field values changed') {
              entry.change_summary = entry.details;
            }
          }
        }

        const allUsers = await usersList();
        const selectedUser = allUsers.find(u => u.user_id === uid) || null;

        let loginWhere = 'user_id = ?';
        const loginParams = [uid];
        if (from) { loginWhere += ' AND logged_in_at >= ?'; loginParams.push(from); }
        if (to)   { loginWhere += ' AND logged_in_at <= ?'; loginParams.push(to); }
        const logins = await dbAll(
          `SELECT logged_in_at, ip_address FROM login_log WHERE ${loginWhere} ORDER BY login_id DESC LIMIT 500`,
          loginParams
        );

        return res.json({ ok: true, summary, log, user: selectedUser, logins });
      }

      case 'activity_clear': {
        const uid = parseInt(body.user, 10);
        if (!uid || uid < 1) throw new Error('Select a user before clearing activity.');
        if (!(await dbVal('SELECT 1 FROM users WHERE user_id = ?', [uid]))) throw new Error('Selected user was not found.');

        const fromValue = body.from || '';
        const toValue = body.to || '';
        const from = fromValue ? validDatetime(fromValue) : null;
        const to = toValue ? validDatetime(toValue) : null;
        if (fromValue && !from) throw new Error('Select a valid start date and time.');
        if (toValue && !to) throw new Error('Select a valid end date and time.');
        if (from && to && from > to) throw new Error('Start date and time must be before the end.');

        let auditWhere = 'user_id = ?';
        let loginWhere = 'user_id = ?';
        const params = [uid];
        if (from) {
          auditWhere += ' AND created_at >= ?';
          loginWhere += ' AND logged_in_at >= ?';
          params.push(from);
        }
        if (to) {
          auditWhere += ' AND created_at <= ?';
          loginWhere += ' AND logged_in_at <= ?';
          params.push(to);
        }

        const conn = await getConnection();
        let actionsRemoved = 0;
        let loginsRemoved = 0;
        try {
          await conn.beginTransaction();
          const [res1] = await conn.query(`DELETE FROM audit_log WHERE ${auditWhere}`, params);
          const [res2] = await conn.query(`DELETE FROM login_log WHERE ${loginWhere}`, params);
          actionsRemoved = res1.affectedRows;
          loginsRemoved = res2.affectedRows;
          await conn.commit();
        } catch (err) {
          await conn.rollback();
          throw err;
        } finally {
          conn.release();
        }

        if (actionsRemoved > 0 || loginsRemoved > 0) {
          await audit(UID, 'activity_clear', 'users', uid, `${actionsRemoved} actions and ${loginsRemoved} logins cleared`);
        }
        return res.json({ ok: true, actions: actionsRemoved, logins: loginsRemoved });
      }

      case 'deleted_list': {
        const f = req.query.f || 'pending';
        let w = '1=1';
        const p = [];
        if (['pending', 'restored', 'purged'].includes(f)) {
          w = 'd.decision = ?';
          p.push(f);
        }

        const rows = await dbAll(
          `SELECT d.deleted_id, d.entity_type, d.record_id, d.row_json, d.deleted_at, d.decision, d.decided_at,
                  u.full_name AS del_name, u.gender AS del_gender, r.name AS del_role, du.full_name AS decided_name
           FROM deleted_records d
           LEFT JOIN users u ON u.user_id = d.deleted_by
           LEFT JOIN roles r ON r.role_id = u.role_id
           LEFT JOIN users du ON du.user_id = d.decided_by
           WHERE ${w} ORDER BY d.deleted_id DESC LIMIT 200`,
          p
        );

        for (const item of rows) {
          let rowData = {};
          try {
            rowData = JSON.parse(item.row_json || '{}');
          } catch (e) {}

          const k = item.entity_type;
          item.module = TABLES[k]?.[2] || k;
          item.label = (item.decision === 'pending' || Object.keys(rowData).length)
            ? await recordLabel(k, rowData, item.record_id)
            : `ID ${item.record_id}`;

          item.fields = item.decision === 'pending'
            ? Object.fromEntries(Object.entries(rowData).filter(([_, v]) => v !== null && v !== ''))
            : {};
          delete item.row_json;
        }

        return res.json({ ok: true, rows, admin: user.full_name, pending: await pendingDeleted() });
      }

      case 'deleted_decide': {
        const id = parseInt(body.id, 10);
        const dec = body.decision;
        const d = await dbOne('SELECT * FROM deleted_records WHERE deleted_id = ?', [id]);
        if (!d) throw new Error('Record not found.');
        if (d.decision !== 'pending') throw new Error('A decision was already made for this file.');

        if (dec === 'restore') {
          const conn = await getConnection();
          try {
            await conn.beginTransaction();
            await restoreRecord(d);
            await conn.query(
              "UPDATE deleted_records SET decision = 'restored', decided_by = ?, decided_at = NOW(), row_json = NULL WHERE deleted_id = ?",
              [UID, id]
            );
            await notifyDeletedDecision(d, 'restore', UID);
            await conn.commit();
            await audit(UID, 'restore', d.entity_type, d.record_id, 'deleted file restored by admin');
          } catch (err) {
            await conn.rollback();
            throw err;
          } finally {
            conn.release();
          }
        } else if (dec === 'purge') {
          await dbRun(
            "UPDATE deleted_records SET decision = 'purged', decided_by = ?, decided_at = NOW(), row_json = NULL WHERE deleted_id = ?",
            [UID, id]
          );
          await notifyDeletedDecision(d, 'purge', UID);
          await audit(UID, 'purge', d.entity_type, d.record_id, 'deleted file permanently deleted by admin');
        } else {
          throw new Error('Unknown decision.');
        }

        return res.json({ ok: true, pending: await pendingDeleted() });
      }

      default:
        throw new Error('Unknown action.');
    }
  } catch (err) {
    console.error('Admin API error:', err);
    return res.status(400).json({ ok: false, error: friendlyDb(err) || err.message });
  }
});

module.exports = router;
