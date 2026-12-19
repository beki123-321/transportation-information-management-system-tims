const express = require('express');
const router = express.Router();
const { dbOne, dbRun } = require('../config/db');
const { ensureSessionCsrf, verifyBcryptPassword, audit } = require('../middleware/auth');

// GET /login and /login.php
router.get(['/login', '/login.php'], (req, res) => {
  ensureSessionCsrf(req);
  const forgot = req.query.forgot !== undefined;
  const notice = req.query.sent !== undefined
    ? 'Your request was sent. Please wait up to 5 minutes while the System Admin verifies your details and resets your password.'
    : '';
  const error = req.session.auth_error || '';
  delete req.session.auth_error;

  res.render('login', {
    forgot,
    notice,
    error,
    recoveryCsrf: req.session.recovery_csrf
  });
});

// POST /login and /login.php
router.post(['/login', '/login.php'], async (req, res) => {
  ensureSessionCsrf(req);

  // 1. Password recovery request
  if (req.body.recovery_request) {
    const csrf = req.body.csrf || '';
    if (csrf !== req.session.recovery_csrf) {
      req.session.auth_error = 'Security check failed. Reload the page and try again.';
      return res.redirect('/login?forgot=1');
    }

    const fullName = (req.body.full_name || '').trim();
    const phone = (req.body.phone_number || '').trim();
    if (fullName.length > 150 || phone.length > 32) {
      req.session.auth_error = 'Check your recovery details and try again.';
      return res.redirect('/login?forgot=1');
    }

    const normalizedPhone = phone.replace(/\D/g, '');
    try {
      const matchedUser = await dbOne(
        `SELECT 1 FROM users u
         LEFT JOIN tims_user_profiles p ON p.user_id = u.user_id
         WHERE u.full_name = ? OR (? <> '' AND p.phone_number = ?)
         LIMIT 1`,
        [fullName, normalizedPhone, normalizedPhone]
      );

      if (!matchedUser) {
        req.session.auth_error = 'Your password recovery details are incorrect. Please check your spelling and try again.';
        return res.redirect('/login?forgot=1');
      }

      await dbRun(
        'INSERT INTO password_recovery_requests (full_name, phone_number) VALUES (?, ?)',
        [fullName, phone]
      );
      return res.redirect('/login?forgot=1&sent=1');
    } catch (err) {
      console.error('Password recovery error:', err);
      req.session.auth_error = 'An error occurred. Please try again.';
      return res.redirect('/login?forgot=1');
    }
  }

  // 2. Regular Login
  const username = (req.body.username || '').trim();
  const password = String(req.body.password || '');

  try {
    const user = await dbOne(
      `SELECT u.user_id, u.password_hash, u.is_active, r.code AS role
       FROM users u
       JOIN roles r ON r.role_id = u.role_id
       WHERE u.username = ?`,
      [username]
    );

    if (user && !user.is_active) {
      req.session.auth_error = 'Your account is deactivated. Please contact the admin.';
      return res.redirect('/login');
    }

    if (!user || !user.password_hash || !verifyBcryptPassword(password, user.password_hash)) {
      req.session.auth_error = 'Wrong username or password.';
      return res.redirect('/login');
    }

    if (!['system_admin', 'director', 'record_officer', 'data_analysis', 'team_leader'].includes(user.role)) {
      req.session.auth_error = 'This account cannot open TIMS.';
      return res.redirect('/login');
    }

    req.session.user_id = user.user_id;

    await dbRun('UPDATE users SET last_login_at = NOW() WHERE user_id = ?', [user.user_id]);

    try {
      const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').slice(0, 45);
      const ua = (req.headers['user-agent'] || '').slice(0, 255);
      await dbRun(
        'INSERT INTO login_log (user_id, ip_address, user_agent) VALUES (?, ?, ?)',
        [user.user_id, ip, ua]
      );
      await audit(user.user_id, 'login', 'users', user.user_id, `Logged in (${user.role})`);
    } catch (logErr) {
      console.warn('Could not record login log:', logErr.message);
    }

    const dashboard = user.role === 'system_admin'
      ? '/admin'
      : (user.role === 'record_officer' ? '/recordoff' : '/index');
    return res.redirect(dashboard);
  } catch (err) {
    console.error('Login error:', err);
    req.session.auth_error = 'Login processing failed. Please try again.';
    return res.redirect('/login');
  }
});

// GET /logout
router.get(['/logout'], async (req, res) => {
  const uid = req.session?.user_id;
  if (uid) {
    await audit(uid, 'logout', 'users', uid, 'Logged out');
  }
  req.session.destroy(() => {
    res.redirect('/login');
  });
});

module.exports = router;
