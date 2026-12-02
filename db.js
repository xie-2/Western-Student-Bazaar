// Database connection pool.
// Credentials come from the .env file (loaded in server.js), never from code.
const mysql = require('mysql2/promise');

const host = process.env.DB_HOST || 'localhost';
const isLocal = ['localhost', '127.0.0.1', '::1'].includes(host);

const pool = mysql.createPool({
  host,
  // MySQL 8's default login (caching_sha2_password) needs the server's RSA key
  // on a non-TLS connection. mysql2 refuses to fetch it unless allowed. That is
  // safe for a server on this same machine, so it is only allowed for localhost.
  allowPublicKeyRetrieval: isLocal,
  port: Number(process.env.DB_PORT) || 3306,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME || 'western_bazaar',
  waitForConnections: true,
  connectionLimit: 10,
  decimalNumbers: true,   // return DECIMAL columns (Price, AgreedPrice) as numbers
  dateStrings: true       // return DATE/DATETIME as plain strings for display
});

module.exports = pool;
