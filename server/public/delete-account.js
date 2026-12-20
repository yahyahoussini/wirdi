// Erases an account from a browser, for people who no longer have the app. It signs in the same way
// the app does (the password is turned into keys here and never sent), then asks the server to erase.
import { deriveKeys } from './kdf.js';

const form = document.getElementById('form');
const done = document.getElementById('done');
const status = document.getElementById('status');
const button = document.getElementById('go');

function say(text, isError) {
  status.textContent = text;
  status.className = isError ? 'error' : '';
  status.hidden = false;
}

async function call(method, path, body, token) {
  const res = await fetch(`/api/v1${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
  let data = null;
  if (res.status !== 204) {
    try {
      data = await res.json();
    } catch {
      // No JSON in the answer: the status says enough.
    }
  }
  return { status: res.status, data };
}

/** What to tell the person for an answer that is not a success. */
function reason(answer) {
  if (answer.status === 401 || answer.status === 400) return 'The email or the password is not right.';
  if (answer.status === 403 && answer.data && answer.data.error === 'disabled') return 'This account is disabled, so this page cannot erase it. Ask Wirdi support to erase it for you.';
  if (answer.status === 429) return 'Too many tries. Wait ten minutes, then try again.';
  return 'It did not work. Check your connection and try again.';
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const email = document.getElementById('email').value.trim();
  const password = document.getElementById('password').value;
  if (!email || !password) return say('Fill in your email and your password.', true);
  if (!document.getElementById('sure').checked) return say('Tick the box to confirm.', true);

  button.disabled = true;
  say('Checking your password…');
  try {
    const salt = await call('POST', '/accounts/salt', { email });
    if (salt.status !== 200) return say(reason(salt), true);
    const { authKey } = await deriveKeys(password, email, salt.data.salt);
    const session = await call('POST', '/sessions', { email, authKey, platform: 'web' });
    if (session.status !== 200) return say(reason(session), true);
    say('Deleting…');
    const erased = await call('DELETE', '/account', { authKey }, session.data.token);
    if (erased.status !== 204) return say(reason(erased), true);
    form.hidden = true;
    done.hidden = false;
  } catch {
    say('It did not work. Check your connection and try again.', true);
  } finally {
    button.disabled = false;
  }
});
