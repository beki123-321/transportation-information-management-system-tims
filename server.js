const express = require('express');
const session = require('express-session');
const cors = require('cors');
const path = require('path');
const dotenv = require('dotenv');
const { initDatabase } = require('./config/db');

dotenv.config();

const app = express();
app.set('trust proxy', 1);
const PORT = parseInt(process.env.PORT || '3000', 10);

// Basic middleware
app.use(cors());
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// Session configuration
app.use(session({
  name: process.env.SESSION_NAME || 'tims_session',
  secret: process.env.SESSION_SECRET || 'tims_super_secure_session_secret_key',
  resave: false,
  saveUninitialized: false,
  cookie: {
    maxAge: 24 * 60 * 60 * 1000, // 1 day
    httpOnly: true,
    sameSite: 'lax'
  }
}));

// Set EJS view engine
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

// Serve static assets from public/
app.use(express.static(path.join(__dirname, 'public')));
app.use('/image', express.static(path.join(__dirname, 'public/image')));
app.use('/asset', express.static(path.join(__dirname, 'public/asset')));

// Routes
const authRoutes = require('./routes/auth');
const databaseRoutes = require('./routes/database');
const formsRoutes = require('./routes/forms');
const appStateRoutes = require('./routes/appState');
const adminRoutes = require('./routes/admin');
const dashboardRoutes = require('./routes/dashboard');

app.use(authRoutes);
app.use(databaseRoutes);
app.use(formsRoutes);
app.use(appStateRoutes);
app.use(adminRoutes);
app.use(dashboardRoutes);

// Catch 404
app.use((req, res) => {
  if (req.headers.accept?.includes('application/json')) {
    return res.status(404).json({ ok: false, error: 'Endpoint not found' });
  }
  res.status(404).send('404 Not Found');
});

// Global error handler
app.use((err, req, res, next) => {
  console.error('Unhandled server error:', err);
  if (req.headers.accept?.includes('application/json')) {
    return res.status(500).json({ ok: false, error: err.message || 'Internal server error' });
  }
  res.status(500).send('Internal Server Error: ' + err.message);
});

// Start server
async function start() {
  await initDatabase();
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`=======================================================`);
    console.log(` TIMS Node.js Application is running`);
    console.log(` Local URL: http://localhost:${PORT}`);
    console.log(` Login URL: http://localhost:${PORT}/login.php`);
    console.log(`=======================================================`);
  });
}

if (process.env.NODE_ENV !== 'test') {
  start();
}

module.exports = app;
