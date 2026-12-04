const errorBox = document.querySelector('#auth-error');
const loginForm = document.querySelector('#login-form');
const registerForm = document.querySelector('#register-form');
const authParams = new URLSearchParams(location.search);
const validChallenges = new Set(['water', 'agriculture', 'health', 'education', 'environment', 'infrastructure']);
const requestedChallenge = authParams.get('challenge');
const safeNext = authParams.get('next') === 'report'
  ? '/?report=1'
  : authParams.get('next') === 'university'
    ? '/university.html'
  : authParams.get('next') === 'contribute' && validChallenges.has(requestedChallenge)
    ? `/?contribute=1&challenge=${encodeURIComponent(requestedChallenge)}`
    : '/dashboard.html';

function showError(box, message) {
  box.textContent = message;
  box.hidden = false;
}

function selectAuthTab(tab) {
  document.querySelectorAll('[data-auth-tab]').forEach(button => button.classList.toggle('active', button.dataset.authTab === tab));
  loginForm.hidden = tab !== 'login';
  registerForm.hidden = tab !== 'register';
  errorBox.hidden = true;
}

document.querySelectorAll('[data-auth-tab]').forEach(button => button.addEventListener('click', () => selectAuthTab(button.dataset.authTab)));

async function submitAuth(form, endpoint) {
  errorBox.hidden = true;
  const button = form.querySelector('[type="submit"]');
  button.disabled = true;
  button.textContent = 'Please wait…';
  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(Object.fromEntries(new FormData(form).entries())),
    });
    const contentType = response.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      throw new Error('The account API is not running. Restart the site with: python3 server.py');
    }
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Could not complete sign in.');
    window.location.href = safeNext;
  } catch (error) {
    showError(errorBox, error.message === 'Failed to fetch' ? 'Could not reach the server. Start it with: python3 server.py' : error.message);
    button.disabled = false;
    button.textContent = endpoint.endsWith('/register') ? 'Create account ↗' : 'Sign in ↗';
  }
}

loginForm.addEventListener('submit', event => {
  event.preventDefault();
  submitAuth(loginForm, '/api/login');
});
registerForm.addEventListener('submit', event => {
  event.preventDefault();
  submitAuth(registerForm, '/api/register');
});

fetch('/api/me').then(async response => {
  if (!response.ok) return;
  const { user } = await response.json();
  if (user.role === 'user') window.location.href = safeNext;
  if (user.role === 'admin') window.location.href = '/admin.html';
}).catch(() => {});
