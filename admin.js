const loginCard = document.querySelector('#admin-login');
const adminDashboard = document.querySelector('#admin-dashboard');
const adminError = document.querySelector('#admin-error');
const statuses = ['submitted', 'reviewing', 'approved', 'matched', 'in_progress', 'completed', 'rejected'];
const statusLabels = { submitted: 'Submitted', reviewing: 'Under review', approved: 'Approved', matched: 'Matched with a team', in_progress: 'In progress', completed: 'Completed', rejected: 'Not approved' };
const offerStatuses = ['pending', 'accepted', 'declined'];
const offerStatusLabels = { pending: 'Under review', accepted: 'Accepted', declined: 'Not selected' };
const universityStatuses = ['pending', 'approved', 'rejected'];
const universityStatusLabels = { pending: 'Under review', approved: 'Verified', rejected: 'Not approved' };
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
let allReports = [];
let allOffers = [];
let allUniversityRequests = [];

function refreshAdminSummary() {
  document.querySelector('#admin-summary').innerHTML = `<div><b>${allReports.length}</b><span>Issue reports</span></div><div><b>${allReports.filter(report => report.status === 'submitted').length}</b><span>Awaiting review</span></div><div><b>${allOffers.filter(offer => offer.status === 'pending').length}</b><span>Offers to review</span></div><div><b>${allUniversityRequests.filter(request => request.status === 'pending').length}</b><span>University verifications</span></div>`;
}

document.querySelector('#admin-login-form').addEventListener('submit', async event => {
  event.preventDefault();
  adminError.hidden = true;
  const button = event.currentTarget.querySelector('[type="submit"]');
  button.disabled = true;
  button.textContent = 'Checking credentials…';
  try {
    const response = await fetch('/api/admin/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(Object.fromEntries(new FormData(event.currentTarget).entries())),
    });
    const contentType = response.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      throw new Error('The account API is not running. Restart the site with: python3 server.py');
    }
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Admin sign in failed.');
    showAdmin();
  } catch (error) {
    adminError.textContent = error.message === 'Failed to fetch' ? 'Could not reach the server. Start it with: python3 server.py' : error.message;
    adminError.hidden = false;
    button.disabled = false;
    button.innerHTML = 'Open admin dashboard <span>↗</span>';
  }
});

document.querySelector('#admin-signout').addEventListener('click', async () => {
  await fetch('/api/logout', { method: 'POST' });
  location.reload();
});

function reportMarkup(report) {
  const date = new Date(report.created_at).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
  const photo = report.hasPhoto ? `<img class="admin-photo" src="/api/reports/${encodeURIComponent(report.id)}/photo" alt="Report attachment" />` : '';
  const coords = report.latitude !== null && report.longitude !== null ? `<a target="_blank" rel="noopener" href="https://maps.google.com/?q=${encodeURIComponent(`${report.latitude},${report.longitude}`)}">⌖ Open location</a>` : '<span>No geolocation attached</span>';
  return `<article class="admin-report-card"><div class="admin-report-copy"><div class="report-meta"><span>${esc(report.category)}</span><span>${esc(report.id)}</span></div><h2>${esc(report.location)}</h2><p>${esc(report.description)}</p><div class="admin-reporter"><b>${esc(report.name)}</b><span>${esc(report.email || 'Legacy report')}</span><span>${esc(date)}</span>${coords}</div></div><div class="admin-report-actions">${photo}<label>Status<select data-status-id="${esc(report.id)}">${statuses.map(status => `<option value="${status}" ${status === report.status ? 'selected' : ''}>${esc(statusLabels[status])}</option>`).join('')}</select></label><label class="report-note-field">Update for reporter<textarea data-note-id="${esc(report.id)}" rows="2" maxlength="500" placeholder="Optional progress update"></textarea></label><button type="button" class="button button-quiet report-update-button" data-save-report-id="${esc(report.id)}">Save update</button><small class="save-status" aria-live="polite"></small></div></article>`;
}

async function saveReportUpdate(reportCard, reportId) {
  const select = reportCard.querySelector('[data-status-id]');
  const note = reportCard.querySelector('[data-note-id]');
  const message = reportCard.querySelector('.save-status');
  const button = reportCard.querySelector('[data-save-report-id]');
  select.disabled = true;
  button.disabled = true;
  message.textContent = 'Saving…';
  try {
    const update = await fetch(`/api/admin/reports/${encodeURIComponent(reportId)}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: select.value, note: note.value.trim() }),
    });
    const saved = await update.json();
    if (!update.ok) throw new Error(saved.error || 'Could not save report update.');
    message.textContent = 'Update saved';
    note.value = '';
    const report = allReports.find(item => item.id === reportId);
    if (report) report.status = select.value;
    refreshAdminSummary();
  } catch (error) {
    message.textContent = error.message;
  } finally {
    select.disabled = false;
    button.disabled = false;
  }
}

async function loadReports() {
  const container = document.querySelector('#admin-reports');
  try {
    const response = await fetch('/api/admin/reports');
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Could not load reports.');
    allReports = result.reports;
    refreshAdminSummary();
    container.innerHTML = allReports.length ? allReports.map(reportMarkup).join('') : '<div class="empty-reports"><h2>No reports yet</h2><p>Community submissions will appear here.</p></div>';
    container.querySelectorAll('[data-status-id]').forEach(select => select.addEventListener('change', () => saveReportUpdate(select.closest('.admin-report-card'), select.dataset.statusId)));
    container.querySelectorAll('[data-save-report-id]').forEach(button => button.addEventListener('click', () => saveReportUpdate(button.closest('.admin-report-card'), button.dataset.saveReportId)));
  } catch (error) {
    container.innerHTML = `<div class="auth-message">${esc(error.message)}</div>`;
  }
}

function contributionMarkup(offer) {
  const date = new Date(offer.created_at).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
  return `<article class="admin-offer-card"><div class="admin-offer-copy"><div class="report-meta"><span>${esc(offer.contribution_type)}</span><span>${esc(offer.id)}</span></div><h3>${esc(offer.challenge_title)}</h3><p>${esc(offer.message)}</p><div class="admin-reporter"><b>${esc(offer.name)}</b><span>${esc(offer.email)}</span><span>${esc(date)}</span></div></div><label class="offer-review">Review offer<select data-offer-id="${esc(offer.id)}">${offerStatuses.map(status => `<option value="${status}" ${status === offer.status ? 'selected' : ''}>${esc(offerStatusLabels[status])}</option>`).join('')}</select><small class="save-status" aria-live="polite"></small></label></article>`;
}

async function loadOffers() {
  const container = document.querySelector('#admin-contributions');
  try {
    const response = await fetch('/api/admin/contributions');
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Could not load contributor offers.');
    allOffers = result.contributions;
    refreshAdminSummary();
    container.innerHTML = allOffers.length ? allOffers.map(contributionMarkup).join('') : '<div class="empty-reports"><h2>No offers yet</h2><p>Contributor offers will appear here for review.</p></div>';
    container.querySelectorAll('[data-offer-id]').forEach(select => select.addEventListener('change', async () => {
      const message = select.closest('.admin-offer-card').querySelector('.save-status');
      select.disabled = true;
      message.textContent = 'Saving…';
      try {
        const response = await fetch(`/api/admin/contributions/${encodeURIComponent(select.dataset.offerId)}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: select.value }),
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || 'Could not update offer.');
        message.textContent = 'Saved';
        const offer = allOffers.find(item => item.id === select.dataset.offerId);
        if (offer) offer.status = select.value;
        refreshAdminSummary();
      } catch (error) {
        message.textContent = error.message;
      } finally {
        select.disabled = false;
      }
    }));
  } catch (error) {
    container.innerHTML = `<div class="auth-message">${esc(error.message)}</div>`;
  }
}

function universityMarkup(request) {
  const date = new Date(request.created_at).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
  return `<article class="admin-offer-card"><div class="admin-offer-copy"><div class="report-meta"><span>${esc(request.role)}</span><span>${esc(request.id)}</span></div><h3>${esc(request.institution_name)}</h3><p>${esc(request.collaboration)}</p><div class="admin-reporter"><b>${esc(request.representative_name)}</b><span>${esc(request.institution_email)}</span><span>${esc(request.department)}</span><span>Account: ${esc(request.account_email)}</span><a href="${esc(request.website)}" target="_blank" rel="noopener">Institution website ↗</a><span>Submitted ${esc(date)}</span></div></div><label class="offer-review">Review affiliation<select data-university-id="${esc(request.id)}">${universityStatuses.map(status => `<option value="${status}" ${status === request.status ? 'selected' : ''}>${esc(universityStatusLabels[status])}</option>`).join('')}</select><small class="save-status" aria-live="polite"></small></label></article>`;
}

async function loadUniversities() {
  const container = document.querySelector('#admin-universities');
  try {
    const response = await fetch('/api/admin/universities');
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Could not load university requests.');
    allUniversityRequests = result.requests;
    refreshAdminSummary();
    container.innerHTML = allUniversityRequests.length ? allUniversityRequests.map(universityMarkup).join('') : '<div class="empty-reports"><h2>No university requests yet</h2><p>New affiliation requests will appear here for review.</p></div>';
    container.querySelectorAll('[data-university-id]').forEach(select => select.addEventListener('change', async () => {
      const message = select.closest('.admin-offer-card').querySelector('.save-status');
      select.disabled = true;
      message.textContent = 'Saving…';
      try {
        const update = await fetch(`/api/admin/universities/${encodeURIComponent(select.dataset.universityId)}`, {
          method: 'PATCH', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: select.value }),
        });
        const saved = await update.json();
        if (!update.ok) throw new Error(saved.error || 'Could not update verification status.');
        message.textContent = 'Saved';
        const request = allUniversityRequests.find(item => item.id === select.dataset.universityId);
        if (request) request.status = select.value;
        refreshAdminSummary();
      } catch (error) {
        message.textContent = error.message;
      } finally {
        select.disabled = false;
      }
    }));
  } catch (error) {
    container.innerHTML = `<div class="auth-message">${esc(error.message)}</div>`;
  }
}

async function showAdmin() {
  loginCard.hidden = true;
  adminDashboard.hidden = false;
  await Promise.all([loadReports(), loadOffers(), loadUniversities()]);
}

fetch('/api/me').then(async response => {
  if (!response.ok) return;
  const { user } = await response.json();
  if (user.role === 'admin') showAdmin();
  else if (user.role === 'user') location.href = '/dashboard.html';
}).catch(() => {});
