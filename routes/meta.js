// Lookup data for the forms: categories and a student search for autocomplete.
const express = require('express');
const pool = require('../db');

const router = express.Router();

// GET /api/meta/categories
router.get('/categories', async (req, res, next) => {
  try {
    const [rows] = await pool.query(
      'SELECT CategoryName, CategoryDescription FROM Category ORDER BY CategoryName'
    );
    res.json(rows);
  } catch (err) { next(err); }
});

// GET /api/meta/students?q=chen   (email autocomplete, active accounts only)
router.get('/students', async (req, res, next) => {
  try {
    const q = `%${String(req.query.q || '').trim()}%`;
    const [rows] = await pool.query(
      `SELECT UniversityEmail, FirstName, LastName
         FROM Student
        WHERE AccountStatus = 'Active'
          AND (UniversityEmail LIKE ? OR CONCAT(FirstName, ' ', LastName) LIKE ?)
        ORDER BY UniversityEmail
        LIMIT 15`,
      [q, q]
    );
    res.json(rows);
  } catch (err) { next(err); }
});

module.exports = router;
