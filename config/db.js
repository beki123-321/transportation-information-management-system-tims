const mysql = require('mysql2/promise');
const dotenv = require('dotenv');

dotenv.config();

const pool = mysql.createPool({
  host: process.env.DB_HOST || '127.0.0.1',
  port: parseInt(process.env.DB_PORT || '3306', 10),
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD !== undefined ? process.env.DB_PASSWORD : '',
  database: process.env.DB_NAME || 'tims',
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0,
  charset: 'utf8mb4'
});

async function dbAll(sql, params = []) {
  const [rows] = await pool.query(sql, params);
  return rows;
}

async function dbOne(sql, params = []) {
  const rows = await dbAll(sql, params);
  return rows[0] || null;
}

async function dbVal(sql, params = []) {
  const row = await dbOne(sql, params);
  if (!row) return null;
  const values = Object.values(row);
  return values[0] !== undefined ? values[0] : null;
}

async function dbRun(sql, params = []) {
  const [result] = await pool.query(sql, params);
  return result;
}

async function getConnection() {
  return await pool.getConnection();
}

async function migrateLegacyTransportManagerRole() {
  try {
    const roles = await dbAll("SELECT role_id, code FROM roles WHERE code IN ('director', 'transport_manager')");
    const roleIds = {};
    for (const r of roles) {
      roleIds[r.code] = r.role_id;
    }
    if (!roleIds.transport_manager) return;
    if (!roleIds.director) {
      console.warn('Cannot migrate Transport Manager accounts because Director role is missing.');
      return;
    }
    await dbRun('UPDATE users SET role_id = ? WHERE role_id = ?', [roleIds.director, roleIds.transport_manager]);
  } catch (err) {
    console.error('Error during role migration:', err.message);
  }
}

async function migrateStatusGroups() {
  const hasSubGroup = await dbVal(`SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'status_groups' AND COLUMN_NAME = 'sub_group'`);

  if (!hasSubGroup) {
    await dbRun(`ALTER TABLE status_groups
      ADD COLUMN sub_group VARCHAR(40) DEFAULT NULL AFTER group_type,
      ADD COLUMN sort_order INT NOT NULL DEFAULT 100 AFTER sub_group`);

    const renameMap = [
      [1,  'On road',               'Operational', null,     1],
      [3,  'Off load',              'Operational', null,     3],
      [2,  'Queue',                 'Operational', null,     4],
      [4,  'On load shortage',      'Operational', 'Others', 5],
      [6,  'Waiting driver',        'Operational', 'Others', 7],
      [5,  'Waiting fuel',          'Operational', 'Others', 8],
      [7,  'Waiting work on going', 'Operational', 'Others', 9],
      [8,  'Garage on A.A',         'Garage',      null,     11],
      [9,  'Garage on Adama',       'Garage',      null,     12],
      [11, 'Road Call',             'Garage',      null,     14],
      [10, 'On Insurance',          'Garage',      null,     15],
      [12, 'On Accident',           'Garage',      null,     16]
    ];
    for (const [id, name, groupType, subGroup, sortOrder] of renameMap) {
      const existingByName = await dbOne('SELECT status_group_id FROM status_groups WHERE name = ?', [name]);
      if (existingByName) {
        await dbRun(
          'UPDATE status_groups SET name = ?, group_type = ?, sub_group = ?, sort_order = ? WHERE status_group_id = ?',
          [name, groupType, subGroup, sortOrder, existingByName.status_group_id]
        );
      } else {
        const res = await dbRun(
          'UPDATE status_groups SET name = ?, group_type = ?, sub_group = ?, sort_order = ? WHERE status_group_id = ?',
          [name, groupType, subGroup, sortOrder, id]
        );
        if (!res.affectedRows) {
          await dbRun(
            "INSERT INTO status_groups (name, group_type, sub_group, sort_order, approval_status) VALUES (?, ?, ?, ?, 'approved')",
            [name, groupType, subGroup, sortOrder]
          );
        }
      }
    }

    const additions = [
      ['On load',                'Operational', null,     2],
      ['Waiting dispatcher',     'Operational', 'Others', 6],
      ['Waiting security force', 'Operational', 'Others', 10],
      ['Garage on Kombolcha',    'Garage',      null,     13]
    ];
    for (const [name, groupType, subGroup, sortOrder] of additions) {
      await dbRun(
        `INSERT INTO status_groups (name, group_type, sub_group, sort_order, approval_status)
         VALUES (?, ?, ?, ?, 'approved')
         ON DUPLICATE KEY UPDATE group_type = VALUES(group_type), sub_group = VALUES(sub_group), sort_order = VALUES(sort_order)`,
        [name, groupType, subGroup, sortOrder]
      );
    }
  }

  const hasUtility = await dbVal("SELECT COUNT(*) FROM status_groups WHERE LOWER(name) = 'utility'");
  if (!Number(hasUtility)) {
    await dbRun('UPDATE status_groups SET sort_order = sort_order + 1 WHERE sort_order >= 11');
    await dbRun(
      "INSERT INTO status_groups (name, group_type, sub_group, sort_order, approval_status) VALUES ('Utility', 'Operational', 'Others', 11, 'approved')"
    );
  }
}

async function migrateTruckModels() {
  const totalModels = Number(await dbVal('SELECT COUNT(*) FROM truck_models')) || 0;
  const hasLegacy = await dbVal(
    `SELECT COUNT(*) FROM truck_models
     WHERE LOWER(name) IN ('track', 'sinotrack', 'iveco', 'renoult')
        OR (LOWER(name) = 'trucker' AND BINARY COALESCE(company, '') <> 'trucker company')
        OR (LOWER(name) = 'sinotruck' AND BINARY COALESCE(company, '') <> 'sinotruck company')
        OR (LOWER(name) = 'renault' AND BINARY COALESCE(company, '') <> 'Renault company')`
  );
  if (totalModels > 0 && !Number(hasLegacy)) return;

  const conn = await getConnection();
  try {
    await conn.beginTransaction();

    const ensureModel = async (targetName, targetCompany, aliases) => {
      const [exactRows] = await conn.query(
        'SELECT model_id FROM truck_models WHERE LOWER(name) = LOWER(?) ORDER BY model_id ASC LIMIT 1',
        [targetName]
      );
      let modelId = exactRows[0] ? exactRows[0].model_id : null;
      if (!modelId && aliases.length) {
        const placeholders = aliases.map(() => '?').join(', ');
        const [aliasRows] = await conn.query(
          `SELECT model_id FROM truck_models WHERE LOWER(name) IN (${placeholders}) ORDER BY model_id ASC LIMIT 1`,
          aliases
        );
        if (aliasRows[0]) modelId = aliasRows[0].model_id;
      }
      if (modelId) {
        await conn.query(
          `UPDATE truck_models
           SET name = ?, company = ?, approval_status = 'approved', approval_note = NULL
           WHERE model_id = ?`,
          [targetName, targetCompany, modelId]
        );
        return modelId;
      }
      const [ins] = await conn.query(
        `INSERT INTO truck_models (name, company, approval_status)
         VALUES (?, ?, 'approved')`,
        [targetName, targetCompany]
      );
      return ins.insertId;
    };

    const truckerId = await ensureModel('Trucker', 'trucker company', ['trucker', 'track']);
    const sinoId = await ensureModel('SinoTruck', 'sinotruck company', ['sinotruck', 'sinotrack']);
    const renaultId = await ensureModel('Renault', 'Renault company', ['renault', 'renoult']);

    await conn.query(
      `UPDATE trucks t
       JOIN truck_models m ON m.model_id = t.model_id
       SET t.model_id = CASE
         WHEN LOWER(m.name) IN ('renault', 'renoult') THEN ?
         WHEN LOWER(m.name) IN ('sinotruck', 'sinotrack') THEN ?
         ELSE ?
       END
       WHERE t.model_id NOT IN (?, ?, ?)`,
      [renaultId, sinoId, truckerId, truckerId, sinoId, renaultId]
    );

    await conn.query(
      'DELETE FROM truck_models WHERE model_id NOT IN (?, ?, ?)',
      [truckerId, sinoId, renaultId]
    );

    await conn.commit();
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

async function migrateLoadType() {
  const colType = await dbVal(
    `SELECT COLUMN_TYPE FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'erte_performance' AND COLUMN_NAME = 'load_type'`
  );
  if (!colType) return;
  const hasOld = colType.includes("'Full load'");
  const hasNew = colType.includes("'Main Load'");
  if (!hasOld && hasNew) return;

  if (hasOld && !hasNew) {
    await dbRun("ALTER TABLE erte_performance MODIFY COLUMN load_type ENUM('Full load','Main Load','Return load') DEFAULT NULL");
  }
  if (hasOld) {
    await dbRun("UPDATE erte_performance SET load_type = 'Main Load' WHERE load_type = 'Full load'");
  }
  await dbRun("ALTER TABLE erte_performance MODIFY COLUMN load_type ENUM('Main Load','Return load') DEFAULT NULL");
}

async function ensureUsersAutoIncrement() {
  const col = await dbOne(
    `SELECT COLUMN_KEY, EXTRA FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'user_id'`
  );
  if (!col) return;

  const isAuto = String(col.EXTRA || '').toLowerCase().includes('auto_increment');
  const isPri = String(col.COLUMN_KEY || '').toUpperCase() === 'PRI';
  if (isAuto && isPri) return;

  // Repair any existing rows with user_id = 0 before adding PRIMARY KEY / AUTO_INCREMENT
  let maxId = parseInt(await dbVal('SELECT COALESCE(MAX(user_id), 0) FROM users'), 10) || 0;
  while (true) {
    const res = await dbRun('UPDATE users SET user_id = ? WHERE user_id = 0 LIMIT 1', [maxId + 1]);
    if (!res.affectedRows) break;
    maxId += 1;
  }

  if (!isPri) {
    await dbRun('ALTER TABLE users ADD PRIMARY KEY (user_id)');
  }
  if (!isAuto) {
    await dbRun('ALTER TABLE users MODIFY COLUMN user_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT');
  }
  console.log('Repaired users.user_id PRIMARY KEY and AUTO_INCREMENT.');
}

const V_ERTE_PERFORMANCE = `(SELECT p.performance_id, p.approval_status, p.trip_type, p.load_type, p.fo_number,
  p.operation_id, o.operation_code, c.name AS customer_name,
  p.assignment_id, a.truck_id, t.plate_number, m.name AS model_name,
  a.driver_id, d.full_name AS driver_name, p.dispatch_date, p.cargo_volume_tons,
  po.name AS origin_name, pd.name AS destination_name,
  COALESCE(p.distance_with_cargo_km, 0) AS distance_with_cargo_km,
  COALESCE(p.distance_without_cargo_km, 0) AS distance_without_cargo_km,
  p.ton_km,
  COALESCE(p.fuel_litres, 0) AS fuel_litres,
  COALESCE(p.fuel_cost_birr, 0) AS fuel_cost_birr,
  COALESCE(p.per_diem, 0) AS per_diem,
  COALESCE(p.operational_expense, 0) AS operational_expense,
  COALESCE(p.other_expenses, 0) AS other_expenses,
  COALESCE(p.fuel_cost_birr, 0) + COALESCE(p.per_diem, 0) + COALESCE(p.operational_expense, 0) + COALESCE(p.other_expenses, 0) AS total_expense,
  o.tariff_per_ton_km,
  p.ton_km * o.tariff_per_ton_km AS revenue,
  p.ton_km * o.tariff_per_ton_km - (COALESCE(p.fuel_cost_birr, 0) + COALESCE(p.per_diem, 0) + COALESCE(p.operational_expense, 0) + COALESCE(p.other_expenses, 0)) AS operating_profit,
  CASE WHEN p.trip_type = 'Yes' THEN 1 ELSE 0 END AS trip_count,
  p.return_status, p.return_date
FROM erte_performance p
JOIN operations o ON o.operation_id = p.operation_id
JOIN customers c ON c.customer_id = o.customer_id
JOIN truck_driver_assignments a ON a.assignment_id = p.assignment_id
JOIN trucks t ON t.truck_id = a.truck_id
LEFT JOIN truck_models m ON m.model_id = t.model_id
JOIN drivers d ON d.driver_id = a.driver_id
LEFT JOIN places po ON po.place_id = p.origin_place_id
JOIN places pd ON pd.place_id = p.destination_place_id)`;

const V_OPERATION_PROGRESS = `(SELECT o.operation_id, o.approval_status, o.operation_code, c.name AS customer_name,
  o.starting_date, COALESCE(o.cargo_volume_tons, 0) AS cargo_volume_tons,
  o.cargo_type, o.ton_km, o.tariff_per_ton_km,
  o.ton_km * o.tariff_per_ton_km AS revenue,
  (SELECT COALESCE(SUM(p.cargo_volume_tons), 0) FROM erte_performance p WHERE p.operation_id = o.operation_id AND p.approval_status = 'approved') AS lifted_erte,
  (SELECT COALESCE(SUM(s.cargo_volume_tons), 0) FROM outsource_performance s WHERE s.operation_id = o.operation_id AND s.approval_status = 'approved') AS lifted_outsource
FROM operations o
JOIN customers c ON c.customer_id = o.customer_id)`;

const V_OUTSOURCE_PERFORMANCE = `(SELECT s.outsource_performance_id, s.approval_status, s.fo_number,
  s.operation_id, o.operation_code, s.outsource_customer_id, oc.name AS outsource_name,
  s.driver_name, s.plate_number, s.dispatch_date, s.cargo_volume_tons, s.tariff,
  po.name AS origin_name, pd.name AS destination_name,
  COALESCE(s.distance_with_cargo_km, 0) AS distance_with_cargo_km,
  COALESCE(s.distance_without_cargo_km, 0) AS distance_without_cargo_km,
  s.ton_km, s.ton_km * s.tariff AS revenue
FROM outsource_performance s
JOIN operations o ON o.operation_id = s.operation_id
JOIN outsource_customers oc ON oc.outsource_customer_id = s.outsource_customer_id
LEFT JOIN places po ON po.place_id = s.origin_place_id
JOIN places pd ON pd.place_id = s.destination_place_id)`;

async function initDatabase() {
  try {
    await ensureUsersAutoIncrement();

    // 1. User profiles
    await dbRun(`CREATE TABLE IF NOT EXISTS tims_user_profiles (
      user_id BIGINT UNSIGNED NOT NULL PRIMARY KEY,
      phone_number VARCHAR(32) NOT NULL DEFAULT ''
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);

    // 2. Password recovery requests
    await dbRun(`CREATE TABLE IF NOT EXISTS password_recovery_requests (
      request_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      full_name VARCHAR(150) NOT NULL,
      phone_number VARCHAR(32) NOT NULL,
      requested_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      status ENUM('pending','reset') NOT NULL DEFAULT 'pending',
      reset_user_id BIGINT UNSIGNED DEFAULT NULL,
      resolved_by BIGINT UNSIGNED DEFAULT NULL,
      resolved_at DATETIME DEFAULT NULL,
      KEY idx_recovery_status (status, requested_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);

    // 3. Password recovery settings
    await dbRun(`CREATE TABLE IF NOT EXISTS tims_password_recovery_settings (
      setting_id TINYINT UNSIGNED NOT NULL PRIMARY KEY,
      reset_username VARCHAR(80) NOT NULL DEFAULT 'user'
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
    await dbRun("INSERT IGNORE INTO tims_password_recovery_settings (setting_id, reset_username) VALUES (1, 'user')");

    // 4. Director messages
    await dbRun(`CREATE TABLE IF NOT EXISTS director_messages (
      message_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      sender_id BIGINT UNSIGNED NOT NULL,
      message TEXT NOT NULL,
      sent_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      KEY idx_director_messages_sent (sent_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);

    await dbRun(`CREATE TABLE IF NOT EXISTS director_message_recipients (
      message_id BIGINT UNSIGNED NOT NULL,
      recipient_id BIGINT UNSIGNED NOT NULL,
      read_at DATETIME DEFAULT NULL,
      PRIMARY KEY (message_id, recipient_id),
      KEY idx_director_message_recipient_unread (recipient_id, read_at, message_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);

    await dbRun(`CREATE TABLE IF NOT EXISTS director_message_replies (
      reply_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      message_id BIGINT UNSIGNED NOT NULL,
      director_id BIGINT UNSIGNED NOT NULL,
      sender_id BIGINT UNSIGNED NOT NULL,
      message TEXT NOT NULL,
      sent_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      admin_read_at DATETIME DEFAULT NULL,
      director_read_at DATETIME DEFAULT NULL,
      KEY idx_director_message_replies_thread (message_id, director_id, reply_id),
      KEY idx_director_message_replies_admin_unread (admin_read_at, sender_id),
      KEY idx_director_message_replies_director_unread (director_id, director_read_at, sender_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);

    // 5. Director notifications
    await dbRun(`CREATE TABLE IF NOT EXISTS director_notifications (
      notification_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      recipient_id BIGINT UNSIGNED NOT NULL,
      actor_id BIGINT UNSIGNED DEFAULT NULL,
      event_type VARCHAR(64) NOT NULL,
      entity_type VARCHAR(40) DEFAULT NULL,
      entity_id BIGINT UNSIGNED DEFAULT NULL,
      message TEXT NOT NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      read_at DATETIME DEFAULT NULL,
      KEY idx_director_notifications_unread (recipient_id, read_at, notification_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);

    // 6. Record edit history
    await dbRun(`CREATE TABLE IF NOT EXISTS record_edit_history (
      history_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      entity_type VARCHAR(40) NOT NULL,
      entity_id BIGINT UNSIGNED NOT NULL,
      changes_json LONGTEXT NOT NULL,
      edited_by BIGINT UNSIGNED NOT NULL,
      edited_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      KEY idx_record_edit_history (entity_type, entity_id, history_id),
      KEY idx_record_edit_history_editor (edited_by)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);

    // 7. Login log
    await dbRun(`CREATE TABLE IF NOT EXISTS login_log (
      login_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      user_id BIGINT UNSIGNED NOT NULL,
      logged_in_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      ip_address VARCHAR(45) DEFAULT NULL,
      user_agent VARCHAR(255) DEFAULT NULL,
      KEY idx_login_user (user_id, logged_in_at),
      CONSTRAINT fk_login_log_user FOREIGN KEY (user_id) REFERENCES users (user_id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);

    // 8. Deleted records
    await dbRun(`CREATE TABLE IF NOT EXISTS deleted_records (
      deleted_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      entity_type VARCHAR(40) NOT NULL,
      table_name VARCHAR(64) NOT NULL,
      record_id BIGINT UNSIGNED NOT NULL,
      row_json LONGTEXT DEFAULT NULL,
      deleted_by BIGINT UNSIGNED DEFAULT NULL,
      deleted_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      decision ENUM('pending','restored','purged') NOT NULL DEFAULT 'pending',
      decided_by BIGINT UNSIGNED DEFAULT NULL,
      decided_at DATETIME DEFAULT NULL,
      KEY idx_deleted_decision (decision),
      KEY idx_deleted_by (deleted_by),
      CONSTRAINT fk_deleted_by FOREIGN KEY (deleted_by) REFERENCES users (user_id) ON DELETE SET NULL,
      CONSTRAINT fk_deleted_decided FOREIGN KEY (decided_by) REFERENCES users (user_id) ON DELETE SET NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);

    // 9. Document store
    await dbRun(`CREATE TABLE IF NOT EXISTS tims_documents (
      document_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      document_name VARCHAR(200) NOT NULL,
      document_year SMALLINT UNSIGNED NOT NULL,
      comment VARCHAR(1000) NOT NULL DEFAULT '',
      original_file_name VARCHAR(255) NOT NULL,
      stored_file_name CHAR(64) NOT NULL,
      mime_type VARCHAR(127) NOT NULL,
      file_size BIGINT UNSIGNED NOT NULL,
      entered_by BIGINT UNSIGNED NOT NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_tims_documents_stored_file (stored_file_name),
      KEY idx_tims_documents_name (document_name),
      KEY idx_tims_documents_year (document_year),
      KEY idx_tims_documents_entered_by (entered_by),
      CONSTRAINT fk_tims_documents_user FOREIGN KEY (entered_by) REFERENCES users (user_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);

    // 10. Oil forms
    await dbRun(`CREATE TABLE IF NOT EXISTS tims_oil_forms (
      form_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      government_name VARCHAR(1000) NOT NULL DEFAULT '',
      recipient VARCHAR(1000) NOT NULL DEFAULT '',
      origin VARCHAR(1000) NOT NULL DEFAULT '',
      form_date VARCHAR(100) NOT NULL DEFAULT '',
      reference_number VARCHAR(500) NOT NULL DEFAULT '',
      headline TEXT NOT NULL,
      remarks LONGTEXT NOT NULL,
      notice LONGTEXT NOT NULL,
      column_headings LONGTEXT NOT NULL,
      signature_labels LONGTEXT NOT NULL,
      signature_names LONGTEXT NOT NULL,
      created_by BIGINT UNSIGNED NOT NULL,
      updated_by BIGINT UNSIGNED NOT NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      KEY idx_tims_oil_forms_owner_updated (created_by, updated_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);

    await dbRun(`CREATE TABLE IF NOT EXISTS tims_oil_form_rows (
      row_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      form_id BIGINT UNSIGNED NOT NULL,
      row_number INT UNSIGNED NOT NULL,
      row_data LONGTEXT NOT NULL,
      UNIQUE KEY uq_tims_oil_form_row (form_id, row_number),
      CONSTRAINT fk_tims_oil_form_rows_form FOREIGN KEY (form_id)
        REFERENCES tims_oil_forms (form_id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);

    // 11. Form Workflows
    await dbRun(`CREATE TABLE IF NOT EXISTS tims_form_workflows (
      workflow_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      form_type VARCHAR(32) NOT NULL,
      payload LONGTEXT NOT NULL,
      sender_id BIGINT UNSIGNED NOT NULL,
      recipient_id BIGINT UNSIGNED DEFAULT NULL,
      workflow_status ENUM('pending','approved') NOT NULL DEFAULT 'pending',
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      approved_by BIGINT UNSIGNED DEFAULT NULL,
      approved_at DATETIME DEFAULT NULL,
      KEY idx_form_workflow_recipient (recipient_id, workflow_status, updated_at),
      KEY idx_form_workflow_sender (sender_id, created_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);

    await dbRun(`CREATE TABLE IF NOT EXISTS tims_form_workflow_steps (
      step_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      workflow_id BIGINT UNSIGNED NOT NULL,
      sender_id BIGINT UNSIGNED NOT NULL,
      recipient_id BIGINT UNSIGNED DEFAULT NULL,
      action_type ENUM('sent','forwarded','approved') NOT NULL,
      signer_name VARCHAR(150) NOT NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      KEY idx_form_workflow_steps (workflow_id, step_id),
      CONSTRAINT fk_form_workflow_steps_workflow FOREIGN KEY (workflow_id)
        REFERENCES tims_form_workflows (workflow_id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);

    // 12. App state
    await dbRun(`CREATE TABLE IF NOT EXISTS tims_app_state (
      state_key VARCHAR(32) NOT NULL PRIMARY KEY,
      payload JSON NOT NULL,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);

    // 13. Column checks
    const hasGender = await dbVal(`SELECT COUNT(*) FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'gender'`);
    if (!hasGender) {
      await dbRun("ALTER TABLE users ADD COLUMN gender ENUM('Male','Female') DEFAULT NULL AFTER full_name");
    }

    const hasActiveStatus = await dbVal(`SELECT COUNT(*) FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'trucks' AND COLUMN_NAME = 'active_status'`);
    if (!hasActiveStatus) {
      await dbRun("ALTER TABLE trucks ADD COLUMN active_status ENUM('Active','Deactivated') NOT NULL DEFAULT 'Active'");
    }

    const editorTables = [
      'trucks', 'truck_models', 'drivers', 'operations', 'regions', 'zones', 'woredas',
      'places', 'distances', 'customers', 'outsource_customers', 'erte_performance',
      'outsource_performance', 'truck_statuses', 'status_groups', 'truck_driver_assignments'
    ];
    for (const tbl of editorTables) {
      const hasEditedBy = await dbVal(`SELECT COUNT(*) FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = 'edited_by'`, [tbl]);
      if (!hasEditedBy) {
        await dbRun(`ALTER TABLE \`${tbl}\` ADD COLUMN edited_by BIGINT UNSIGNED DEFAULT NULL`);
      }
      // Record-officer entries save directly without director approval
      await dbRun(`UPDATE \`${tbl}\` SET approval_status = 'approved', approval_note = NULL WHERE approval_status <> 'approved'`);
    }

    await migrateStatusGroups();
    await migrateTruckModels();
    await migrateLoadType();
    await migrateLegacyTransportManagerRole();
    console.log('TIMS Database schema initialized successfully.');
  } catch (err) {
    console.error('TIMS Database initialization warning:', err.message);
  }
}

module.exports = {
  pool,
  dbAll,
  dbOne,
  dbVal,
  dbRun,
  getConnection,
  initDatabase,
  V_ERTE_PERFORMANCE,
  V_OPERATION_PROGRESS,
  V_OUTSOURCE_PERFORMANCE
};
