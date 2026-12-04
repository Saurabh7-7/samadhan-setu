const form = document.querySelector('#university-form');
const message = document.querySelector('#university-message');
const formWrap = document.querySelector('#university-form-wrap');
const statusPanel = document.querySelector('#university-status');
const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);

function showStatus(request) {
  formWrap.hidden = true;
  statusPanel.hidden = false;
  const label = { pending: 'Under review', approved: 'Verified', rejected: 'Not approved' }[request.status] || 'Under review';
  statusPanel.innerHTML = `<div class="section-kicker"><span class="kicker-icon">✳</span> APPLICATION ${escapeHtml(request.status.toUpperCase())}</div><h2>${escapeHtml(label)}<br/><em>university affiliation.</em></h2><p>Your request for <b>${escapeHtml(request.institution_name)}</b> is ${escapeHtml(label.toLowerCase())}. Reference <b>${escapeHtml(request.id)}</b>.</p><p class="university-note">${request.status === 'pending' ? 'Our team will review the affiliation details and update this status here.' : request.status === 'approved' ? 'Your university affiliation has been approved. Partner access will be enabled for your account.' : 'Please contact the platform team if you would like to provide updated affiliation details.'}</p><a class="button button-dark" href="/dashboard.html">Go to my dashboard ↗</a>`;
}

async function loadUniversityRequest() {
  try {
    const me = await fetch('/api/me');
    if (!me.ok) { location.href = '/signin.html?next=university'; return; }
    const { user } = await me.json();
    if (user.role !== 'user') { location.href = '/admin.html'; return; }
    form.elements.representativeName.value = user.name;
    form.elements.institutionEmail.value = user.email;
    const response = await fetch('/api/my/university-verification');
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Could not load your application.');
    if (result.request) showStatus(result.request);
  } catch (error) {
    message.textContent = error.message === 'Failed to fetch' ? 'Could not reach the site server. Try again after reconnecting.' : error.message;
    message.hidden = false;
  }
}

form.addEventListener('submit', async event => {
  event.preventDefault();
  message.hidden = true;
  const button = form.querySelector('[type="submit"]');
  button.disabled = true;
  button.textContent = 'Submitting for review…';
  try {
    const response = await fetch('/api/university-verification', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(Object.fromEntries(new FormData(form).entries())),
    });
    const result = await response.json();
    if (response.status === 401) { location.href = '/signin.html?next=university'; return; }
    if (!response.ok) throw new Error(result.error || 'Could not submit your affiliation.');
    showStatus(result.request);
  } catch (error) {
    message.textContent = error.message === 'Failed to fetch' ? 'Could not reach the site server. Try again after reconnecting.' : error.message;
    message.hidden = false;
  } finally {
    button.disabled = false;
    button.innerHTML = 'Submit for review <span>↗</span>';
  }
});

loadUniversityRequest();
