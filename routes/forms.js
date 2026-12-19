const express = require('express');
const router = express.Router();
const { dbAll, dbOne, dbRun, getConnection } = require('../config/db');
const { requireAuth, ensureSessionCsrf } = require('../middleware/auth');

// Form endpoints require authentication
router.use([
  '/oil', '/oil.php',
  '/oil_api', '/oil_api.php',
  '/form_workflow_api', '/form_workflow_api.php'
], requireAuth());

// Helper for workflow signatures
function workflowSetSignature(payload, formType, role, name) {
  if (!payload.signatures || typeof payload.signatures !== 'object') payload.signatures = {};
  payload.signatures[role] = name;

  if (formType === 'oil') {
    if (!Array.isArray(payload.names) || payload.names.length !== 3) {
      payload.names = ['', '', ''];
    }
    const idx = { preparedBy: 0, checkedBy: 1, approvedBy: 2 }[role];
    if (idx !== undefined) payload.names[idx] = name;
    return;
  }

  if (!payload.fields || typeof payload.fields !== 'object') payload.fields = {};
  payload.fields[role] = name;
}

async function workflowRestoreSignatures(conn, workflowId, formType, payload) {
  for (const role of ['preparedBy', 'checkedBy', 'approvedBy']) {
    workflowSetSignature(payload, formType, role, '');
  }
  const [steps] = await conn.query(
    'SELECT action_type, signer_name FROM tims_form_workflow_steps WHERE workflow_id = ? ORDER BY step_id',
    [workflowId]
  );
  for (const step of steps) {
    const role = {
      sent: 'preparedBy',
      forwarded: 'checkedBy',
      approved: 'approvedBy'
    }[step.action_type];
    if (role) {
      workflowSetSignature(payload, formType, role, step.signer_name);
    }
  }
}

// -------------------------------------------------------------
// 1. OIL FORM (oil.php & oil_api.php)
// -------------------------------------------------------------

// GET /oil and /oil.php
router.get(['/oil', '/oil.php'], (req, res) => {
  ensureSessionCsrf(req);
  res.render('oil', {
    oilCsrf: req.session.oil_csrf
  });
});

// GET & POST /oil_api.php (and /oil_api)
router.get(['/oil_api.php', '/oil_api'], async (req, res) => {
  const userId = req.user.user_id;

  // Single form by id
  if (req.query.id) {
    const formId = parseInt(req.query.id, 10);
    if (!formId || formId < 1) {
      return res.status(400).json({ error: 'Invalid form ID.' });
    }

    try {
      const form = await dbOne('SELECT * FROM tims_oil_forms WHERE form_id = ? AND created_by = ?', [formId, userId]);
      if (!form) {
        return res.status(404).json({ error: 'Saved form not found.' });
      }

      const rowsData = await dbAll('SELECT row_data FROM tims_oil_form_rows WHERE form_id = ? ORDER BY row_number', [formId]);
      const rows = rowsData.map(r => JSON.parse(r.row_data));

      return res.json({
        form: {
          formId: form.form_id,
          fields: {
            gov: form.government_name,
            to: form.recipient,
            from: form.origin,
            date: form.form_date,
            ref: form.reference_number,
            subject: form.headline,
            remarks: form.remarks,
            notice: form.notice
          },
          headers: JSON.parse(form.column_headings),
          rows,
          signs: JSON.parse(form.signature_labels),
          names: JSON.parse(form.signature_names)
        }
      });
    } catch (err) {
      console.error('Error fetching oil form:', err);
      return res.status(500).json({ error: 'Unable to load form.' });
    }
  }

  // List saved forms
  try {
    const forms = await dbAll(
      `SELECT form_id, headline, form_date, reference_number, updated_at
       FROM tims_oil_forms WHERE created_by = ? ORDER BY updated_at DESC LIMIT 100`,
      [userId]
    );
    return res.json({
      forms: forms.map(f => ({
        formId: f.form_id,
        headline: f.headline,
        date: f.form_date,
        reference: f.reference_number,
        updatedAt: f.updated_at
      }))
    });
  } catch (err) {
    console.error('Error listing oil forms:', err);
    return res.status(500).json({ error: 'Unable to list forms.' });
  }
});

router.post(['/oil_api.php', '/oil_api'], async (req, res) => {
  const userId = req.user.user_id;
  const csrf = req.headers['x-csrf-token'] || '';

  if (!req.session.oil_csrf || csrf !== req.session.oil_csrf) {
    return res.status(403).json({ error: 'Security check failed. Reload the page and try again.' });
  }

  const payload = req.body;
  if (!payload || typeof payload !== 'object') {
    return res.status(400).json({ error: 'Invalid form data.' });
  }

  const fields = payload.fields;
  if (!fields || typeof fields !== 'object') {
    return res.status(400).json({ error: 'Form fields are missing.' });
  }

  const cleanFields = {
    gov: String(fields.gov || '').slice(0, 1000),
    to: String(fields.to || '').slice(0, 1000),
    from: String(fields.from || '').slice(0, 1000),
    date: String(fields.date || '').slice(0, 100),
    ref: String(fields.ref || '').slice(0, 500),
    subject: String(fields.subject || '').slice(0, 2000),
    remarks: String(fields.remarks || '').slice(0, 100000),
    notice: String(fields.notice || '').slice(0, 100000)
  };

  const headers = payload.headers;
  const rows = payload.rows;
  const signs = payload.signs;
  const names = payload.names;

  if (!Array.isArray(headers) || headers.length !== 9 ||
      !Array.isArray(rows) || rows.length > 250 ||
      !Array.isArray(signs) || signs.length !== 3 ||
      !Array.isArray(names) || names.length !== 3) {
    return res.status(400).json({ error: 'Invalid table rows, headings, or signatures.' });
  }

  const cleanHeaders = headers.map(h => String(h || '').slice(0, 300));
  const cleanRows = [];
  for (const row of rows) {
    if (!Array.isArray(row) || row.length !== 9) {
      return res.status(400).json({ error: 'Each table row must contain exactly nine values.' });
    }
    cleanRows.push(row.map(val => String(val || '').slice(0, 2000)));
  }
  const cleanSigns = signs.map(s => String(s || '').slice(0, 300));
  const cleanNames = names.map(n => String(n || '').slice(0, 1000));

  let formId = null;
  if (payload.formId !== null && payload.formId !== undefined && payload.formId !== '') {
    formId = parseInt(payload.formId, 10);
    if (!formId || formId < 1) {
      return res.status(400).json({ error: 'Invalid form ID.' });
    }
  }

  const headingsJson = JSON.stringify(cleanHeaders);
  const signsJson = JSON.stringify(cleanSigns);
  const namesJson = JSON.stringify(cleanNames);

  const conn = await getConnection();
  try {
    await conn.beginTransaction();

    if (formId === null) {
      const [insertResult] = await conn.query(
        `INSERT INTO tims_oil_forms
         (government_name, recipient, origin, form_date, reference_number, headline, remarks, notice,
          column_headings, signature_labels, signature_names, created_by, updated_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          cleanFields.gov, cleanFields.to, cleanFields.from, cleanFields.date, cleanFields.ref,
          cleanFields.subject, cleanFields.remarks, cleanFields.notice, headingsJson, signsJson,
          namesJson, userId, userId
        ]
      );
      formId = insertResult.insertId;
    } else {
      const [ownerRows] = await conn.query('SELECT created_by FROM tims_oil_forms WHERE form_id = ? FOR UPDATE', [formId]);
      if (!ownerRows.length || ownerRows[0].created_by !== userId) {
        await conn.rollback();
        return res.status(404).json({ error: 'Saved form not found.' });
      }

      await conn.query(
        `UPDATE tims_oil_forms SET
           government_name = ?, recipient = ?, origin = ?, form_date = ?, reference_number = ?, headline = ?,
           remarks = ?, notice = ?, column_headings = ?, signature_labels = ?, signature_names = ?, updated_by = ?
         WHERE form_id = ? AND created_by = ?`,
        [
          cleanFields.gov, cleanFields.to, cleanFields.from, cleanFields.date, cleanFields.ref,
          cleanFields.subject, cleanFields.remarks, cleanFields.notice, headingsJson, signsJson,
          namesJson, userId, formId, userId
        ]
      );

      await conn.query('DELETE FROM tims_oil_form_rows WHERE form_id = ?', [formId]);
    }

    for (let i = 0; i < cleanRows.length; i++) {
      const rowNumber = i + 1;
      const rowJson = JSON.stringify(cleanRows[i]);
      await conn.query(
        'INSERT INTO tims_oil_form_rows (form_id, row_number, row_data) VALUES (?, ?, ?)',
        [formId, rowNumber, rowJson]
      );
    }

    await conn.commit();
    return res.json({ saved: true, formId });
  } catch (err) {
    await conn.rollback();
    console.error('Error saving oil form:', err);
    return res.status(500).json({ error: 'Unable to save or load forms. Check database.' });
  } finally {
    conn.release();
  }
});

// -------------------------------------------------------------
// 2. FORM WORKFLOW ROUTING (form_workflow_api.php)
// -------------------------------------------------------------

router.get(['/form_workflow_api.php', '/form_workflow_api'], async (req, res) => {
  ensureSessionCsrf(req);
  const userId = req.user.user_id;

  // Director only check
  if (req.user.role !== 'director') {
    return res.status(403).json({ error: 'Form routing is available to Directors only.' });
  }

  const action = req.query.action || '';

  if (action === 'directors') {
    const directors = await dbAll(
      `SELECT u.user_id, u.full_name
       FROM users u
       JOIN roles r ON r.role_id = u.role_id
       WHERE u.is_active = 1 AND r.code = 'director' AND u.user_id <> ?
       ORDER BY u.full_name`,
      [userId]
    );
    return res.json({
      csrf: req.session.form_workflow_csrf,
      directors
    });
  }

  if (action === 'inbox') {
    const inbox = await dbAll(
      `SELECT w.workflow_id, w.form_type, w.created_at, w.updated_at, s.full_name AS sender_name,
              EXISTS(SELECT 1 FROM tims_form_workflow_steps st WHERE st.workflow_id = w.workflow_id AND st.action_type = 'forwarded') AS has_checked
       FROM tims_form_workflows w
       JOIN users s ON s.user_id = w.sender_id
       WHERE w.recipient_id = ? AND w.workflow_status = 'pending'
       ORDER BY w.updated_at DESC`,
      [userId]
    );
    return res.json({ inbox });
  }

  if (action === 'outbox') {
    const outbox = await dbAll(
      `SELECT w.workflow_id, w.form_type, w.workflow_status, w.created_at, w.updated_at,
              r.full_name AS recipient_name,
              EXISTS(SELECT 1 FROM tims_form_workflow_steps st WHERE st.workflow_id = w.workflow_id AND st.action_type = 'forwarded') AS has_checked
       FROM tims_form_workflows w
       LEFT JOIN users r ON r.user_id = w.recipient_id
       WHERE EXISTS(SELECT 1 FROM tims_form_workflow_steps p WHERE p.workflow_id = w.workflow_id AND p.sender_id = ?)
       ORDER BY w.updated_at DESC LIMIT 100`,
      [userId]
    );
    return res.json({ outbox });
  }

  if (action === 'workflow') {
    const workflowId = parseInt(req.query.id, 10);
    if (!workflowId || workflowId < 1) {
      return res.status(400).json({ error: 'Invalid form request.' });
    }

    const workflow = await dbOne(
      `SELECT w.*, s.full_name AS sender_name, r.full_name AS recipient_name
       FROM tims_form_workflows w
       JOIN users s ON s.user_id = w.sender_id
       LEFT JOIN users r ON r.user_id = w.recipient_id
       WHERE w.workflow_id = ? AND (w.recipient_id = ? OR w.sender_id = ? OR EXISTS (
         SELECT 1 FROM tims_form_workflow_steps p WHERE p.workflow_id = w.workflow_id AND p.sender_id = ?
       ))`,
      [workflowId, userId, userId, userId]
    );

    if (!workflow) {
      return res.status(404).json({ error: 'Form request not found.' });
    }

    const steps = await dbAll(
      `SELECT st.action_type, st.signer_name, st.created_at, r.full_name AS recipient_name
       FROM tims_form_workflow_steps st
       LEFT JOIN users r ON r.user_id = st.recipient_id
       WHERE st.workflow_id = ? ORDER BY st.step_id`,
      [workflowId]
    );

    const payload = JSON.parse(workflow.payload);
    const conn = await getConnection();
    try {
      await workflowRestoreSignatures(conn, workflowId, workflow.form_type, payload);
    } finally {
      conn.release();
    }

    return res.json({
      workflow: {
        id: workflow.workflow_id,
        formType: workflow.form_type,
        payload,
        originalSenderId: workflow.sender_id,
        senderName: workflow.sender_name,
        recipientName: workflow.recipient_name,
        status: workflow.workflow_status,
        updatedAt: workflow.updated_at,
        isCurrentRecipient: workflow.recipient_id === userId,
        steps
      }
    });
  }

  return res.status(400).json({ error: 'Unknown workflow action.' });
});

router.post(['/form_workflow_api.php', '/form_workflow_api'], async (req, res) => {
  const userId = req.user.user_id;
  const actor = req.user;

  if (actor.role !== 'director') {
    return res.status(403).json({ error: 'Form routing is available to Directors only.' });
  }

  const csrf = req.headers['x-csrf-token'] || '';
  if (!req.session.form_workflow_csrf || csrf !== req.session.form_workflow_csrf) {
    return res.status(403).json({ error: 'Security token expired. Refresh the page and try again.' });
  }

  const input = req.body;
  if (!input || typeof input !== 'object') {
    return res.status(400).json({ error: 'Invalid request.' });
  }

  const action = input.action || '';
  const validFormTypes = ['oil'];

  // Send action
  if (action === 'send') {
    const formType = String(input.formType || '');
    const payload = input.payload;
    const recipientId = parseInt(input.recipientId, 10);

    if (!validFormTypes.includes(formType) || !payload || typeof payload !== 'object' ||
        !recipientId || recipientId < 1 || recipientId === userId) {
      return res.status(400).json({ error: 'Select a different director and provide a valid form.' });
    }

    workflowSetSignature(payload, formType, 'preparedBy', actor.full_name);
    workflowSetSignature(payload, formType, 'checkedBy', '');
    workflowSetSignature(payload, formType, 'approvedBy', '');

    const encodedPayload = JSON.stringify(payload);
    if (encodedPayload.length > 2000000) {
      return res.status(413).json({ error: 'This form is too large to send.' });
    }

    const recipient = await dbOne(
      `SELECT u.user_id FROM users u
       JOIN roles r ON r.role_id = u.role_id
       WHERE u.user_id = ? AND u.is_active = 1 AND r.code = 'director'`,
      [recipientId]
    );
    if (!recipient) {
      return res.status(400).json({ error: 'The selected recipient is not an active Director.' });
    }

    const conn = await getConnection();
    let workflowId = null;
    try {
      await conn.beginTransaction();
      const [insertRes] = await conn.query(
        'INSERT INTO tims_form_workflows (form_type, payload, sender_id, recipient_id) VALUES (?, ?, ?, ?)',
        [formType, encodedPayload, userId, recipientId]
      );
      workflowId = insertRes.insertId;

      await conn.query(
        "INSERT INTO tims_form_workflow_steps (workflow_id, sender_id, recipient_id, action_type, signer_name) VALUES (?, ?, ?, 'sent', ?)",
        [workflowId, userId, recipientId, actor.full_name]
      );
      await conn.commit();
      return res.status(201).json({ ok: true, workflowId });
    } catch (err) {
      await conn.rollback();
      console.error('Error creating workflow:', err);
      return res.status(500).json({ error: 'Could not send form.' });
    } finally {
      conn.release();
    }
  }

  // Forward or Approve action
  if (['forward', 'approve'].includes(action)) {
    const workflowId = parseInt(input.workflowId, 10);
    if (!workflowId || workflowId < 1) {
      return res.status(400).json({ error: 'Invalid form request.' });
    }

    const conn = await getConnection();
    try {
      await conn.beginTransaction();
      const [rows] = await conn.query(
        "SELECT workflow_id, sender_id, form_type, payload FROM tims_form_workflows WHERE workflow_id = ? AND recipient_id = ? AND workflow_status = 'pending' FOR UPDATE",
        [workflowId, userId]
      );
      if (!rows.length) {
        await conn.rollback();
        return res.status(409).json({ error: 'This form is no longer assigned to you. Refresh your inbox.' });
      }

      const currentWorkflow = rows[0];
      const [stageRows] = await conn.query(
        "SELECT COUNT(*) AS forwarded_count FROM tims_form_workflow_steps WHERE workflow_id = ? AND action_type = 'forwarded'",
        [workflowId]
      );
      const forwardedCount = stageRows[0].forwarded_count;

      if ((action === 'forward' && forwardedCount !== 0) || (action === 'approve' && forwardedCount !== 1)) {
        await conn.rollback();
        return res.status(409).json({
          error: action === 'forward'
            ? 'This form has already been checked.'
            : 'This form must be checked before it can be approved.'
        });
      }

      if (action === 'forward') {
        const recipientId = parseInt(input.recipientId, 10);
        if (!recipientId || recipientId < 1 || recipientId === userId) {
          await conn.rollback();
          return res.status(400).json({ error: 'Select an approver for this form.' });
        }

        const originalSenderId = currentWorkflow.sender_id;
        const [recipients] = await conn.query(
          "SELECT u.user_id FROM users u JOIN roles r ON r.role_id = u.role_id WHERE u.user_id = ? AND u.user_id <> ? AND u.is_active = 1 AND r.code = 'director'",
          [recipientId, originalSenderId]
        );
        if (!recipients.length) {
          await conn.rollback();
          return res.status(400).json({ error: 'The selected recipient is not an active Director.' });
        }

        const payload = JSON.parse(currentWorkflow.payload);
        const formType = currentWorkflow.form_type;
        await workflowRestoreSignatures(conn, workflowId, formType, payload);
        workflowSetSignature(payload, formType, 'checkedBy', actor.full_name);

        const encodedPayload = JSON.stringify(payload);
        if (encodedPayload.length > 2000000) {
          await conn.rollback();
          return res.status(413).json({ error: 'This form is too large to send for approval.' });
        }

        await conn.query(
          "UPDATE tims_form_workflows SET payload = ?, recipient_id = ? WHERE workflow_id = ? AND recipient_id = ? AND workflow_status = 'pending'",
          [encodedPayload, recipientId, workflowId, userId]
        );

        await conn.query(
          "INSERT INTO tims_form_workflow_steps (workflow_id, sender_id, recipient_id, action_type, signer_name) VALUES (?, ?, ?, 'forwarded', ?)",
          [workflowId, userId, recipientId, actor.full_name]
        );
      } else {
        // Approve
        const payload = JSON.parse(currentWorkflow.payload);
        const formType = currentWorkflow.form_type;
        await workflowRestoreSignatures(conn, workflowId, formType, payload);
        workflowSetSignature(payload, formType, 'approvedBy', actor.full_name);

        const encodedPayload = JSON.stringify(payload);
        if (encodedPayload.length > 2000000) {
          await conn.rollback();
          return res.status(413).json({ error: 'This form is too large to approve.' });
        }

        await conn.query(
          "UPDATE tims_form_workflows SET payload = ?, recipient_id = NULL, workflow_status = 'approved', approved_by = ?, approved_at = NOW() WHERE workflow_id = ? AND recipient_id = ? AND workflow_status = 'pending'",
          [encodedPayload, userId, workflowId, userId]
        );

        await conn.query(
          "INSERT INTO tims_form_workflow_steps (workflow_id, sender_id, recipient_id, action_type, signer_name) VALUES (?, ?, NULL, 'approved', ?)",
          [workflowId, userId, actor.full_name]
        );
      }

      await conn.commit();
      return res.json({ ok: true, status: action === 'approve' ? 'approved' : 'forwarded' });
    } catch (err) {
      await conn.rollback();
      console.error('Error processing workflow action:', err);
      return res.status(500).json({ error: 'Could not process form workflow.' });
    } finally {
      conn.release();
    }
  }

  return res.status(400).json({ error: 'Unknown workflow action.' });
});

module.exports = router;
