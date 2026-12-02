// Small input-validation helpers shared by the routes.
// Every route validates on the server too, even though the forms also check:
// a request can always be sent without going through the page.

function httpError(status, message) {
  const err = new Error(message);
  err.status = status;
  err.expose = true;
  return err;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function requireText(value, field, max = 255) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) throw httpError(400, `${field} is required.`);
  if (text.length > max) throw httpError(400, `${field} must be at most ${max} characters.`);
  return text;
}

function optionalText(value, field, max = 255) {
  if (value === undefined || value === null || String(value).trim() === '') return null;
  return requireText(String(value), field, max);
}

function requireEmail(value, field = 'Email') {
  const email = requireText(value, field, 150).toLowerCase();
  if (!EMAIL_RE.test(email)) throw httpError(400, `${field} is not a valid email address.`);
  return email;
}

function requireNumber(value, field, { min = -Infinity, max = Infinity, integer = false } = {}) {
  const n = Number(value);
  if (value === '' || value === null || value === undefined || Number.isNaN(n)) {
    throw httpError(400, `${field} must be a number.`);
  }
  if (integer && !Number.isInteger(n)) throw httpError(400, `${field} must be a whole number.`);
  if (n < min || n > max) throw httpError(400, `${field} must be between ${min} and ${max}.`);
  return n;
}

function requireOneOf(value, field, allowed) {
  if (!allowed.includes(value)) throw httpError(400, `${field} must be one of: ${allowed.join(', ')}.`);
  return value;
}

function requireDate(value, field) {
  const text = requireText(value, field, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || Number.isNaN(Date.parse(text))) {
    throw httpError(400, `${field} must be a date (YYYY-MM-DD).`);
  }
  return text;
}

module.exports = {
  httpError, requireText, optionalText, requireEmail, requireNumber, requireOneOf, requireDate
};
