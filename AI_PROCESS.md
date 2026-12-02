# Developer's reflection (draft, for the demo slide)

Edit this into your own words before the demo, and add the prompts you use
while testing on your own machine. The issues listed below really happened
during development.

## AI tools used

- Claude (Anthropic): generated the Express backend, the front end, input
  validation and the README from the assignment handout and our A3 schema.
- MySQL Workbench: used to check every generated SQL query against the real tables.

## Example prompts

1. "[attached the Assignment 4 handout] need to implement a web interface now"
   (Claude had our Assignment 3 schema, triggers and scripts from earlier in the conversation.)
2. _Add the prompts you used while testing, for example:_
   "I get `ER_NOT_SUPPORTED_AUTH_MODE` / an RSA public key error when server.js connects. Why, and how do I fix it?"
3. _e.g._ "The reviews table in the listing detail panel overflows. Make it fit."
4. _e.g._ "Add a check so a student cannot review a purchase twice, and show a clear message."

## Experience

- **Did the AI get it right the first time?** Mostly. The routes, SQL and
  pages ran on the first try because the AI already had our exact schema.
  It still needed fixes, all found by testing every feature, including error
  cases such as buying your own listing or reviewing twice.
- **How we verified the code:**
  - We ran each feature in the browser and checked the result in MySQL Workbench.
  - We deliberately triggered every database rule (triggers, UNIQUE keys,
    CHECK constraints) to make sure the app shows a readable error, not a crash.
- **Hardest bug:** the server would not connect at all. MySQL 8 logs users in
  with `caching_sha2_password`, and the current `mysql2` driver refuses to
  fetch the server's key over a non-TLS connection. The fix
  (`allowPublicKeyRetrieval`, only for localhost) is in `db.js`, with a
  comment explaining why it is safe there.
- **Other issues found:**
  - A Workbench export from macOS wrote lowercase table names inside the
    trigger code. This breaks a restore on Linux, where table names are
    case-sensitive.
  - The detail panel's reviews table overflowed its column.
  - Ratings showed as "5" instead of "5.00".
