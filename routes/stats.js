// Reports: F6 top-rated sellers (GROUP BY + HAVING), F7 category overview
// (LEFT JOIN + GROUP BY) and the per-student activity summary.
const express = require('express');
const pool = require('../db');
const v = require('./validate');

const router = express.Router();

// F6. GET /api/stats/top-sellers?minReviews=3&university=uwo.ca&limit=10
router.get('/top-sellers', async (req, res, next) => {
  try {
    const minReviews = v.requireNumber(req.query.minReviews ?? 3, 'Minimum reviews', { min: 1, max: 100, integer: true });
    const limit = v.requireNumber(req.query.limit ?? 10, 'Limit', { min: 1, max: 50, integer: true });
    const params = [];
    let uniFilter = '';
    if (req.query.university) { uniFilter = 'WHERE s.EmailDomain = ?'; params.push(req.query.university); }
    params.push(minReviews, limit);

    const [rows] = await pool.query(
      `SELECT s.UniversityEmail,
              CONCAT(s.FirstName, ' ', s.LastName) AS Name,
              u.UniversityName,
              COUNT(r.ReviewID)       AS NumReviews,
              ROUND(AVG(r.Rating), 2) AS AvgRating,
              SUM(r.Rating = 5)       AS FiveStar,
              (SELECT COUNT(*) FROM Listing l
                WHERE l.SellerEmail = s.UniversityEmail AND l.Status = 'Active') AS ActiveListings
         FROM Review r
         JOIN Student s    ON s.UniversityEmail = r.RevieweeEmail
         JOIN University u ON u.EmailDomain = s.EmailDomain
        ${uniFilter}
        GROUP BY s.UniversityEmail, s.FirstName, s.LastName, u.UniversityName
       HAVING COUNT(r.ReviewID) >= ?
        ORDER BY AvgRating DESC, NumReviews DESC
        LIMIT ?`,
      params
    );
    res.json(rows);
  } catch (err) { next(err); }
});

// F7. GET /api/stats/categories  - every category, including empty ones
router.get('/categories', async (req, res, next) => {
  try {
    const [rows] = await pool.query(
      `SELECT c.CategoryName,
              COUNT(l.ListingID)                                  AS TotalListings,
              SUM(l.Status = 'Active')                            AS Active,
              SUM(l.Status = 'Sold')                              AS Sold,
              ROUND(AVG(CASE WHEN l.Status = 'Active' THEN l.Price END), 2) AS AvgActivePrice,
              ROUND(100 * SUM(l.Status = 'Sold') / NULLIF(COUNT(l.ListingID), 0), 1) AS SellThroughPct
         FROM Category c
         LEFT JOIN Listing l ON l.CategoryName = c.CategoryName
        GROUP BY c.CategoryName
        ORDER BY TotalListings DESC, c.CategoryName`
    );
    res.json(rows);
  } catch (err) { next(err); }
});

// GET /api/stats/student/:email  - one student's listings, purchases and rating
router.get('/student/:email', async (req, res, next) => {
  try {
    const email = v.requireEmail(req.params.email, 'Email');
    const [[student]] = await pool.query(
      `SELECT s.UniversityEmail, CONCAT(s.FirstName, ' ', s.LastName) AS Name, s.DateJoined,
              s.AccountStatus, u.UniversityName,
              (SELECT ROUND(AVG(Rating), 2) FROM Review WHERE RevieweeEmail = s.UniversityEmail) AS AvgRating,
              (SELECT COUNT(*) FROM Review WHERE RevieweeEmail = s.UniversityEmail) AS NumReviews
         FROM Student s JOIN University u ON u.EmailDomain = s.EmailDomain
        WHERE s.UniversityEmail = ?`, [email]);
    if (!student) throw v.httpError(404, `No student with email ${email}.`);
    const [listings] = await pool.query(
      `SELECT ListingID, Title, Price, Status, DatePosted, CategoryName,
              (SELECT MIN(PhotoURL) FROM ListingPhoto ph WHERE ph.ListingID = Listing.ListingID) AS Photo
         FROM Listing
        WHERE SellerEmail = ? ORDER BY DatePosted DESC LIMIT 20`, [email]);
    const [purchases] = await pool.query(
      `SELECT p.PurchaseID, p.ListingID, l.Title, p.AgreedPrice, p.TransactionStatus, p.CompletedAt
         FROM Purchase p JOIN Listing l ON l.ListingID = p.ListingID
        WHERE p.BuyerEmail = ? ORDER BY p.PurchaseID DESC LIMIT 20`, [email]);
    res.json({ ...student, listings, purchases });
  } catch (err) { next(err); }
});

module.exports = router;
