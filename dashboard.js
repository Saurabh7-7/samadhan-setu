const reportList = document.querySelector('#reports-list');
const statusSteps = ['submitted', 'reviewing', 'approved', 'matched', 'in_progress', 'completed'];
const statusText = { submitted: 'Submitted', reviewing: 'Under review', approved: 'Approved', matched: 'Matched with a team', in_progress: 'In progress', completed: 'Completed', rejected: 'Not approved' };
const offerText = { pending: 'Under review', accepted: 'Accepted', declined: 'Not selected' };
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);

async function signOut() {
  await fetch('/api/logout', { method: 'POST' });
  location.href = '/signin.html';
}
document.querySelector('#signout-button').addEventListener('click', signOut);

function progressMarkup(status) {
  if (status === 'rejected') return '<div class="report-rejected">This report was reviewed and could not be approved.</div>';
  const current = Math.max(0, statusSteps.indexOf(status));
  const percent = current === statusSteps.length - 1 ? 100 : Math.round((current / (statusSteps.length - 1)) * 100);
  return `<div class="report-progress-head"><span>Progress</span><b>${percent}%</b></div><div class="report-progress-track"><i style="width:${percent}%"></i></div><div class="report-status-steps">${statusSteps.map((step, index) => `<span class="${index <= current ? 'done' : ''}">${esc(statusText[step])}</span>`).join('')}</div>`;
}

function renderReport(report) {
  const created = new Date(report.created_at).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
  const photo = report.hasPhoto ? `<img class="report-photo" src="/api/reports/${encodeURIComponent(report.id)}/photo" alt="Photo attached to report ${esc(report.id)}" />` : '';
  const place = report.latitude !== null && report.longitude !== null ? `<a class="report-location" target="_blank" rel="noopener" href="https://maps.google.com/?q=${encodeURIComponent(`${report.latitude},${report.longitude}`)}">⌖ View attached location</a>` : '';
  return `<article class="report-card"><div class="report-card-main"><div class="report-meta"><span>${esc(report.category)}</span><span>${esc(report.id)}</span></div><h2>${esc(report.location)}</h2><p>${esc(report.description)}</p><div class="report-details"><span>Submitted ${esc(created)}</span>${place}</div>${progressMarkup(report.status)}<div class="report-timeline-mount" id="timeline-${esc(report.id)}"></div></div><div class="report-card-side">${photo}<span class="status-pill status-${esc(report.status)}">${esc(statusText[report.status] || report.status)}</span></div></article>`;
}

function renderContribution(offer) {
  const created = new Date(offer.created_at).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
  return `<article class="contribution-card"><div><div class="report-meta"><span>${esc(offer.contribution_type)}</span><span>${esc(offer.id)}</span></div><h3>${esc(offer.challenge_title)}</h3><p>${esc(offer.message)}</p><small>Sent ${esc(created)}</small></div><span class="offer-pill offer-${esc(offer.status)}">${esc(offerText[offer.status] || offer.status)}</span></article>`;
}

async function loadDashboard() {
  try {
    const meResponse = await fetch('/api/me');
    if (!meResponse.ok) { location.href = '/signin.html'; return; }
    const { user } = await meResponse.json();
    if (user.role !== 'user') { location.href = '/admin.html'; return; }
    document.querySelector('#account-label').textContent = `${user.name} · ${user.email}`;
    const [response, offersResponse] = await Promise.all([fetch('/api/my/reports'), fetch('/api/my/contributions')]);
    const [result, offersResult] = await Promise.all([response.json(), offersResponse.json()]);
    if (!response.ok) throw new Error(result.error || 'Could not load your reports.');
    if (!offersResponse.ok) throw new Error(offersResult.error || 'Could not load your contribution offers.');
    const reports = result.reports;
    const offers = offersResult.contributions;
    document.querySelector('#dashboard-summary').innerHTML = `<div><b>${reports.length}</b><span>Total reports</span></div><div><b>${reports.filter(report => ['reviewing', 'approved', 'matched', 'in_progress'].includes(report.status)).length}</b><span>In progress</span></div><div><b>${offers.filter(offer => offer.status === 'pending').length}</b><span>Offers under review</span></div>`;
    reportList.innerHTML = reports.length ? reports.map(renderReport).join('') : '<div class="empty-reports"><span>✳</span><h2>Your first report can start a change.</h2><p>Share an issue from your community and come back here to follow its progress.</p><a class="button button-dark" href="/?report=1">Submit a community report ↗</a></div>';
    reports.forEach(report => window.mountReportTimeline?.(document.getElementById(`timeline-${report.id}`), report.history || []));
    // Older cached copies of dashboard.html may not include this section yet.
    // Keep reports usable while the updated page is fetched.
    const contributionList = document.querySelector('#contributions-list');
    if (contributionList) {
      contributionList.innerHTML = offers.length ? offers.map(renderContribution).join('') : '<div class="empty-offers">No offers yet. Browse the challenge cards and choose <b>I can help</b> to send one.</div>';
    }
  } catch (error) {
    reportList.innerHTML = `<div class="auth-message">${esc(error.message)} <a href="/signin.html">Return to sign in</a></div>`;
  }
}
loadDashboard();
