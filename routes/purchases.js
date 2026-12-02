// F4. Buying: record a purchase, complete a pending one, or cancel it.
// The database triggers do the bookkeeping: they block buying your own or an
// unavailable listing, and set Listing.Status to Reserved / Sold / Active.
const express = require('express');
const pool = require('../db');
const v = require('./validate');
const { requireLogin } = require('./auth');

const router = express.Router();

// POST /api/purchases  { listingId, agreedPrice, status: 'Pending'|'Completed' }
// The buyer is the signed-in student.
router.post('/', requireLogin, async (req, res, next) => {
  try {
    const b = req.body || {};
    const listingId = v.requireNumber(b.listingId, 'Listing ID', { min: 1, integer: true });
    const buyerEmail = req.session.email;
    const agreedPrice = v.requireNumber(b.agreedPrice, 'Agreed price', { min: 0, max: 999999 });
    const status = v.requireOneOf(b.status || 'Pending', 'Status', ['Pending', 'Completed']);

    const [[listing]] = await pool.query('SELECT Status FROM Listing WHERE ListingID = ?', [listingId]);
    if (!listing) throw v.httpError(404, `Listing ${listingId} does not exist.`);
    if (listing.Status === 'Reserved') throw v.httpError(409, `Listing ${listingId} already has a pending purchase.`);

    const [[buyer]] = await pool.query('SELECT AccountStatus FROM Student WHERE UniversityEmail = ?', [buyerEmail]);
    if (!buyer) throw v.httpError(400, `No student with email ${buyerEmail}.`);
    if (buyer.AccountStatus !== 'Active') throw v.httpError(400, `The account ${buyerEmail} is ${buyer.AccountStatus.toLowerCase()} and cannot buy.`);

    const [result] = await pool.query(
      `INSERT INTO Purchase (AgreedPrice, TransactionStatus, CompletedAt, ListingID, BuyerEmail)
       VALUES (?, ?, ${status === 'Completed' ? 'NOW()' : 'NULL'}, ?, ?)`,
      [agreedPrice, status, listingId, buyerEmail]
    );
    res.status(201).json({
      message: `Purchase ${result.insertId} recorded as ${status}. Listing ${listingId} is now ${status === 'Completed' ? 'Sold' : 'Reserved'}.`,
      purchaseId: result.insertId, listingId
    });
  } catch (err) { next(err); }
});

// Only the buyer or the seller of a purchase may complete or cancel it
async function requireParty(id, email) {
  const [[p]] = await pool.query(
    `SELECT p.BuyerEmail, l.SellerEmail FROM Purchase p JOIN Listing l ON l.ListingID = p.ListingID
      WHERE p.PurchaseID = ?`, [id]);
  if (!p) throw v.httpError(404, `Purchase ${id} does not exist.`);
  if (![p.BuyerEmail.toLowerCase(), p.SellerEmail.toLowerCase()].includes(email)) {
    throw v.httpError(403, 'Only the buyer or the seller can change this purchase.');
  }
}

// PATCH /api/purchases/:id/complete  - the deal went through
router.patch('/:id/complete', requireLogin, async (req, res, next) => {
  try {
    const id = v.requireNumber(req.params.id, 'Purchase ID', { min: 1, integer: true });
    await requireParty(id, req.session.email);
    const [result] = await pool.query(
      `UPDATE Purchase SET TransactionStatus = 'Completed', CompletedAt = NOW()
        WHERE PurchaseID = ? AND TransactionStatus = 'Pending'`, [id]);
    if (!result.affectedRows) throw v.httpError(404, `Purchase ${id} does not exist or is already completed.`);
    res.json({ message: `Purchase ${id} completed. The listing is now Sold.` });
  } catch (err) { next(err); }
});

// DELETE /api/purchases/:id  - a pending deal fell through (listing goes back to Active)
router.delete('/:id', requireLogin, async (req, res, next) => {
  try {
    const id = v.requireNumber(req.params.id, 'Purchase ID', { min: 1, integer: true });
    await requireParty(id, req.session.email);
    const [result] = await pool.query(
      `DELETE FROM Purchase WHERE PurchaseID = ? AND TransactionStatus = 'Pending'`, [id]);
    if (!result.affectedRows) throw v.httpError(404, `Purchase ${id} does not exist or is already completed (completed sales cannot be cancelled).`);
    res.json({ message: `Pending purchase ${id} cancelled. The listing is Active again.` });
  } catch (err) { next(err); }
});

module.exports = router;
