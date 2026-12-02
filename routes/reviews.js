// F5. Leave a review after a completed purchase.
// The reviewee is worked out from the purchase: the buyer reviews the seller
// and the seller reviews the buyer. The review trigger double-checks this.
const express = require('express');
const pool = require('../db');
const v = require('./validate');
const { requireLogin } = require('./auth');

const router = express.Router();

// POST /api/reviews  { purchaseId, rating, comment }  (the reviewer is the signed-in student)
router.post('/', requireLogin, async (req, res, next) => {
  try {
    const b = req.body || {};
    const purchaseId = v.requireNumber(b.purchaseId, 'Purchase ID', { min: 1, integer: true });
    const reviewerEmail = req.session.email;
    const rating = v.requireNumber(b.rating, 'Rating', { min: 1, max: 5, integer: true });
    const comment = v.optionalText(b.comment, 'Comment', 500);

    const [[p]] = await pool.query(
      `SELECT p.TransactionStatus, p.BuyerEmail, l.SellerEmail, l.Title
         FROM Purchase p JOIN Listing l ON l.ListingID = p.ListingID
        WHERE p.PurchaseID = ?`, [purchaseId]);
    if (!p) throw v.httpError(404, `Purchase ${purchaseId} does not exist.`);
    if (p.TransactionStatus !== 'Completed') throw v.httpError(400, 'You can only review a completed purchase.');

    let revieweeEmail;
    if (reviewerEmail === p.BuyerEmail.toLowerCase()) revieweeEmail = p.SellerEmail;
    else if (reviewerEmail === p.SellerEmail.toLowerCase()) revieweeEmail = p.BuyerEmail;
    else throw v.httpError(403, 'Only the buyer or the seller of this purchase can review it.');

    const [result] = await pool.query(
      `INSERT INTO Review (Rating, Comment, PurchaseID, ReviewerEmail, RevieweeEmail)
       VALUES (?, ?, ?, ?, ?)`,
      [rating, comment, purchaseId, reviewerEmail, revieweeEmail]
    );
    res.status(201).json({
      message: `Review ${result.insertId} saved: ${rating}/5 for ${revieweeEmail} ("${p.Title}").`,
      reviewId: result.insertId, revieweeEmail
    });
  } catch (err) {
    // The UNIQUE (PurchaseID, ReviewerEmail) key stops a second review
    if (err.code === 'ER_DUP_ENTRY') return next(v.httpError(409, 'You have already reviewed this purchase.'));
    next(err);
  }
});

module.exports = router;
