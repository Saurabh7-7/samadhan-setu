const toast = document.querySelector('.toast');
let toastTimer;
function notify(message) {
  toast.textContent = message;
  toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('show'), 3000);
}
const dialogs = {
  report: document.querySelector('#report-dialog'),
  contribute: document.querySelector('#contribute-dialog'),
  join: document.querySelector('#join-dialog'),
  signin: document.querySelector('#signin-dialog'),
};
const challengeTitles = {
  water: 'Clean water, close to home',
  agriculture: 'Farms ready for tomorrow',
  health: 'Care that travels further',
  education: 'Every learner belongs',
  environment: 'Protect the places we share',
  infrastructure: 'Infrastructure that connects',
};
let dashboardPath = '/dashboard.html';
// The header is shared by signed-in and public visitors, so resolve the session
// before showing account navigation.
fetch('/api/me').then(async response => {
  if (!response.ok) return;
  const { user } = await response.json();
  const isAdmin = user.role === 'admin';
  dashboardPath = isAdmin ? '/admin.html' : '/dashboard.html';
  const label = isAdmin ? 'Admin dashboard' : 'My dashboard';
  const accountButton = document.querySelector('.header-actions [data-action="signin"]');
  accountButton.textContent = label;
  accountButton.dataset.action = 'dashboard';
  const mobileAccountLink = document.querySelector('.mobile-account-link');
  mobileAccountLink.textContent = label;
  mobileAccountLink.href = dashboardPath;
}).catch(() => {});
async function openContribution(challengeId) {
  if (!challengeTitles[challengeId]) return;
  try {
    const response = await fetch('/api/me');
    if (!response.ok) {
      window.location.href = `/signin.html?next=contribute&challenge=${encodeURIComponent(challengeId)}`;
      return;
    }
    const { user } = await response.json();
    if (user.role !== 'user') {
      window.location.href = '/admin.html';
      return;
    }
    const form = document.querySelector('#contribute-form');
    form.elements.challengeId.value = challengeId;
    document.querySelector('#contribute-challenge-title').textContent = challengeTitles[challengeId];
    dialogs.contribute.showModal();
  } catch {
    notify('Start the site server before sending a contribution offer.');
  }
}
document.querySelectorAll('[data-contribute]').forEach(button => button.addEventListener('click', () => openContribution(button.dataset.contribute)));
document.querySelectorAll('[data-action]').forEach(button => button.addEventListener('click', async () => {
  const action = button.dataset.action;
  if (action === 'signin') {
    window.location.href = '/signin.html';
    return;
  }
  if (action === 'dashboard') {
    window.location.href = dashboardPath;
    return;
  }
  if (action === 'report') {
    try {
      const response = await fetch('/api/me');
      if (!response.ok) {
        window.location.href = '/signin.html?next=report';
        return;
      }
      const { user } = await response.json();
      if (user.role !== 'user') {
        window.location.href = '/admin.html';
        return;
      }
      const nameInput = document.querySelector('#report-form [name="name"]');
      nameInput.value = user.name;
      nameInput.readOnly = true;
    } catch {
      notify('Start the site server before submitting a report.');
      return;
    }
    dialogs.report.showModal();
    return;
  }
  if (dialogs[action]) dialogs[action].showModal();
  if (action === 'demo-signin') {
    dialogs.signin.close();
    notify('You’re exploring Samadhan Setu in demo mode.');
  }
}));
document.querySelectorAll('dialog').forEach(dialog => {
  dialog.addEventListener('click', event => {
    if (event.target === dialog) dialog.close();
  });
  dialog.querySelector('.modal-close')?.addEventListener('click', () => dialog.close());
});
document.querySelectorAll('[data-persona]').forEach(button => button.addEventListener('click', () => {
  const persona = button.dataset.persona;
  dialogs.join.close();
  if (persona === 'Citizen') window.location.href = '/signin.html?next=report';
  else if (persona === 'University partner') window.location.href = '/university.html';
  else notify(`${persona} registration is coming soon. Explore the platform in demo mode.`);
}));
const filterButtons = [...document.querySelectorAll('.filter-chip')];
const cards = [...document.querySelectorAll('.challenge-card')];
const search = document.querySelector('#challenge-search');
let activeFilter = 'All';
function filterChallenges() {
  const query = search.value.trim().toLowerCase();
  let visible = 0;
  cards.forEach(card => {
    const categoryMatch = activeFilter === 'All' || card.dataset.domain === activeFilter;
    const queryMatch = !query || card.textContent.toLowerCase().includes(query);
    card.hidden = !(categoryMatch && queryMatch);
    if (!card.hidden) visible++;
  });
  document.querySelector('.empty-state').hidden = visible > 0;
}
filterButtons.forEach(button => button.addEventListener('click', () => {
  filterButtons.forEach(item => item.classList.remove('selected'));
  button.classList.add('selected');
  activeFilter = button.dataset.filter;
  filterChallenges();
}));
search.addEventListener('input', filterChallenges);
document.querySelector('#contribute-form').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  if (!form.reportValidity()) return;
  const button = form.querySelector('[type="submit"]');
  button.disabled = true;
  button.textContent = 'Sending your offer…';
  try {
    const response = await fetch('/api/contributions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(Object.fromEntries(new FormData(form).entries())),
    });
    const result = await response.json();
    if (!response.ok) {
      if (response.status === 401) {
        window.location.href = `/signin.html?next=contribute&challenge=${encodeURIComponent(form.elements.challengeId.value)}`;
        return;
      }
      throw new Error(result.error || 'Could not send your offer.');
    }
    form.reset();
    dialogs.contribute.close();
    notify(`Offer sent · Reference ${result.id}. Track its status in your dashboard.`);
  } catch (error) {
    notify(error.message === 'Failed to fetch' ? 'Could not reach the server. Start it with: python3 server.py' : error.message);
  } finally {
    button.disabled = false;
    button.innerHTML = 'Send my offer <span>↗</span>';
  }
});
const photoInput = document.querySelector('#report-photo');
const photoPreview = document.querySelector('#photo-preview');
const photoPreviewImage = photoPreview.querySelector('img');
const locationStatus = document.querySelector('#location-status');
let reportPhoto = '';

photoInput.addEventListener('change', async () => {
  const file = photoInput.files[0];
  if (!file) return;
  if (!file.type.startsWith('image/')) {
    notify('Please select an image file.');
    photoInput.value = '';
    return;
  }
  if (file.size > 15 * 1024 * 1024) {
    notify('Choose an image smaller than 15 MB.');
    photoInput.value = '';
    return;
  }
  try {
    const image = new Image();
    const imageUrl = URL.createObjectURL(file);
    await new Promise((resolve, reject) => {
      image.onload = resolve;
      image.onerror = reject;
      image.src = imageUrl;
    });
    const scale = Math.min(1, 1600 / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(image.naturalWidth * scale);
    canvas.height = Math.round(image.naturalHeight * scale);
    canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
    URL.revokeObjectURL(imageUrl);
    reportPhoto = canvas.toDataURL('image/jpeg', 0.82);
    photoPreviewImage.src = reportPhoto;
    photoPreview.hidden = false;
  } catch {
    notify('That picture could not be opened. Please choose another one.');
  }
});

document.querySelector('#remove-photo').addEventListener('click', () => {
  reportPhoto = '';
  photoInput.value = '';
  photoPreviewImage.removeAttribute('src');
  photoPreview.hidden = true;
});

document.querySelector('#location-button').addEventListener('click', () => {
  if (!navigator.geolocation) {
    locationStatus.textContent = 'Location is not available in this browser.';
    return;
  }
  const locationButton = document.querySelector('#location-button');
  document.querySelector('[name="latitude"]').value = '';
  document.querySelector('[name="longitude"]').value = '';
  locationButton.disabled = true;
  locationStatus.textContent = 'Requesting your location…';
  navigator.geolocation.getCurrentPosition(position => {
    document.querySelector('[name="latitude"]').value = position.coords.latitude;
    document.querySelector('[name="longitude"]').value = position.coords.longitude;
    locationStatus.textContent = `Location ready · ${position.coords.latitude.toFixed(5)}, ${position.coords.longitude.toFixed(5)}`;
    locationButton.disabled = false;
  }, error => {
    const messages = {
      1: 'Location permission was not granted.',
      2: 'Your location could not be determined.',
      3: 'Location request timed out. Try again.',
    };
    locationStatus.textContent = `${messages[error.code] || 'Could not get your location. Try again.'} Location is required to submit.`;
    locationButton.disabled = false;
  }, { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 });
});

document.querySelector('#report-form').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  if (!form.reportValidity()) return;
  if (!form.elements.latitude.value || !form.elements.longitude.value) {
    locationStatus.textContent = 'Location is required. Tap “Use my location” before submitting.';
    document.querySelector('#location-button').focus();
    return;
  }
  const data = Object.fromEntries(new FormData(form).entries());
  data.photo = reportPhoto;
  const submitButton = form.querySelector('[type="submit"]');
  submitButton.disabled = true;
  submitButton.textContent = 'Saving your report…';
  try {
    const response = await fetch('/api/reports', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'The report could not be saved.');
    form.reset();
    document.querySelector('#report-form [name="name"]').readOnly = false;
    reportPhoto = '';
    photoPreviewImage.removeAttribute('src');
    photoPreview.hidden = true;
    locationStatus.textContent = 'Required · Tap to attach your current location.';
    dialogs.report.close();
    notify(`Report received · Reference ${result.id}. Thank you for speaking up.`);
  } catch (error) {
    notify(error.message === 'Failed to fetch' ? 'Could not reach the server. Start it with: python3 server.py' : error.message);
  } finally {
    submitButton.disabled = false;
    submitButton.innerHTML = 'Submit community report <span>↗</span>';
  }
});
document.querySelector('.notification').addEventListener('click', () => notify('You’re all caught up. New community updates will appear here.'));
const menuToggle = document.querySelector('.menu-toggle');
menuToggle.addEventListener('click', () => {
  const nav = document.querySelector('.main-nav');
  nav.classList.toggle('open');
  menuToggle.setAttribute('aria-expanded', nav.classList.contains('open'));
});
document.querySelectorAll('.main-nav a').forEach(link => link.addEventListener('click', () => document.querySelector('.main-nav').classList.remove('open')));

if (new URLSearchParams(window.location.search).get('report') === '1') {
  fetch('/api/me').then(async response => {
    if (!response.ok) {
      window.location.href = '/signin.html?next=report';
      return;
    }
    const { user } = await response.json();
    if (user.role !== 'user') {
      window.location.href = '/admin.html';
      return;
    }
    const nameInput = document.querySelector('#report-form [name="name"]');
    nameInput.value = user.name;
    nameInput.readOnly = true;
    dialogs.report.showModal();
  }).catch(() => notify('Start the site server before submitting a report.'));
}
const requestedContribution = new URLSearchParams(window.location.search);
if (requestedContribution.get('contribute') === '1') openContribution(requestedContribution.get('challenge'));
