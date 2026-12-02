// Western Student Bazaar - front end (plain JavaScript, no framework).
// A marketplace-style layout: a sidebar with search, navigation and filters,
// a grid of listing cards, a listing detail window, and a chat window for
// messaging the seller. Every view calls the JSON API in server.js and shows
// the result, or the error message the server sends back.

// ---------- helpers ----------------------------------------------------------
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
const money = (n) => (n === null || n === undefined ? '—' : `$${Number(n).toFixed(2)}`);
// Card price: whole dollars when there are no cents, "Free" for 0
const cardPrice = (n) => (Number(n) === 0 ? 'Free' : `CA$${Number(n).toLocaleString('en-CA', { minimumFractionDigits: Number(n) % 1 ? 2 : 0, maximumFractionDigits: 2 })}`);
const date = (s) => (s ? String(s).slice(0, 10) : '—');
const rating = (n) => (n === null || n === undefined ? '—' : Number(n).toFixed(2));
const badge = (s) => `<span class="badge ${esc(s)}">${esc(s)}</span>`;
const toDate = (s) => new Date(String(s).replace(' ', 'T'));

function ago(s) {
  if (!s) return '';
  const sec = Math.max(0, (Date.now() - toDate(s)) / 1000);
  const steps = [[60, 'second'], [60, 'minute'], [24, 'hour'], [7, 'day'], [4.35, 'week'], [12, 'month'], [Infinity, 'year']];
  let n = sec;
  for (const [size, unit] of steps) {
    if (n < size) { const v = Math.floor(n); return v <= 0 && unit === 'second' ? 'just now' : `${v} ${unit}${v === 1 ? '' : 's'} ago`; }
    n /= size;
  }
  return '';
}
// Short time for the inbox: 14:05 today, "Mon", or "Mar 3"
function shortTime(s) {
  const d = toDate(s), now = new Date();
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (now - d < 6 * 864e5) return d.toLocaleDateString([], { weekday: 'short' });
  return d.toLocaleDateString([], { month: 'short', day: 'numeric', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' });
}

async function api(method, url, body) {
  const res = await fetch(url, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && ME && !url.startsWith('/api/auth/')) { ME = null; renderMe(); } // session ended
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.add('hidden'), 3200);
}

function showResult(box, ok, html) {
  box.className = `result-box ${ok ? 'ok' : 'err'}`;
  box.innerHTML = html;
}

// Disable the submit button while a request runs, so it cannot be sent twice
async function busy(button, fn) {
  if (button) button.disabled = true;
  try { await fn(); } finally { if (button) button.disabled = false; }
}

function formData(form) {
  return Object.fromEntries(new FormData(form).entries());
}

// ---------- pictures ---------------------------------------------------------
// Listings without a photo (or whose photo fails to load) get a coloured tile
// with an icon for their category.
const CATS = {
  Clothing: ['👕', '#fde2e4'], Electronics: ['💻', '#dbeafe'], 'Event Tickets': ['🎟️', '#fef3c7'],
  Furniture: ['🛋️', '#e7e5e4'], Housing: ['🏠', '#dcfce7'], Other: ['📦', '#f3e8ff'],
  'School Supplies': ['✏️', '#fff7d6'], Services: ['🛠️', '#e0f2fe'], Textbooks: ['📚', '#ffe4d6']
};
const catIcon = (c) => (CATS[c] || CATS.Other)[0];
const placeholder = (c) => `<div class="ph" style="background:${(CATS[c] || CATS.Other)[1]}">${catIcon(c)}</div>`;
const picture = (url, cat) => (url
  ? `<img src="${esc(url)}" alt="" loading="lazy" data-cat="${esc(cat || 'Other')}">`
  : placeholder(cat));
// Swap any broken listing image for its placeholder
document.addEventListener('error', (e) => {
  const img = e.target;
  if (img.tagName === 'IMG' && img.dataset.cat) img.outerHTML = placeholder(img.dataset.cat);
}, true);

function initials(name) {
  return String(name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('') || '?';
}
function avatarColor(seed) {
  let h = 0;
  for (const ch of String(seed)) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return `hsl(${h} 45% 52%)`;
}
const avatar = (name, seed, cls = '') =>
  `<span class="avatar ${cls}" style="background:${avatarColor(seed || name)}">${esc(initials(name))}</span>`;

// ---------- client-side validation ------------------------------------------
// Checks the visible fields of a form before anything is sent to the server.
// The server repeats every check, so this is only for quick feedback.
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function validate(form) {
  $$('.field-error', form).forEach((e) => e.remove());
  $$('.invalid', form).forEach((e) => e.classList.remove('invalid'));
  let firstBad = null;
  for (const el of $$('input, select, textarea', form)) {
    const label = el.closest('label');
    if (!label || label.classList.contains('hidden') || el.type === 'radio') continue;
    const value = el.value.trim();
    let msg = '';
    if (el.required && !value) msg = 'Required';
    else if (value && el.type === 'email' && !EMAIL_RE.test(value)) msg = 'Enter a valid email';
    else if (value && el.type === 'number') {
      const n = Number(value);
      if (Number.isNaN(n)) msg = 'Enter a number';
      else if (el.min !== '' && n < Number(el.min)) msg = `Must be at least ${el.min}`;
      else if (el.max !== '' && n > Number(el.max)) msg = `Must be at most ${el.max}`;
      else if (el.step === '1' && !Number.isInteger(n)) msg = 'Enter a whole number';
    }
    if (msg) {
      el.classList.add('invalid');
      label.insertAdjacentHTML('beforeend', `<span class="field-error">${msg}</span>`);
      firstBad = firstBad || el;
    }
  }
  if (firstBad) firstBad.focus();
  return !firstBad;
}

// ---------- who you are: sign in with an emailed code ----------------------
// The server emails a 6-digit code; typing it back proves you own the address.
// The session cookie then tells the server who you are on every request, so
// the forms no longer ask for "your email".
let ME = null;        // { email, name }

function setMe(user) {
  ME = user && user.email ? { email: user.email.toLowerCase(), name: user.name } : null;
  renderMe();
}

function renderMe() {
  const av = $('#me-avatar');
  av.textContent = ME ? initials(ME.name) : '?';
  av.style.background = ME ? avatarColor(ME.email) : '';
  $('#me-label').textContent = ME ? ME.name : 'Sign in';
  $('#me-btn').title = ME ? `Signed in as ${ME.email}` : 'Sign in with your university email';
  refreshUnread();
  const active = $('.panel.active')?.id;
  if (active === 'inbox') loadInbox();
  if (active === 'manage') loadMyListings();
}

function requireMe() {
  if (ME) return true;
  toast('Sign in first with your university email.');
  openSignin();
  return false;
}

// The dialog has three steps: enter email, enter code, or (signed in) sign out
const signin = { email: '' };
function signinStep(id) {
  for (const s of ['signin-email', 'signin-code', 'signin-out']) $('#' + s).classList.toggle('hidden', s !== id);
  $('#signin-result').className = 'result-box';
  $('#signin-result').innerHTML = '';
  const first = $(`#${id} input, #${id} button`);
  if (first) setTimeout(() => first.focus(), 0);
}
function openSignin() {
  $('#signin').classList.remove('hidden');
  if (ME) {
    $('#signin-who').textContent = `${ME.name} (${ME.email})`;
    signinStep('signin-out');
  } else {
    signinStep('signin-email');
  }
}
function closeSignin() { $('#signin').classList.add('hidden'); }

async function sendCode(email, button) {
  await busy(button, async () => {
    try {
      const r = await api('POST', '/api/auth/request-code', { email });
      signin.email = email;
      signinStep('signin-code');
      $('#signin-code').code.value = '';
      $('#signin-sent').textContent = r.emailed
        ? `${r.message} It expires in 10 minutes.`
        : `${r.message} (Email is not set up on this server: the code is printed in the server terminal.)`;
    } catch (err) { showResult($('#signin-result'), false, esc(err.message)); }
  });
}

$('#me-btn').addEventListener('click', openSignin);
$('#signin-close').addEventListener('click', closeSignin);
$('#signin').addEventListener('click', (e) => { if (e.target.id === 'signin') closeSignin(); });

$('#signin-email').addEventListener('submit', (e) => {
  e.preventDefault();
  if (!validate(e.target)) return;
  sendCode(e.target.email.value.trim().toLowerCase(), e.submitter);
});
$('#signin-resend').addEventListener('click', (e) => sendCode(signin.email, e.target));
$('#signin-back').addEventListener('click', () => signinStep('signin-email'));

$('#signin-code').addEventListener('submit', (e) => {
  e.preventDefault();
  const code = e.target.code.value.replace(/\s/g, '');
  if (!/^\d{6}$/.test(code)) {
    showResult($('#signin-result'), false, 'Enter the 6-digit code from the email.');
    return;
  }
  busy(e.submitter, async () => {
    try {
      const user = await api('POST', '/api/auth/verify', { email: signin.email, code });
      setMe(user);
      closeSignin();
      toast(`Signed in as ${user.name}`);
    } catch (err) { showResult($('#signin-result'), false, esc(err.message)); }
  });
});

$('#signout-btn').addEventListener('click', (e) => {
  busy(e.target, async () => {
    try { await api('POST', '/api/auth/logout'); } catch { /* signed out anyway */ }
    closeChat();
    setMe(null);
    closeSignin();
    toast('Signed out');
  });
});

// ---------- navigation ---------------------------------------------------------
document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-nav]');
  if (!el) return;
  e.preventDefault();
  openTab(el.dataset.nav);
});

function openTab(name) {
  $$('.nav-item').forEach((t) => t.classList.toggle('active', t.dataset.nav === name));
  $$('.panel').forEach((p) => p.classList.toggle('active', p.id === name));
  $('#filters').classList.toggle('hidden', name !== 'browse');
  if (name === 'categories' && !$('#categories-results').innerHTML) loadCategoryStats();
  if (name === 'inbox') loadInbox();
  if (name === 'manage') loadMyListings();
  window.scrollTo(0, 0);
}

// ---------- start-up: connection status, categories, email autocomplete -------
async function init() {
  try {
    const h = await api('GET', '/api/health');
    $('#db-status').textContent = `Connected · ${h.db}`;
    $('#db-status').classList.add('ok');
  } catch {
    $('#db-status').textContent = 'Database offline';
    $('#db-status').classList.add('bad');
  }
  try {
    const cats = await api('GET', '/api/meta/categories');
    $$('.category-select').forEach((sel) => {
      const itemOnly = sel.classList.contains('item-categories');
      sel.insertAdjacentHTML('beforeend', cats
        .filter((c) => !itemOnly || !['Housing', 'Services', 'Event Tickets'].includes(c.CategoryName))
        .map((c) => `<option>${esc(c.CategoryName)}</option>`).join(''));
    });
    $('#category-nav').innerHTML = cats.map((c) => `
      <button class="cat-item" data-cat="${esc(c.CategoryName)}" title="${esc(c.CategoryDescription || '')}">
        <span class="ni">${catIcon(c.CategoryName)}</span>${esc(c.CategoryName)}</button>`).join('');
  } catch (e) { toast(e.message); }
  localStorage.removeItem('bazaar.me'); // left over from the old "sign in as" box
  try { setMe(await api('GET', '/api/auth/me')); } catch { setMe(null); }
  runSearch();
  setInterval(refreshUnread, 15000);
}

// Suggest student emails while typing in any email field
let lookupTimer;
document.addEventListener('input', (e) => {
  if (e.target.getAttribute('list') !== 'student-list') return;
  clearTimeout(lookupTimer);
  const q = e.target.value.trim();
  if (q.length < 2) return;
  lookupTimer = setTimeout(async () => {
    try {
      const rows = await api('GET', `/api/meta/students?q=${encodeURIComponent(q)}`);
      $('#student-list').innerHTML = rows
        .map((s) => `<option value="${esc(s.UniversityEmail)}">${esc(s.FirstName)} ${esc(s.LastName)}</option>`).join('');
    } catch { /* suggestions are optional */ }
  }, 200);
});

// ---------- F1. Browse / search ---------------------------------------------
// The filter fields live in the sidebar and belong to #search-form through
// their form="search-form" attribute. Changing any of them searches again.
const searchForm = $('#search-form');
searchForm.addEventListener('submit', (e) => { e.preventDefault(); runSearch(); });
searchForm.addEventListener('reset', () => setTimeout(() => {
  $('#category-filter').value = '';
  markCategory();
  runSearch();
}, 0));

let keywordTimer;
document.addEventListener('input', (e) => {
  if (e.target.form !== searchForm || e.target.name !== 'keyword') return;
  clearTimeout(keywordTimer);
  keywordTimer = setTimeout(runSearch, 350);
});
document.addEventListener('change', (e) => {
  if (e.target.form === searchForm && e.target.name !== 'keyword') runSearch();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.target.form === searchForm) {
    e.preventDefault();
    if (!$('#browse').classList.contains('active')) openTab('browse');
    runSearch();
  }
});

$('#category-nav').addEventListener('click', (e) => {
  const b = e.target.closest('[data-cat]');
  if (!b) return;
  const f = $('#category-filter');
  f.value = f.value === b.dataset.cat ? '' : b.dataset.cat;   // click again to clear
  markCategory();
  runSearch();
});
function markCategory() {
  $$('.cat-item').forEach((b) => b.classList.toggle('active', b.dataset.cat === $('#category-filter').value));
}

function listingCard(r) {
  const unavailable = r.Status && r.Status !== 'Active';
  const per = r.ListingType === 'Housing' ? ' / month' : '';
  return `
    <a class="card" href="#" data-open="${r.ListingID}">
      <div class="thumb">${picture(r.Photo, r.CategoryName)}${unavailable ? `<span class="ribbon">${esc(r.Status)}</span>` : ''}</div>
      <div class="price">${cardPrice(r.Price)}${per}</div>
      <div class="ctitle">${esc(r.Title)}</div>
      <div class="cloc">${esc(r.UniversityName || r.CategoryName || '')}</div>
    </a>`;
}

let searchSeq = 0;
async function runSearch() {
  const out = $('#search-results');
  const d = formData(searchForm);
  const params = new URLSearchParams(Object.entries(d).filter(([, v]) => v !== ''));
  const kw = (d.keyword || '').trim();
  $('#browse-title').textContent = kw ? `Results for “${kw}”` : d.category || "Today's picks";
  if (d.minPrice && d.maxPrice && Number(d.minPrice) > Number(d.maxPrice)) {
    out.innerHTML = '<div class="empty">Min price cannot be higher than max price.</div>';
    $('#browse-count').textContent = '';
    return;
  }
  if (!$('#browse').classList.contains('active')) openTab('browse');
  const seq = ++searchSeq;
  $('#browse-count').textContent = 'Searching…';
  try {
    const rows = await api('GET', `/api/listings?${params}`);
    if (seq !== searchSeq) return;           // a newer search has started
    $('#browse-count').textContent = rows.length === 50 ? 'Showing the first 50 matches' : `${rows.length} listing${rows.length === 1 ? '' : 's'}`;
    out.innerHTML = rows.length
      ? `<div class="grid">${rows.map(listingCard).join('')}</div>`
      : '<div class="empty">No listings match these filters.</div>';
  } catch (e) {
    $('#browse-count').textContent = '';
    out.innerHTML = `<div class="result-box err">${esc(e.message)}</div>`;
  }
}

// ---------- listing detail window --------------------------------------------
let current = null;   // the listing shown in the detail window

async function openDetail(id) {
  const body = $('#drawer-body');
  body.innerHTML = '<div class="media"></div><div class="info"><p class="meta">Loading…</p></div>';
  $('#drawer').classList.remove('hidden');
  try {
    const d = await api('GET', `/api/listings/${id}`);
    current = d;
    const isMine = ME && ME.email === d.SellerEmail.toLowerCase();
    const per = d.ListingType === 'Housing' ? ' / month' : d.RateType === 'Hourly' ? ' / hour' : '';

    const facts = {
      Item: `<dt>Condition</dt><dd>${esc(d.ItemCondition)}</dd><dt>Brand</dt><dd>${esc(d.Brand || '—')}</dd>`,
      Service: `<dt>Rate</dt><dd>${esc(d.RateType)}</dd><dt>Availability</dt><dd>${esc(d.Availability || '—')}</dd>`,
      Housing: `<dt>Address</dt><dd>${esc(d.Address)}</dd><dt>Lease</dt><dd>${date(d.LeaseStart)} to ${date(d.LeaseEnd)}</dd>
                <dt>Bedrooms</dt><dd>${d.NumBedrooms}</dd>`
    }[d.ListingType] || '';

    const p = d.purchase;
    const purchaseHtml = p ? `
      <h3>Sale record ${badge(p.TransactionStatus)}</h3>
      <dl class="facts">
        <dt>Purchase</dt><dd>#${p.PurchaseID}</dd>
        <dt>Buyer</dt><dd>${esc(p.BuyerName)} (${esc(p.BuyerEmail)})</dd>
        <dt>Agreed price</dt><dd>${money(p.AgreedPrice)}</dd>
        <dt>Completed</dt><dd>${esc(p.CompletedAt || '—')}</dd>
      </dl>
      ${p.TransactionStatus === 'Pending' ? `
        <div class="info-actions">
          <button class="primary" data-complete="${p.PurchaseID}">Mark completed</button>
          <button class="danger" data-cancel="${p.PurchaseID}">Cancel purchase</button>
        </div>` : ''}` : '';
    const reviewsHtml = d.reviews.length ? `
      <h3>Reviews for this sale</h3>
      <table class="detail-table"><thead><tr><th>Rating</th><th>By</th><th>Comment</th></tr></thead>
      <tbody>${d.reviews.map((r) => `<tr><td>${'★'.repeat(r.Rating)}</td>
        <td>${esc(r.ReviewerEmail)}</td><td>${esc(r.Comment || '')}</td></tr>`).join('')}</tbody></table>` : '';

    let msgBox;
    if (isMine) {
      msgBox = `<div class="msg-box"><h4>🏷️ This is your listing</h4>
        <p class="meta">Messages from buyers arrive in your inbox.</p>
        <button class="soft block" data-nav-close="inbox">Open inbox</button></div>`;
    } else if (d.Status === 'Removed') {
      msgBox = '';
    } else {
      msgBox = `<div class="msg-box"><h4>💬 Send seller a message</h4>
        <form id="seller-msg"><input name="text" value="Hi, is this still available?" maxlength="1000" aria-label="Message to seller">
        <button type="submit" class="primary">Send</button></form></div>`;
    }

    const photos = d.photos.length ? d.photos : [null];
    body.innerHTML = `
      <div class="media">
        <div class="media-main">${picture(photos[0], d.CategoryName)}</div>
        ${photos.length > 1 ? `<div class="media-dots">${photos.map((u, i) =>
          `<button class="${i ? '' : 'on'}" data-photo="${i}" aria-label="Photo ${i + 1}">${picture(u, d.CategoryName)}</button>`).join('')}</div>` : ''}
      </div>
      <div class="info">
        <h1>${esc(d.Title)}</h1>
        <div class="big-price">${cardPrice(d.Price)}${per} ${d.Status !== 'Active' ? badge(d.Status) : ''}</div>
        <div class="meta">Listed ${ago(d.DatePosted)} at ${esc(d.UniversityName)}</div>
        <div class="info-actions">
          ${isMine
            ? '<button class="soft" data-edit>✏️ Edit listing</button>'
            : `<button class="primary" data-message ${d.Status === 'Removed' ? 'disabled' : ''}>💬 Message</button>
               <button data-buy ${d.Status === 'Active' ? '' : 'disabled'}>🛍️ Buy</button>`}
        </div>

        <h3>Details</h3>
        <dl class="facts">
          <dt>Category</dt><dd>${catIcon(d.CategoryName)} ${esc(d.CategoryName)}</dd>
          <dt>Type</dt><dd>${esc(d.ListingType)}</dd>
          ${facts}
          <dt>Saved by</dt><dd>${d.Saves} student${d.Saves === 1 ? '' : 's'}</dd>
        </dl>
        ${d.Description ? `<p class="desc">${esc(d.Description)}</p>` : ''}

        <h3>Seller information</h3>
        <div class="seller-card">
          ${avatar(d.SellerName, d.SellerEmail.toLowerCase(), 'lg')}
          <div>
            <a href="#" data-student="${esc(d.SellerEmail)}">${esc(d.SellerName)}</a>
            <div class="meta">${d.SellerRating === null ? 'No ratings yet' : `★ ${rating(d.SellerRating)} · ${d.SellerReviews} review${d.SellerReviews === 1 ? '' : 's'}`}</div>
            <div class="meta">Joined in ${String(d.SellerJoined || '').slice(0, 4) || '—'}</div>
          </div>
        </div>
        ${msgBox}
        ${purchaseHtml}
        ${reviewsHtml}
        <p class="meta" style="margin-top:20px">Listing #${d.ListingID}</p>
      </div>`;
  } catch (e) {
    current = null;
    body.innerHTML = `<div class="media"></div><div class="info"><div class="result-box err">${esc(e.message)}</div></div>`;
  }
}

$('#drawer-close').addEventListener('click', closeDetail);
$('#drawer').addEventListener('click', (e) => { if (e.target.id === 'drawer') closeDetail(); });
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (!$('#signin').classList.contains('hidden')) closeSignin();
  else if (!$('#drawer').classList.contains('hidden')) closeDetail();
  else if (!$('#chat').classList.contains('hidden')) closeChat();
});
function closeDetail() { $('#drawer').classList.add('hidden'); }

// Buttons inside the detail window
$('#drawer-body').addEventListener('click', async (e) => {
  const t = e.target.closest('button');
  if (!t || !current) return;
  const d = current;

  if (t.dataset.photo !== undefined) {
    const url = d.photos[Number(t.dataset.photo)];
    $('.media-main', $('#drawer-body')).innerHTML = picture(url, d.CategoryName);
    $$('.media-dots button').forEach((b) => b.classList.toggle('on', b === t));
    return;
  }
  if ('message' in t.dataset) {
    if (requireMe()) openChat(d.ListingID);
    return;
  }
  if ('buy' in t.dataset) {
    closeDetail();
    openTab('buy');
    const f = $('#buy-form');
    f.listingId.value = d.ListingID;
    f.agreedPrice.value = d.Price;
    f.agreedPrice.focus();
    return;
  }
  if ('edit' in t.dataset) {
    closeDetail();
    loadIntoManage(d.ListingID);
    return;
  }
  if (t.dataset.navClose) { closeDetail(); openTab(t.dataset.navClose); return; }

  // Complete / cancel a pending purchase
  const id = t.dataset.complete || t.dataset.cancel;
  if (!id) return;
  const complete = Boolean(t.dataset.complete);
  if (!complete && !confirm(`Cancel pending purchase ${id}? The listing will be Active again.`)) return;
  try {
    const r = complete ? await api('PATCH', `/api/purchases/${id}/complete`) : await api('DELETE', `/api/purchases/${id}`);
    toast(r.message);
    openDetail(d.ListingID);
  } catch (err) { toast(err.message); }
});

// "Send seller a message" box in the detail window
$('#drawer-body').addEventListener('submit', (e) => {
  if (e.target.id !== 'seller-msg') return;
  e.preventDefault();
  if (!requireMe() || !current) return;
  const text = e.target.text.value.trim();
  if (!text) return;
  const listingId = current.ListingID;
  busy(e.submitter, async () => {
    try {
      await api('POST', '/api/messages', { listingId, text });
      e.target.text.value = '';
      toast('Message sent');
      openChat(listingId);
    } catch (err) { toast(err.message); }
  });
});

// Links like <a data-open="12"> anywhere open the detail window
document.addEventListener('click', (e) => {
  const link = e.target.closest('[data-open]');
  if (link) { e.preventDefault(); openDetail(link.dataset.open); }
});
const viewLink = (id) => `<a href="#" data-open="${id}">View listing #${id}</a>`;

// ---------- chat with the seller ---------------------------------------------
// One chat window, docked bottom right. It shows one conversation (a listing
// plus the other student) and checks for new messages every few seconds.
const chat = { listingId: null, with: null, timer: null, lastId: null, data: null };
const QUICK = ['Is this still available?', 'Is the price negotiable?', 'Can we meet on campus?'];

async function openChat(listingId, withEmail) {
  if (!requireMe()) return;
  chat.listingId = Number(listingId);
  chat.with = withEmail ? withEmail.toLowerCase() : null;
  chat.lastId = null;
  $('#chat').classList.remove('hidden', 'min');
  $('#chat-name').textContent = 'Loading…';
  $('#chat-sub').textContent = '';
  $('#chat-body').innerHTML = '';
  clearInterval(chat.timer);
  await loadThread();
  chat.timer = setInterval(() => { if (!$('#chat').classList.contains('min')) loadThread(); }, 4000);
  $('#chat-input').focus();
}

async function loadThread() {
  if (!ME || !chat.listingId) return;
  const q = new URLSearchParams({ listingId: chat.listingId });
  if (chat.with) q.set('with', chat.with);
  try {
    const t = await api('GET', `/api/messages/thread?${q}`);
    chat.with = t.other.UniversityEmail.toLowerCase();
    chat.data = t;
    const last = t.messages.at(-1);
    const lastKey = last ? `${last.MessageID}:${last.ReadStatus}` : 'none';
    if (lastKey !== chat.lastId) {
      chat.lastId = lastKey;
      renderThread(t);
    }
    // Mark the other person's messages as read
    if (t.messages.some((m) => m.SenderEmail.toLowerCase() !== ME.email && !m.ReadStatus)) {
      await api('POST', '/api/messages/read', { with: chat.with, listingId: chat.listingId });
      refreshUnread();
      if ($('#inbox').classList.contains('active')) loadInbox();
    }
  } catch (err) {
    clearInterval(chat.timer);
    $('#chat-name').textContent = 'Chat unavailable';
    $('#chat-body').innerHTML = `<div class="result-box err">${esc(err.message)}</div>`;
  }
}

function renderThread(t) {
  const l = t.listing;
  const iAmSeller = ME.email === l.SellerEmail.toLowerCase();
  $('#chat-thumb').innerHTML = picture(l.Photo, l.CategoryName);
  $('#chat-name').textContent = t.other.Name;
  $('#chat-sub').textContent = `${l.Title} · ${cardPrice(l.Price)}`;

  let html = `<div class="chat-listing">${avatar(t.other.Name, t.other.UniversityEmail.toLowerCase(), 'lg')}
    <strong>${esc(t.other.Name)}</strong>${esc(t.other.UniversityName)}<br>
    ${iAmSeller ? 'is interested in your listing' : 'is selling'} <a href="#" data-open="${l.ListingID}">${esc(l.Title)}</a>
    ${l.Status !== 'Active' ? badge(l.Status) : ''}</div>`;
  let prev = null;
  t.messages.forEach((m, i) => {
    const at = toDate(m.SentAt);
    if (!prev || at - prev > 60 * 60 * 1000) {
      html += `<div class="stamp">${at.toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</div>`;
    }
    prev = at;
    const mine = m.SenderEmail.toLowerCase() === ME.email;
    html += `<div class="bubble ${mine ? 'mine' : ''}" title="${esc(m.SentAt)}">${esc(m.MessageText)}</div>`;
    if (mine && i === t.messages.length - 1) html += `<div class="seen">${m.ReadStatus ? 'Seen' : 'Sent'}</div>`;
  });
  if (!t.messages.length && !iAmSeller) {
    html += `<div class="quick">${QUICK.map((q) => `<button type="button" data-quick="${esc(q)}">${esc(q)}</button>`).join('')}</div>`;
  }
  const body = $('#chat-body');
  body.innerHTML = html;
  body.scrollTop = body.scrollHeight;
}

async function sendChat(text) {
  text = text.trim();
  if (!text || !ME || !chat.listingId) return;
  const r = await api('POST', '/api/messages', {
    listingId: chat.listingId, recipientEmail: chat.with, text
  });
  chat.with = r.recipientEmail.toLowerCase();
  await loadThread();
  if ($('#inbox').classList.contains('active')) loadInbox();
}

$('#chat-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const input = $('#chat-input');
  const text = input.value;
  if (!text.trim()) return;
  busy(e.submitter, async () => {
    try { await sendChat(text); input.value = ''; } catch (err) { toast(err.message); }
    input.focus();
  });
});
$('#chat-body').addEventListener('click', async (e) => {
  const q = e.target.closest('[data-quick]');
  if (!q) return;
  try { await sendChat(q.dataset.quick); } catch (err) { toast(err.message); }
});
$('#chat-close').addEventListener('click', (e) => { e.stopPropagation(); closeChat(); });
$('#chat-min').addEventListener('click', (e) => { e.stopPropagation(); $('#chat').classList.toggle('min'); });
$('.chat-head').addEventListener('click', (e) => {
  if (e.target.closest('a')) return;
  if ($('#chat').classList.contains('min')) { $('#chat').classList.remove('min'); loadThread(); }
});
function closeChat() {
  clearInterval(chat.timer);
  chat.listingId = null;
  $('#chat').classList.add('hidden');
}

// ---------- inbox --------------------------------------------------------------
let inboxFilter = 'all';
$('#open-inbox').addEventListener('click', () => openTab('inbox'));
$('#inbox-filter').addEventListener('click', (e) => {
  const b = e.target.closest('[data-filter]');
  if (!b) return;
  inboxFilter = b.dataset.filter;
  $$('#inbox-filter .chip').forEach((c) => c.classList.toggle('active', c === b));
  loadInbox();
});

async function loadInbox() {
  const out = $('#inbox-results');
  if (!ME) { out.innerHTML = '<div class="empty">Sign in at the top right to see your messages.</div>'; return; }
  if (!out.innerHTML) out.innerHTML = '<p class="count">Loading…</p>';
  try {
    const { conversations, unread } = await api('GET', '/api/messages/inbox');
    setUnread(unread);
    const rows = conversations.filter((c) => {
      const selling = c.SellerEmail.toLowerCase() === ME.email;
      return inboxFilter === 'all' || (inboxFilter === 'selling') === selling;
    });
    out.innerHTML = rows.length ? `<div class="convos">${rows.map((c) => {
      const selling = c.SellerEmail.toLowerCase() === ME.email;
      const you = c.LastSender && c.LastSender.toLowerCase() === ME.email ? 'You: ' : '';
      return `
        <div class="convo ${c.Unread > 0 ? 'unread' : ''}" data-chat="${c.ListingID}" data-with="${esc(c.OtherEmail)}">
          <div class="thumb">${picture(c.Photo, c.CategoryName)}</div>
          <div class="convo-main">
            <div class="convo-top"><strong>${esc(c.OtherName)} · ${esc(c.Title)}</strong></div>
            <div class="convo-last">${esc(you + (c.LastText || ''))}</div>
            <div class="role">${selling ? 'Selling' : 'Buying'} · ${cardPrice(c.Price)}${c.Status !== 'Active' ? ` · ${esc(c.Status)}` : ''}</div>
          </div>
          <span class="convo-time">${esc(shortTime(c.LastAt))}</span>
          ${c.Unread > 0 ? '<span class="unread-dot" title="Unread"></span>' : ''}
        </div>`;
    }).join('')}</div>`
      : `<div class="empty">No ${inboxFilter === 'all' ? '' : inboxFilter + ' '}conversations yet. Open a listing and press Message to contact a seller.</div>`;
  } catch (err) { out.innerHTML = `<div class="result-box err">${esc(err.message)}</div>`; }
}

$('#inbox-results').addEventListener('click', (e) => {
  const c = e.target.closest('[data-chat]');
  if (c) openChat(c.dataset.chat, c.dataset.with);
});

async function refreshUnread() {
  if (!ME) { setUnread(0); return; }
  try {
    const { unread } = await api('GET', '/api/messages/unread');
    setUnread(unread);
  } catch { /* the badge is optional */ }
}
function setUnread(n) {
  n = Number(n) || 0;
  for (const el of [$('#unread-badge'), $('#nav-unread')]) {
    el.textContent = n > 99 ? '99+' : n;
    el.classList.toggle('hidden', !n);
  }
}

// ---------- F2. Post a listing -----------------------------------------------
const postForm = $('#post-form');
$('#post-type').addEventListener('change', showTypeFields);
function showTypeFields() {
  const type = $('#post-type').value;
  $$('.only-item', postForm).forEach((el) => el.classList.toggle('hidden', type !== 'Item'));
  $$('.only-service', postForm).forEach((el) => el.classList.toggle('hidden', type !== 'Service'));
  $$('.only-housing', postForm).forEach((el) => el.classList.toggle('hidden', type !== 'Housing'));
  // Fields that are required only for the selected type
  postForm.category.required = type === 'Item';
  ['address', 'leaseStart', 'leaseEnd', 'numBedrooms'].forEach((n) => { postForm[n].required = type === 'Housing'; });
  $('#price-label').textContent = { Item: 'asking price', Service: 'per hour or flat rate', Housing: 'monthly rent' }[type];
}
showTypeFields();

postForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const box = $('#post-result');
  if (!requireMe() || !validate(postForm)) return;
  const d = formData(postForm);
  if (d.type === 'Housing' && d.leaseEnd <= d.leaseStart) {
    showResult(box, false, 'Lease end must be after lease start.');
    return;
  }
  d.photos = (d.photos || '').split('\n').map((s) => s.trim()).filter(Boolean);
  busy(e.submitter, async () => {
    try {
      const r = await api('POST', '/api/listings', d);
      showResult(box, true, `${esc(r.message)} ${viewLink(r.listingId)}`);
      postForm.reset();
      showTypeFields();
    } catch (err) { showResult(box, false, esc(err.message)); }
  });
});

// ---------- F3. Manage a listing (Selling) ------------------------------------
const manageForm = $('#manage-form');
$('#manage-load').addEventListener('click', () => loadIntoManage(manageForm.listingId.value.trim()));

async function loadIntoManage(id) {
  openTab('manage');
  const box = $('#manage-result');
  if (!id) { showResult(box, false, 'Enter a listing ID to load.'); return; }
  manageForm.listingId.value = id;
  try {
    const d = await api('GET', `/api/listings/${id}`);
    manageForm.title.value = d.Title;
    manageForm.price.value = d.Price;
    manageForm.status.value = '';
    showResult(box, true, `Loaded #${d.ListingID} “${esc(d.Title)}”, currently ${badge(d.Status)} at ${money(d.Price)}, posted by ${esc(d.SellerEmail)}. ${viewLink(d.ListingID)}`);
    manageForm.title.focus();
  } catch (err) { showResult(box, false, esc(err.message)); }
}

manageForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const box = $('#manage-result');
  if (!requireMe() || !validate(manageForm)) return;
  const d = formData(manageForm);
  if (!d.title.trim() && d.price === '' && !d.status) {
    showResult(box, false, 'Enter a new title, price or status to save.');
    return;
  }
  busy(e.submitter, async () => {
    try {
      const r = await api('PATCH', `/api/listings/${d.listingId}`, d);
      showResult(box, true, `${esc(r.message)} ${viewLink(r.listingId)}`);
      loadMyListings();
    } catch (err) { showResult(box, false, esc(err.message)); }
  });
});

// Your own listings as cards, with an Edit button that loads them above
async function loadMyListings() {
  const out = $('#my-listings');
  $('#my-listings-count').textContent = '';
  if (!ME) { out.innerHTML = '<div class="empty">Sign in at the top right to see your listings.</div>'; return; }
  try {
    const s = await api('GET', `/api/stats/student/${encodeURIComponent(ME.email)}`);
    $('#my-listings-count').textContent = `${s.listings.length} most recent`;
    out.innerHTML = s.listings.length ? `<div class="grid">${s.listings.map((l) => `
      <div>
        ${listingCard({ ...l, UniversityName: `Listed ${ago(l.DatePosted)}` })}
        <button class="soft block" data-manage="${l.ListingID}" ${['Reserved', 'Sold'].includes(l.Status) ? 'disabled title="Reserved or sold listings are locked"' : ''}>Edit</button>
      </div>`).join('')}</div>`
      : '<div class="empty">You have no listings yet. <a href="#" data-nav="post">Create one</a>.</div>';
  } catch (err) { out.innerHTML = `<div class="result-box err">${esc(err.message)}</div>`; }
}
$('#my-listings').addEventListener('click', (e) => {
  const b = e.target.closest('[data-manage]');
  if (b) { loadIntoManage(b.dataset.manage); window.scrollTo(0, 0); }
});

// ---------- F4. Buy ----------------------------------------------------------
const buyForm = $('#buy-form');
buyForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const box = $('#buy-result');
  if (!requireMe() || !validate(buyForm)) return;
  busy(e.submitter, async () => {
    try {
      const r = await api('POST', '/api/purchases', formData(buyForm));
      showResult(box, true, `${esc(r.message)} ${viewLink(r.listingId)}`);
      $('#purchase-form').purchaseId.value = r.purchaseId;
    } catch (err) { showResult(box, false, esc(err.message)); }
  });
});

$('#purchase-form').addEventListener('click', (e) => {
  const action = e.target.dataset.action;
  if (!action) return;
  const form = $('#purchase-form');
  const box = $('#purchase-result');
  if (!requireMe() || !validate(form)) return;
  const id = form.purchaseId.value;
  if (action === 'cancel' && !confirm(`Cancel pending purchase ${id}? The listing will be Active again.`)) return;
  busy(e.target, async () => {
    try {
      const r = action === 'complete'
        ? await api('PATCH', `/api/purchases/${id}/complete`)
        : await api('DELETE', `/api/purchases/${id}`);
      showResult(box, true, esc(r.message));
    } catch (err) { showResult(box, false, esc(err.message)); }
  });
});

// ---------- F5. Review -------------------------------------------------------
const reviewForm = $('#review-form');
reviewForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const box = $('#review-result');
  if (!requireMe() || !validate(reviewForm)) return;
  busy(e.submitter, async () => {
    try {
      const r = await api('POST', '/api/reviews', formData(reviewForm));
      showResult(box, true, `${esc(r.message)} <a href="#" data-student="${esc(r.revieweeEmail)}">See ${esc(r.revieweeEmail)}'s rating</a>`);
      reviewForm.comment.value = '';
    } catch (err) { showResult(box, false, esc(err.message)); }
  });
});

// ---------- F6. Top sellers --------------------------------------------------
$('#sellers-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = e.target;
  const out = $('#sellers-results');
  if (!validate(form)) return;
  const params = new URLSearchParams(Object.entries(formData(form)).filter(([, v]) => v !== ''));
  try {
    const rows = await api('GET', `/api/stats/top-sellers?${params}`);
    out.innerHTML = rows.length ? `
      <table><thead><tr><th>#</th><th>Student</th><th>University</th><th class="num">Reviews</th>
        <th class="num">Avg rating</th><th class="num">5-star</th><th class="num">Active listings</th></tr></thead>
      <tbody>${rows.map((r, i) => `<tr class="clickable" data-student="${esc(r.UniversityEmail)}">
        <td>${i + 1}</td><td>${esc(r.Name)}<br><small>${esc(r.UniversityEmail)}</small></td><td>${esc(r.UniversityName)}</td>
        <td class="num">${r.NumReviews}</td><td class="num">${rating(r.AvgRating)}</td><td class="num">${r.FiveStar}</td>
        <td class="num">${r.ActiveListings}</td></tr>`).join('')}</tbody></table>`
      : '<div class="empty">No student has that many reviews yet. Try a lower minimum.</div>';
  } catch (err) { out.innerHTML = `<div class="result-box err">${esc(err.message)}</div>`; }
});

// ---------- F7. Category overview --------------------------------------------
$('#categories-refresh').addEventListener('click', loadCategoryStats);
async function loadCategoryStats() {
  const out = $('#categories-results');
  try {
    const rows = await api('GET', '/api/stats/categories');
    out.innerHTML = `
      <table><thead><tr><th>Category</th><th class="num">Total listings</th><th class="num">Active</th><th class="num">Sold</th>
        <th class="num">Avg active price</th><th class="num">Sell-through</th></tr></thead>
      <tbody>${rows.map((r) => `<tr><td>${catIcon(r.CategoryName)} ${esc(r.CategoryName)}</td><td class="num">${r.TotalListings}</td>
        <td class="num">${r.Active ?? 0}</td><td class="num">${r.Sold ?? 0}</td><td class="num">${money(r.AvgActivePrice)}</td>
        <td class="num">${r.SellThroughPct === null ? '—' : r.SellThroughPct + '%'}</td></tr>`).join('')}</tbody></table>`;
  } catch (err) { out.innerHTML = `<div class="result-box err">${esc(err.message)}</div>`; }
}

// ---------- Student lookup -----------------------------------------------------
$('#student-form').addEventListener('submit', (e) => {
  e.preventDefault();
  if (!validate(e.target)) return;
  lookupStudent(e.target.email.value.trim());
});

// Rows and links with data-student open the lookup for that student
document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-student]');
  if (!el) return;
  e.preventDefault();
  closeDetail();
  openTab('student');
  $('#student-form').email.value = el.dataset.student;
  lookupStudent(el.dataset.student);
});

async function lookupStudent(email) {
  const out = $('#student-results');
  out.innerHTML = '<p class="count">Loading…</p>';
  try {
    const s = await api('GET', `/api/stats/student/${encodeURIComponent(email)}`);
    out.innerHTML = `
      <div class="card-panel">
        <div class="seller-card">
          ${avatar(s.Name, s.UniversityEmail.toLowerCase(), 'lg')}
          <div>
            <strong>${esc(s.Name)}</strong> ${badge(s.AccountStatus)}
            <div class="meta">${esc(s.UniversityName)} · joined ${date(s.DateJoined)}</div>
            <div class="meta">${s.AvgRating === null ? 'No ratings yet' : `★ ${rating(s.AvgRating)} from ${s.NumReviews} review(s)`}</div>
          </div>
        </div>
      </div>
      <h3>Listings (latest 20)</h3>
      ${s.listings.length ? `<div class="grid">${s.listings.map((l) => listingCard({ ...l, UniversityName: `Listed ${ago(l.DatePosted)}` })).join('')}</div>`
        : '<div class="empty">No listings.</div>'}
      <h3>Purchases (latest 20)</h3>
      ${s.purchases.length ? `<table><thead><tr><th>Purchase</th><th>Listing</th><th class="num">Paid</th><th>Status</th><th>Completed</th></tr></thead>
        <tbody>${s.purchases.map((p) => `<tr class="clickable" data-open="${p.ListingID}"><td>${p.PurchaseID}</td><td>${esc(p.Title)}</td>
        <td class="num">${money(p.AgreedPrice)}</td><td>${badge(p.TransactionStatus)}</td><td>${esc(p.CompletedAt || '—')}</td></tr>`).join('')}</tbody></table>`
        : '<div class="empty">No purchases.</div>'}`;
  } catch (err) { out.innerHTML = `<div class="result-box err">${esc(err.message)}</div>`; }
}

init();
