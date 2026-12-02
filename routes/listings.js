// Listings: F1 search & filter, F2 post a listing, F3 update or remove a listing,
// plus the detail view that the other features use to show their results.
const express = require('express');
const pool = require('../db');
const v = require('./validate');
const { requireLogin } = require('./auth');

const router = express.Router();

const TYPES = ['Item', 'Service', 'Housing'];
const CONDITIONS = ['New', 'Like New', 'Good', 'Fair', 'Poor'];
const SORTS = {
  newest: 'l.DatePosted DESC',
  price_asc: 'l.Price ASC, l.DatePosted DESC',
  price_desc: 'l.Price DESC, l.DatePosted DESC',
  popular: 'Saves DESC, l.DatePosted DESC'
};

// Which subtype table a listing is in (used by search and detail)
const TYPE_CASE = `CASE WHEN i.ListingID  IS NOT NULL THEN 'Item'
                        WHEN sv.ListingID IS NOT NULL THEN 'Service'
                        WHEN h.ListingID  IS NOT NULL THEN 'Housing' END`;

// ---------------------------------------------------------------------------
// F1. GET /api/listings  - search with filters
// Joins Listing, Student and the three subtype tables; correlated subqueries
// add the number of saves and the seller's average rating to every row.
// ---------------------------------------------------------------------------
router.get('/', async (req, res, next) => {
  try {
    const where = [];
    const params = [];
    const { keyword, category, type, status = 'Active', sort = 'newest' } = req.query;

    if (keyword && keyword.trim()) {
      where.push('(l.Title LIKE ? OR l.Description LIKE ?)');
      params.push(`%${keyword.trim()}%`, `%${keyword.trim()}%`);
    }
    if (category) { where.push('l.CategoryName = ?'); params.push(category); }
    if (type) {
      v.requireOneOf(type, 'Type', TYPES);
      where.push({ Item: 'i.ListingID IS NOT NULL', Service: 'sv.ListingID IS NOT NULL', Housing: 'h.ListingID IS NOT NULL' }[type]);
    }
    if (status !== 'Any') {
      v.requireOneOf(status, 'Status', ['Active', 'Reserved', 'Sold', 'Removed']);
      where.push('l.Status = ?'); params.push(status);
    }
    if (req.query.minPrice) { where.push('l.Price >= ?'); params.push(v.requireNumber(req.query.minPrice, 'Min price', { min: 0 })); }
    if (req.query.maxPrice) { where.push('l.Price <= ?'); params.push(v.requireNumber(req.query.maxPrice, 'Max price', { min: 0 })); }
    if (req.query.university) { where.push('s.EmailDomain = ?'); params.push(req.query.university); }
    const orderBy = SORTS[sort] || SORTS.newest;

    const [rows] = await pool.query(
      `SELECT l.ListingID, l.Title, l.Price, l.Status, l.DatePosted, l.CategoryName,
              ${TYPE_CASE} AS ListingType,
              CONCAT(s.FirstName, ' ', s.LastName) AS SellerName,
              s.UniversityEmail AS SellerEmail,
              u.UniversityName,
              (SELECT MIN(ph.PhotoURL) FROM ListingPhoto ph WHERE ph.ListingID = l.ListingID) AS Photo,
              (SELECT COUNT(*) FROM Favourite f WHERE f.ListingID = l.ListingID) AS Saves,
              (SELECT ROUND(AVG(r.Rating), 2) FROM Review r
                WHERE r.RevieweeEmail = l.SellerEmail) AS SellerRating
         FROM Listing l
         JOIN Student s         ON s.UniversityEmail = l.SellerEmail
         JOIN University u      ON u.EmailDomain = s.EmailDomain
         LEFT JOIN ItemListing i     ON i.ListingID = l.ListingID
         LEFT JOIN ServiceListing sv ON sv.ListingID = l.ListingID
         LEFT JOIN HousingListing h  ON h.ListingID = l.ListingID
        ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
        ORDER BY ${orderBy}
        LIMIT 50`,
      params
    );
    res.json(rows);
  } catch (err) { next(err); }
});

// ---------------------------------------------------------------------------
// GET /api/listings/:id  - full detail (used to confirm F2, F3, F4 and F5)
// ---------------------------------------------------------------------------
router.get('/:id', async (req, res, next) => {
  try {
    const id = v.requireNumber(req.params.id, 'Listing ID', { min: 1, integer: true });
    const [[listing]] = await pool.query(
      `SELECT l.*, ${TYPE_CASE} AS ListingType,
              CONCAT(s.FirstName, ' ', s.LastName) AS SellerName,
              u.UniversityName, s.DateJoined AS SellerJoined,
              i.ItemCondition, i.Brand,
              sv.RateType, sv.Availability,
              h.Address, h.LeaseStart, h.LeaseEnd, h.NumBedrooms,
              (SELECT COUNT(*) FROM Favourite f WHERE f.ListingID = l.ListingID) AS Saves,
              (SELECT ROUND(AVG(r.Rating), 2) FROM Review r WHERE r.RevieweeEmail = l.SellerEmail) AS SellerRating,
              (SELECT COUNT(*) FROM Review r WHERE r.RevieweeEmail = l.SellerEmail) AS SellerReviews
         FROM Listing l
         JOIN Student s    ON s.UniversityEmail = l.SellerEmail
         JOIN University u ON u.EmailDomain = s.EmailDomain
         LEFT JOIN ItemListing i     ON i.ListingID = l.ListingID
         LEFT JOIN ServiceListing sv ON sv.ListingID = l.ListingID
         LEFT JOIN HousingListing h  ON h.ListingID = l.ListingID
        WHERE l.ListingID = ?`,
      [id]
    );
    if (!listing) throw v.httpError(404, `Listing ${id} does not exist.`);

    const [photos] = await pool.query('SELECT PhotoURL FROM ListingPhoto WHERE ListingID = ? ORDER BY PhotoURL', [id]);
    const [[purchase]] = await pool.query(
      `SELECT p.PurchaseID, p.AgreedPrice, p.TransactionStatus, p.CompletedAt, p.BuyerEmail,
              CONCAT(b.FirstName, ' ', b.LastName) AS BuyerName
         FROM Purchase p JOIN Student b ON b.UniversityEmail = p.BuyerEmail
        WHERE p.ListingID = ?`,
      [id]
    );
    const [reviews] = purchase
      ? await pool.query(
          `SELECT ReviewID, Rating, Comment, DateSubmitted, ReviewerEmail, RevieweeEmail
             FROM Review WHERE PurchaseID = ? ORDER BY ReviewID`, [purchase.PurchaseID])
      : [[]];

    res.json({ ...listing, photos: photos.map((p) => p.PhotoURL), purchase: purchase || null, reviews });
  } catch (err) { next(err); }
});

// ---------------------------------------------------------------------------
// F2. POST /api/listings  - post a new listing
// One transaction inserts the Listing row, its subtype row and any photos,
// so a listing never exists without its type ({Mandatory, Or} rule).
// ---------------------------------------------------------------------------
router.post('/', requireLogin, async (req, res, next) => {
  const b = req.body || {};
  let conn;
  try {
    const type = v.requireOneOf(b.type, 'Listing type', TYPES);
    const sellerEmail = req.session.email;   // the signed-in student is the seller
    const title = v.requireText(b.title, 'Title', 120);
    const description = v.optionalText(b.description, 'Description', 2000);
    const price = v.requireNumber(b.price, 'Price', { min: 0, max: 999999 });
    const category = type === 'Housing' ? 'Housing'
                   : type === 'Service' ? 'Services'
                   : v.requireText(b.category, 'Category', 50);
    if (type === 'Item' && ['Housing', 'Services'].includes(category)) {
      throw v.httpError(400, 'Items must use an item category, not Housing or Services.');
    }
    const photos = Array.isArray(b.photos) ? b.photos.map((p) => String(p).trim()).filter(Boolean) : [];
    if (photos.some((p) => !/^https?:\/\/\S+$/.test(p) || p.length > 255)) {
      throw v.httpError(400, 'Each photo must be a URL starting with http:// or https://.');
    }

    // Subtype-specific fields
    let subtypeSql, subtypeParams;
    if (type === 'Item') {
      const cond = v.requireOneOf(b.itemCondition, 'Condition', CONDITIONS);
      subtypeSql = 'INSERT INTO ItemListing (ListingID, ItemCondition, Brand) VALUES (?, ?, ?)';
      subtypeParams = [cond, v.optionalText(b.brand, 'Brand', 60)];
    } else if (type === 'Service') {
      const rate = v.requireOneOf(b.rateType, 'Rate type', ['Hourly', 'Flat']);
      subtypeSql = 'INSERT INTO ServiceListing (ListingID, RateType, Availability) VALUES (?, ?, ?)';
      subtypeParams = [rate, v.optionalText(b.availability, 'Availability', 100)];
    } else {
      const start = v.requireDate(b.leaseStart, 'Lease start');
      const end = v.requireDate(b.leaseEnd, 'Lease end');
      if (end <= start) throw v.httpError(400, 'Lease end must be after lease start.');
      subtypeSql = 'INSERT INTO HousingListing (ListingID, Address, LeaseStart, LeaseEnd, NumBedrooms) VALUES (?, ?, ?, ?, ?)';
      subtypeParams = [v.requireText(b.address, 'Address', 200), start, end,
                       v.requireNumber(b.numBedrooms, 'Bedrooms', { min: 1, max: 20, integer: true })];
    }

    conn = await pool.getConnection();
    const [[seller]] = await conn.query('SELECT AccountStatus FROM Student WHERE UniversityEmail = ?', [sellerEmail]);
    if (!seller) throw v.httpError(400, `No student with email ${sellerEmail}.`);
    if (seller.AccountStatus !== 'Active') throw v.httpError(400, `The account ${sellerEmail} is ${seller.AccountStatus.toLowerCase()} and cannot post listings.`);

    await conn.beginTransaction();
    const [result] = await conn.query(
      `INSERT INTO Listing (Title, Description, Price, SellerEmail, CategoryName)
       VALUES (?, ?, ?, ?, ?)`,
      [title, description, price, sellerEmail, category]
    );
    const listingId = result.insertId;
    await conn.query(subtypeSql, [listingId, ...subtypeParams]);
    for (const url of photos) {
      await conn.query('INSERT INTO ListingPhoto (ListingID, PhotoURL) VALUES (?, ?)', [listingId, url]);
    }
    await conn.commit();
    res.status(201).json({ message: `Listing ${listingId} posted.`, listingId });
  } catch (err) {
    if (conn) await conn.rollback().catch(() => {});
    next(err);
  } finally {
    if (conn) conn.release();
  }
});

// ---------------------------------------------------------------------------
// F3. PATCH /api/listings/:id  - the signed-in seller changes the title/price, or
// removes the listing (Status 'Removed') or puts it back up ('Active').
// Only the listing's own seller may do this, and Reserved or Sold listings
// cannot be edited because a purchase depends on them.
// ---------------------------------------------------------------------------
router.patch('/:id', requireLogin, async (req, res, next) => {
  try {
    const id = v.requireNumber(req.params.id, 'Listing ID', { min: 1, integer: true });
    const b = req.body || {};
    const sellerEmail = req.session.email;

    const [[listing]] = await pool.query('SELECT SellerEmail, Status FROM Listing WHERE ListingID = ?', [id]);
    if (!listing) throw v.httpError(404, `Listing ${id} does not exist.`);
    if (listing.SellerEmail.toLowerCase() !== sellerEmail) {
      throw v.httpError(403, 'Only the seller who posted this listing can change it.');
    }
    if (['Reserved', 'Sold'].includes(listing.Status)) {
      throw v.httpError(409, `Listing ${id} is ${listing.Status.toLowerCase()} and can no longer be edited.`);
    }

    const sets = [];
    const params = [];
    if (b.title !== undefined && String(b.title).trim() !== '') { sets.push('Title = ?'); params.push(v.requireText(b.title, 'Title', 120)); }
    if (b.price !== undefined && b.price !== '') { sets.push('Price = ?'); params.push(v.requireNumber(b.price, 'Price', { min: 0, max: 999999 })); }
    if (b.status) { sets.push('Status = ?'); params.push(v.requireOneOf(b.status, 'Status', ['Active', 'Removed'])); }
    if (!sets.length) throw v.httpError(400, 'Nothing to change: enter a new title, price or status.');

    const [result] = await pool.query(`UPDATE Listing SET ${sets.join(', ')} WHERE ListingID = ?`, [...params, id]);
    res.json({ message: `Listing ${id} updated (${result.changedRows} row changed).`, listingId: id });
  } catch (err) { next(err); }
});

module.exports = router;
