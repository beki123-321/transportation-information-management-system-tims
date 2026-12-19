const express = require('express');
const router = express.Router();
const { dbOne, dbRun } = require('../config/db');

// GET /api and /api.php
router.get(['/api', '/api.php'], async (req, res) => {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  try {
    const row = await dbOne("SELECT payload FROM tims_app_state WHERE state_key = 'main'");
    const payload = row && row.payload ? (typeof row.payload === 'string' ? JSON.parse(row.payload) : row.payload) : null;
    return res.json({ state: payload });
  } catch (err) {
    console.error('Error fetching app state:', err);
    return res.status(500).json({ error: 'Database request failed. Check the MySQL settings and database availability.' });
  }
});

// PUT /api and /api.php
router.put(['/api', '/api.php'], async (req, res) => {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');

  const state = req.body;
  if (!state || typeof state !== 'object' || !state.m || !state.prices || typeof state.m !== 'object' || typeof state.prices !== 'object') {
    return res.status(400).json({ error: 'Invalid application state' });
  }

  try {
    const payload = JSON.stringify(state);
    if (payload.length > 5000000) {
      return res.status(413).json({ error: 'Request body is missing or too large' });
    }

    await dbRun(
      `INSERT INTO tims_app_state (state_key, payload) VALUES ('main', ?)
       ON DUPLICATE KEY UPDATE payload = VALUES(payload), updated_at = CURRENT_TIMESTAMP`,
      [payload]
    );

    return res.json({ saved: true });
  } catch (err) {
    console.error('Error saving app state:', err);
    return res.status(500).json({ error: 'Database request failed. Check the MySQL settings and database availability.' });
  }
});

module.exports = router;
