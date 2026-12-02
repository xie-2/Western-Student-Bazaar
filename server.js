// Western Student Bazaar - web interface (AISE 3309, Assignment 4, Group 10)
// Express server: serves the front end from /public and a JSON API under /api.
require('dotenv').config();

const path = require('path');
const crypto = require('crypto');
const express = require('express');
const session = require('express-session');
const pool = require('./db');

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// ---- Sessions: remember who signed in (a cookie holding a random id) ------
let secret = process.env.SESSION_SECRET;
if (!secret) {
  secret = crypto.randomBytes(32).toString('hex');
  console.warn('SESSION_SECRET is not set in .env: using a random one (everyone is signed out on restart).');
}
app.use(session({
  name: 'bazaar.sid',
  secret,
  resave: false,
  saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: 'lax', maxAge: 7 * 24 * 60 * 60 * 1000 }
}));

// ---- API routes ---------------------------------------------------------
app.use('/api/auth', require('./routes/auth'));          // sign in with an emailed code
app.use('/api/meta', require('./routes/meta'));          // dropdown data (categories, students)
app.use('/api/listings', require('./routes/listings'));  // F1 search, F2 post, F3 update, detail
app.use('/api/purchases', require('./routes/purchases')); // F4 buy / complete / cancel
app.use('/api/reviews', require('./routes/reviews'));    // F5 leave a review
app.use('/api/stats', require('./routes/stats'));        // F6 top sellers, F7 category overview
app.use('/api/messages', require('./routes/messages'));  // chat with the seller

app.get('/api/health', async (req, res, next) => {
  try {
    const [[row]] = await pool.query('SELECT DATABASE() AS db, VERSION() AS version');
    res.json({ ok: true, ...row });
  } catch (err) { next(err); }
});

// Unknown API paths return JSON, not the HTML page
app.use('/api', (req, res) => res.status(404).json({ error: 'Unknown API route.' }));

// ---- Error handler: turn MySQL errors into readable messages -------------
// Triggers raise SQLSTATE 45000 with a message (e.g. "A student cannot buy
// their own listing."); keys and CHECK constraints raise their own codes.
app.use((err, req, res, next) => {
  const known = {
    ER_SIGNAL_EXCEPTION: [400, err.sqlMessage],
    ER_DUP_ENTRY: [409, 'That record already exists (duplicate key).'],
    ER_NO_REFERENCED_ROW_2: [400, 'A referenced record does not exist (check the email, category or ID).'],
    ER_CHECK_CONSTRAINT_VIOLATED: [400, `Value rejected by a database rule: ${err.sqlMessage}`],
    ER_ROW_IS_REFERENCED_2: [409, 'This record is still referenced by other data and cannot be removed.']
  };
  const [status, message] = known[err.code] || [err.status || 500, err.expose ? err.message : 'Unexpected server error.'];
  if (status >= 500) console.error(err);
  res.status(status).json({ error: message });
});

const PORT = Number(process.env.PORT) || 3000;
pool.query('SELECT 1')
  .then(() => {
    console.log(`Connected to MySQL database "${process.env.DB_NAME}"`);
    app.listen(PORT, () => console.log(`Server running on http://localhost:${PORT}`));
  })
  .catch((err) => {
    console.error('Could not connect to MySQL. Check your .env values.\n', err.message);
    process.exit(1);
  });
