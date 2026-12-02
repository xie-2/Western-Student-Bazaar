// Chat with the seller: one conversation per (listing, buyer, seller), stored
// in the Message table. The inbox groups messages into conversations, the
// thread view lists one conversation, and sending a message is an INSERT.
const express = require('express');
const pool = require('../db');
const v = require('./validate');

const router = express.Router();

const FIRST_PHOTO = '(SELECT MIN(ph.PhotoURL) FROM ListingPhoto ph WHERE ph.ListingID = l.ListingID)';

// GET /api/messages/inbox?email=...
// GROUP BY listing and the other person gives one row per conversation, with
// its latest time and unread count; subqueries add the last message's text.
router.get('/inbox', async (req, res, next) => {
  try {
    const email = v.requireEmail(req.query.email, 'Your email');
    const [rows] = await pool.query(
      `SELECT c.ListingID, c.OtherEmail, c.LastAt, c.Unread,
              CONCAT(o.FirstName, ' ', o.LastName) AS OtherName,
              l.Title, l.Price, l.Status, l.SellerEmail, l.CategoryName, ${FIRST_PHOTO} AS Photo,
              (SELECT x.MessageText FROM Message x
                WHERE x.ListingID = c.ListingID
                  AND ((x.SenderEmail = ? AND x.RecipientEmail = c.OtherEmail)
                    OR (x.SenderEmail = c.OtherEmail AND x.RecipientEmail = ?))
                ORDER BY x.SentAt DESC, x.MessageID DESC LIMIT 1) AS LastText,
              (SELECT x.SenderEmail FROM Message x
                WHERE x.ListingID = c.ListingID
                  AND ((x.SenderEmail = ? AND x.RecipientEmail = c.OtherEmail)
                    OR (x.SenderEmail = c.OtherEmail AND x.RecipientEmail = ?))
                ORDER BY x.SentAt DESC, x.MessageID DESC LIMIT 1) AS LastSender
         FROM (SELECT m.ListingID,
                      IF(m.SenderEmail = ?, m.RecipientEmail, m.SenderEmail) AS OtherEmail,
                      MAX(m.SentAt) AS LastAt,
                      SUM(m.RecipientEmail = ? AND m.ReadStatus = 0) AS Unread
                 FROM Message m
                WHERE m.SenderEmail = ? OR m.RecipientEmail = ?
                GROUP BY m.ListingID, OtherEmail) c
         JOIN Listing l ON l.ListingID = c.ListingID
         JOIN Student o ON o.UniversityEmail = c.OtherEmail
        ORDER BY c.LastAt DESC
        LIMIT 100`,
      [email, email, email, email, email, email, email, email]
    );
    const unread = rows.reduce((sum, r) => sum + Number(r.Unread || 0), 0);
    res.json({ unread, conversations: rows });
  } catch (err) { next(err); }
});

// GET /api/messages/unread?email=...  (for the badge on the Messages button)
router.get('/unread', async (req, res, next) => {
  try {
    const email = v.requireEmail(req.query.email, 'Your email');
    const [[row]] = await pool.query(
      'SELECT COUNT(*) AS unread FROM Message WHERE RecipientEmail = ? AND ReadStatus = 0', [email]);
    res.json(row);
  } catch (err) { next(err); }
});

// GET /api/messages/thread?email=...&listingId=...&with=...
// "with" is optional for a buyer: the other person defaults to the seller.
router.get('/thread', async (req, res, next) => {
  try {
    const email = v.requireEmail(req.query.email, 'Your email');
    const listingId = v.requireNumber(req.query.listingId, 'Listing ID', { min: 1, integer: true });
    const [[listing]] = await pool.query(
      `SELECT l.ListingID, l.Title, l.Price, l.Status, l.SellerEmail, l.CategoryName, ${FIRST_PHOTO} AS Photo
         FROM Listing l WHERE l.ListingID = ?`, [listingId]);
    if (!listing) throw v.httpError(404, `Listing ${listingId} does not exist.`);

    const other = req.query.with ? v.requireEmail(req.query.with, 'Other person') : listing.SellerEmail.toLowerCase();
    if (other === email) throw v.httpError(400, 'This is your own listing: open a conversation from your inbox to reply to a buyer.');

    const [[person]] = await pool.query(
      `SELECT s.UniversityEmail, CONCAT(s.FirstName, ' ', s.LastName) AS Name, u.UniversityName
         FROM Student s JOIN University u ON u.EmailDomain = s.EmailDomain
        WHERE s.UniversityEmail = ?`, [other]);
    if (!person) throw v.httpError(404, `No student with email ${other}.`);

    const [messages] = await pool.query(
      `SELECT MessageID, MessageText, SentAt, SenderEmail, ReadStatus
         FROM Message
        WHERE ListingID = ?
          AND ((SenderEmail = ? AND RecipientEmail = ?) OR (SenderEmail = ? AND RecipientEmail = ?))
        ORDER BY SentAt, MessageID`,
      [listingId, email, other, other, email]
    );
    res.json({ listing, other: person, messages });
  } catch (err) { next(err); }
});

// POST /api/messages/read  { email, listingId, with }  - mark a conversation as read
router.post('/read', async (req, res, next) => {
  try {
    const b = req.body || {};
    const email = v.requireEmail(b.email, 'Your email');
    const other = v.requireEmail(b.with, 'Other person');
    const listingId = v.requireNumber(b.listingId, 'Listing ID', { min: 1, integer: true });
    const [result] = await pool.query(
      `UPDATE Message SET ReadStatus = 1
        WHERE RecipientEmail = ? AND SenderEmail = ? AND ListingID = ? AND ReadStatus = 0`,
      [email, other, listingId]);
    res.json({ marked: result.affectedRows });
  } catch (err) { next(err); }
});

// POST /api/messages  { senderEmail, listingId, text, recipientEmail? }
// A buyer always writes to the seller. The seller can only reply to someone
// who has already written to them about this listing.
router.post('/', async (req, res, next) => {
  try {
    const b = req.body || {};
    const sender = v.requireEmail(b.senderEmail, 'Your email');
    const listingId = v.requireNumber(b.listingId, 'Listing ID', { min: 1, integer: true });
    const text = v.requireText(b.text, 'Message', 1000);

    const [[listing]] = await pool.query('SELECT SellerEmail, Status FROM Listing WHERE ListingID = ?', [listingId]);
    if (!listing) throw v.httpError(404, `Listing ${listingId} does not exist.`);
    const seller = listing.SellerEmail.toLowerCase();

    const [[me]] = await pool.query('SELECT AccountStatus FROM Student WHERE UniversityEmail = ?', [sender]);
    if (!me) throw v.httpError(400, `No student with email ${sender}.`);
    if (me.AccountStatus !== 'Active') throw v.httpError(400, `The account ${sender} is ${me.AccountStatus.toLowerCase()} and cannot send messages.`);

    let recipient;
    if (sender === seller) {
      recipient = v.requireEmail(b.recipientEmail, 'Recipient');
      const [[prior]] = await pool.query(
        'SELECT COUNT(*) AS n FROM Message WHERE ListingID = ? AND SenderEmail = ? AND RecipientEmail = ?',
        [listingId, recipient, sender]);
      if (!prior.n) throw v.httpError(403, 'As the seller you can only reply to students who have messaged you about this listing.');
    } else {
      recipient = seller;
      if (listing.Status === 'Removed') throw v.httpError(409, 'This listing has been removed, so the seller cannot be messaged about it.');
    }

    const [result] = await pool.query(
      'INSERT INTO Message (MessageText, SenderEmail, RecipientEmail, ListingID) VALUES (?, ?, ?, ?)',
      [text, sender, recipient, listingId]);
    const [[msg]] = await pool.query(
      'SELECT MessageID, MessageText, SentAt, SenderEmail, ReadStatus FROM Message WHERE MessageID = ?', [result.insertId]);
    res.status(201).json({ message: 'Message sent.', sent: msg, recipientEmail: recipient });
  } catch (err) { next(err); }
});

module.exports = router;
