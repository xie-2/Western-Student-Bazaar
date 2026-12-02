# Western Student Bazaar: Web Interface

AISE 3309 Assignment 4, Group 10. A Node.js / Express web app on top of the `western_bazaar` MySQL database from Assignment 3.

**Problem:** students at Western (and four partner universities) need one trusted place to buy, sell and rent within their campus community. The app lets them find listings, post their own, buy, review each other, and see who the trusted sellers are.

## Setup

1. Install Node.js 18 or newer (`node -v` to check).
2. In this folder, run `npm install`.
3. Copy `.env.example` to `.env` and enter your MySQL password and a `SESSION_SECRET`. Never submit `.env`.
   To email sign-in codes, also fill in the `SMTP_` settings; without them the code is printed in the terminal.
4. Make sure the `western_bazaar` database from Assignment 3 is loaded in MySQL.
5. Run `npm start` (or `node server.js`). The terminal should show
   `Connected to MySQL database "western_bazaar"` and `Server running on http://localhost:3000`.
6. Open http://localhost:3000 in a browser.

## Features

| # | Feature | SQL used | How to confirm it worked in the app |
| --- | --- | --- | --- |
| 1 | **Browse and search listings** by keyword, category, type, status, price range and university, sorted 4 ways | SELECT joining Listing, Student, University and the three subtype tables, with correlated subqueries for saves and seller rating (**interesting**) | Results table; click a row for full details |
| 2 | **Post a listing** (item, service or housing) | INSERT into Listing + its subtype table + ListingPhoto, in one transaction | "View listing" link in the success message |
| 3 | **Manage a listing**: change title or price, remove it or relist it (seller only) | UPDATE Listing | Load button and the detail panel show the new values |
| 4 | **Buy**: record a pending or completed purchase, complete it, or cancel it | INSERT / UPDATE / DELETE on Purchase; triggers set the listing to Reserved, Sold or Active | Listing detail shows the new status and the purchase |
| 5 | **Leave a review** for a completed purchase | INSERT into Review; reviewee worked out from the purchase; trigger re-checks | Student lookup shows the new rating |
| 6 | **Top-rated sellers** with a minimum review count and university filter | SELECT with JOIN, GROUP BY, HAVING, aggregates and a subquery (**interesting**) | Ranking table |
| 7 | **Category overview** including empty categories | LEFT JOIN with GROUP BY and conditional aggregates (**interesting**) | Table (Event Tickets shows 0) |
| + | Student lookup | Several SELECTs | Used to confirm reviews and purchases |
| + | **Chat with the seller**: message from a listing, Messenger-style chat window, inbox with Buying/Selling filters and unread counts | INSERT into Message; inbox uses GROUP BY on (listing, other student) with subqueries for the last message; UPDATE marks messages read | Chat window shows the new bubble; the other student's inbox shows it as unread |

## Signing in

Students sign in with their Western email (`@uwo.ca`; other domains can be allowed with `ALLOWED_EMAIL_DOMAINS` in `.env`):

1. Press **Sign in** at the top right and enter your email. The server checks that an active student has that address and emails a 6-digit code.
2. Type the code. It works once, for 10 minutes, with 5 tries; a new one can be requested once a minute.
3. A session cookie then identifies you. Posting, editing, buying, reviewing and messaging all use the signed-in student, never an email typed into a form, so nobody can act as someone else.

If `SMTP_HOST` is empty, the code is printed in the server terminal (`[sign-in] code for …`). That is how to demo with the sample students, whose inboxes are not real.

## Input validation and error handling

- **Browser:** required fields, email format, number ranges and lease dates are checked before sending. Bad fields are outlined in red with a message.
- **Server:** every route checks its input again (`routes/validate.js`), because a request can be sent without the page.
- **Database:** triggers and constraints have the final say. Their messages are shown to the user, for example "A student cannot buy their own listing." Duplicate keys, missing references and CHECK violations become readable messages in `server.js`.
- Buttons are disabled while a request is running, so a form cannot be submitted twice.

## Project structure

```
server.js           Express app, static files, error handler
db.js               MySQL connection pool (reads .env)
routes/
  auth.js           sign in with an emailed code, sessions, requireLogin
  validate.js       shared input checks
  meta.js           categories and student email suggestions
  listings.js       F1 search, F2 post, F3 update, listing detail
  purchases.js      F4 buy / complete / cancel
  reviews.js        F5 reviews
  stats.js          F6 top sellers, F7 category overview, student lookup
  messages.js       chat with the seller: inbox, thread, send, mark read
public/
  index.html        page layout and forms
  styles.css        styling
  app.js            front-end logic (fetch calls, rendering, validation)
.env.example        template for database settings
```

## Demo script (input → action → result)

1. **Browse:** keyword `calculator`, max price `100`, Search. Click a row to open the detail panel.
0. **Sign in:** Sign in → a `@uwo.ca` student email → Send code → copy the code from the terminal → Sign in.
2. **Post:** type Housing, title, price 650, address, lease dates, 2 bedrooms → Post. Click "View listing".
3. **Manage:** enter the new listing ID → Load → new price 600 → Save. Then sign in as another student and try again to show the seller-only check.
4. **Buy:** the same listing while signed in as the seller (rejected by the trigger), then signed in as another student → Pending (listing becomes Reserved) → Mark completed (Sold).
5. **Review:** signed in as the buyer, the purchase ID, rating 5 → Submit → click the link to see the seller's rating change. Submit again to show the duplicate-review error.
6. **Top sellers:** minimum reviews 3 → Show ranking.
7. **Categories:** open the tab; note Event Tickets with 0 listings.
8. **Chat:** sign in as a buyer, open a listing, press Message and send "Is this still available?". Sign in as the seller in a private window (each window has its own session): the inbox badge shows 1 unread; open the conversation and reply.
