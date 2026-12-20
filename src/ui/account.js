// The Account page and its sheets. An account is optional: it adds a backup and, where the server
// offers it and the person agreed, shares a few daily numbers with the Wirdi team.
// The page follows what the server offers at the moment: whether new accounts are open, and
// whether sharing is offered at all. It asks the server each time it opens.
// A password lives in its field only while it is typed. It is handed to src/account and never kept.
import { useState, useEffect, useReducer } from 'preact/hooks';
import { html } from './html.js';
import { Page, Sheet, Row, Toggle, Segments } from './common.js';
import { openPage, openSheet, closeSheet, toast } from './nav.js';
import { account, MIN_PASSWORD } from '../account/index.js';
import { getSession, watchSession } from '../account/session.js';
import { daySummary, progressSummary } from '../account/progress.js';
import { content } from '../content/remote.js';
import { dayKey, longDate } from '../lib/dates.js';
import { t, locale } from '../i18n/index.js';

// Error codes of src/account, and the text key that says each one in plain words.
const NEED = { need_email: 'email', need_email_shape: 'emailShape', need_password: 'password', need_password_length: 'passwordLength', need_password_match: 'passwordMatch', need_consent: 'consent' };
const ERR = {
  network: 'network', unauthorized: 'unauthorized', ended: 'ended', wrong_key: 'wrongKey', rate_limited: 'rateLimited', disabled: 'disabled',
  signup_closed: 'signupClosed', sharing_closed: 'sharingClosed', exists: 'exists', conflict: 'conflict', backup_first: 'backupFirst', too_large: 'tooLarge', busy: 'busy',
  server_error: 'server', bad_request: 'refused', forbidden: 'refused', not_found: 'refused', method_not_allowed: 'refused',
  sharing_off: 'sharingOff', no_backup: 'noBackup', cannot_open: 'cannotOpen', bad_backup: 'badBackup', unsupported: 'unsupported',
};

/** A plain sentence for an error code. The raw error is never shown. */
export function problemText(code) {
  if (NEED[code]) return t(`account.need.${NEED[code]}`, { n: MIN_PASSWORD });
  return t(`account.err.${ERR[code] || 'unknown'}`);
}

const codeOf = (err) => (err && typeof err.code === 'string' ? err.code : 'unknown');
const isDay = (key) => typeof key === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(key);
const dateText = (key) => (isDay(key) ? longDate(key, locale()) : '');

/** Runs one account action for a form: busy while it runs, a plain sentence when it fails. */
function useWork() {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const run = (work, done) => {
    if (busy) return;
    setBusy(true);
    setProblem('');
    Promise.resolve().then(work).then(
      (result) => {
        setBusy(false);
        if (done) done(result);
      },
      (err) => {
        setBusy(false);
        const code = codeOf(err);
        // The server stopped offering this since the page asked: ask again, so the page follows.
        if (code === 'sharing_closed' || code === 'signup_closed') content.check({ force: true });
        if (code === 'ended') {
          // The server ended the sign-in. The page behind now shows the sign-in form.
          closeSheet();
          toast(problemText(code));
        } else setProblem(problemText(code));
      },
    );
  };
  return { busy, problem, run, clear: () => setProblem('') };
}

const Problem = ({ text }) => (text ? html`<p class="notice warn" role="alert">${text}</p>` : null);

function PasswordField({ label, hint, value, onInput, fresh = false }) {
  return html`
    <label>${label}
      <input type="password" dir="ltr" autocomplete=${fresh ? 'new-password' : 'current-password'} value=${value} onInput=${(e) => onInput(e.target.value)} />
      ${hint && html`<small>${hint}</small>`}
    </label>
  `;
}

const PrivacyLink = () => html`<button class="link" onClick=${() => openPage({ name: 'privacy' })}>${t('account.privacyLink')}</button>`;

// --- signed out --------------------------------------------------------------------------------

function SignedOut({ last }) {
  const [mode, setMode] = useState(last ? 'signin' : 'create');
  const [email, setEmail] = useState(last ? last.email : '');
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [agree, setAgree] = useState(false);
  const { busy, problem, run, clear } = useWork();
  const creating = mode === 'create';
  const offers = content.offers();
  // A box that went away comes back unticked: a yes is given to the box that is on the screen.
  useEffect(() => {
    if (!offers.sharing) setAgree(false);
  }, [offers.sharing]);
  const choose = (id) => {
    setMode(id);
    clear();
  };
  const submit = (e) => {
    e.preventDefault();
    if (creating) run(() => account.create({ email, password, again, agree }), () => toast(t('account.created')));
    else {
      run(() => account.signIn({ email, password }), (result) => {
        toast(t('account.welcomeBack'));
        if (result.backup) openSheet({ name: 'accountRestore', offer: true, at: result.backup.at });
      });
    }
  };
  return html`
    <${Page} title=${t('account.title')}>
      <p class="notice">${t('account.lead')}</p>
      ${last && last.ended && html`<p class="notice warn">${t('account.err.ended')}</p>`}
      <div class="card fields">
        <${Segments} value=${mode} options=${[['create', t('account.create')], ['signin', t('account.signIn')]]} onChange=${choose} />
      </div>
      ${creating && !offers.signup
        ? html`<p class="notice">${t('account.signupClosed')}</p>`
        : html`
          <form class="account-form" novalidate onSubmit=${submit}>
            <div class="form">
              <label>${t('account.email')}
                <input type="email" dir="ltr" inputmode="email" autocomplete="email" autocapitalize="none" spellcheck=${false} value=${email} onInput=${(e) => setEmail(e.target.value)} />
              </label>
              <${PasswordField} label=${t('account.password')} hint=${creating ? t('account.passwordHint', { n: MIN_PASSWORD }) : ''} value=${password} onInput=${setPassword} fresh=${creating} />
              ${creating && html`<${PasswordField} label=${t('account.passwordAgain')} value=${again} onInput=${setAgain} fresh=${true} />`}
            </div>
            ${creating && offers.sharing && html`
              <label class="agree">
                <input type="checkbox" checked=${agree} onChange=${(e) => setAgree(e.target.checked)} />
                <span>${t('account.consent')}</span>
              </label>
              <p class="note">${t('account.consentNote')}</p>
            `}
            <p class="note">${t('account.forgetNote')}</p>
            <${Problem} text=${problem} />
            <button class="btn wide" type="submit" disabled=${busy}>${busy ? t('account.working') : creating ? t('account.create') : t('account.signIn')}</button>
          </form>
        `}
      <${PrivacyLink} />
    <//>
  `;
}

// --- signed in ---------------------------------------------------------------------------------

const NUMBERS = ['prayers', 'onTime', 'pages', 'adhkar', 'tasbih'];

function SignedIn({ s }) {
  const { busy, problem, run, clear } = useWork();
  // A message about an earlier failure goes once a backup or a restore went through.
  useEffect(clear, [s.backupVersion]);
  const today = dayKey();
  const numbers = daySummary(today);
  const { streak } = progressSummary(today);
  const offered = content.offers().sharing;
  const choose = () => openSheet({ name: 'accountConflict' });
  // Another phone saved in between: that is a question for the person, not an error to show.
  const orChoose = (err) => {
    if (codeOf(err) !== 'conflict') throw err;
    choose();
    return null;
  };
  const backUp = () => (s.conflict ? choose() : run(() => account.backUp().catch(orChoose), (saved) => saved && toast(t('account.backedUp'))));
  const signOut = () => run(() => account.signOut(), () => toast(t('account.signedOut')));
  let checked = '';
  if (!s.conflict && s.lastResult && isDay(s.syncDay)) {
    checked = s.lastResult === 'ok'
      ? t('account.checkOk', { date: dateText(s.syncDay) })
      : t('account.checkFailed', { date: dateText(s.syncDay), problem: problemText(s.lastResult) });
  }
  return html`
    <${Page} title=${t('account.title')}>
      <div class="card pad account-who">
        <small>${t('account.signedInAs')}</small>
        <strong><span dir="ltr">${s.email}</span></strong>
      </div>

      <section class="block">
        <div class="block-head"><h2>${t('account.backup')}</h2></div>
        <p class="notice">${isDay(s.backupDay) ? t('account.lastBackup', { date: dateText(s.backupDay) }) : t('account.noBackup')}</p>
        ${!!s.conflict && html`
          <div class="notice warn account-choice">
            <span>${t('account.conflictNotice')}</span>
            <button class="btn small" onClick=${choose}>${t('account.choose')}</button>
          </div>
        `}
        <${Problem} text=${problem} />
        <div class="pair">
          <button class="btn ghost" disabled=${busy} onClick=${backUp}>${t('account.backUpNow')}</button>
          <button class="btn ghost" disabled=${busy} onClick=${() => openSheet({ name: 'accountRestore' })}>${t('account.restore')}</button>
        </div>
        <p class="note">${t('account.backupLead')}</p>
        ${checked && html`<p class="note">${checked}</p>`}
      </section>

      <section class="block">
        <div class="block-head"><h2>${t('account.share')}</h2></div>
        ${!offered && html`<p class="notice">${t('account.shareClosed')}</p>`}
        ${!offered && !!s.share && html`
          <div class="card fields">
            <${Toggle} label=${t('account.shareToggle')} hint=${t('account.shareHeld')} value=${true} onChange=${() => openSheet({ name: 'accountShare', on: false })} />
          </div>
        `}
        ${offered && html`
          <div class="card fields">
            <${Toggle} label=${t('account.shareToggle')} hint=${s.share ? t('account.shareOn') : t('account.shareOff')} value=${!!s.share} onChange=${(on) => openSheet({ name: 'accountShare', on })} />
          </div>
          <div class="card pad shared">
            <p class="shared-head">${t('account.numbersHead')}</p>
            ${NUMBERS.map((id) => html`<div class="shared-row" key=${id}><span>${t(`account.num.${id}`)}</span><b dir="ltr">${numbers[id]}</b></div>`)}
            <div class="shared-row"><span>${t('account.num.streak')}</span><b dir="ltr">${streak}</b></div>
          </div>
          ${s.share && html`<p class="note">${isDay(s.sharedDay) ? t('account.lastSent', { date: dateText(s.sharedDay) }) : t('account.notSent')}</p>`}
          <p class="note">${t('account.consentNote')}</p>
        `}
      </section>

      <section class="block">
        <div class="rows card">
          <${Row} icon="shield" title=${t('account.changePassword')} onOpen=${() => openSheet({ name: 'accountPassword' })} />
          <${Row} icon="exit" title=${t('account.signOut')} detail=${t('account.signOutDetail')} onOpen=${signOut} />
          <${Row} icon="trash" title=${t('account.delete')} onOpen=${() => openSheet({ name: 'accountDelete' })} />
        </div>
      </section>
      <${PrivacyLink} />
    <//>
  `;
}

export function AccountPage() {
  const [, redraw] = useReducer((n) => n + 1, 0);
  // The quiet upkeep can finish, or the server can end the sign-in, while this page is open.
  useEffect(() => watchSession(redraw), []);
  // What the server offers can have changed since the daily check: ask as the page opens, and follow the answer.
  useEffect(() => {
    const stop = content.watch(redraw);
    content.check({ force: true });
    return stop;
  }, []);
  const s = getSession();
  return s && s.token ? html`<${SignedIn} s=${s} />` : html`<${SignedOut} last=${s} />`;
}

// --- sheets ------------------------------------------------------------------------------------

/** Asks before the backup replaces what is on this phone. With `sheet.offer` it is the question after signing in. */
export function AccountRestoreSheet({ sheet }) {
  const { busy, problem, run } = useWork();
  const offer = !!sheet.offer;
  const date = offer ? dateText(sheet.at) : '';
  const restore = () => run(() => account.restore(), () => {
    closeSheet();
    toast(t('backup.restored'));
  });
  return html`
    <${Sheet} title=${offer ? t('account.offerTitle') : t('account.restoreTitle')}>
      <p class="note">${date ? t('account.offerNote', { date }) : t('account.restoreNote')}</p>
      <${Problem} text=${problem} />
      <div class="pair">
        <button class="btn ghost" disabled=${busy} onClick=${closeSheet}>${offer ? t('account.notNow') : t('account.cancel')}</button>
        <button class="btn danger" disabled=${busy} onClick=${restore}>${busy ? t('account.working') : t('account.restoreDo')}</button>
      </div>
    <//>
  `;
}

/** Another phone saved a backup this phone has not taken: the person chooses which data stays. */
export function AccountConflictSheet() {
  const { busy, problem, run } = useWork();
  const keep = () => run(() => account.backUp({ keepPhone: true }), () => {
    closeSheet();
    toast(t('account.phoneKept'));
  });
  const take = () => run(() => account.restore(), () => {
    closeSheet();
    toast(t('backup.restored'));
  });
  return html`
    <${Sheet} title=${t('account.conflictTitle')}>
      <p class="note">${t('account.conflictNote')}</p>
      <${Problem} text=${problem} />
      <div class="choices">
        <button class="btn ghost wide" disabled=${busy} onClick=${keep}>${t('account.keepPhone')}</button>
        <button class="btn ghost wide" disabled=${busy} onClick=${take}>${t('account.takeBackup')}</button>
        <button class="link" disabled=${busy} onClick=${closeSheet}>${t('account.notNow')}</button>
      </div>
    <//>
  `;
}

/** Starting to share shows the consent sentence again and needs a clear yes; stopping says what is erased. */
export function AccountShareSheet({ sheet }) {
  const { busy, problem, run } = useWork();
  const on = !!sheet.on;
  const go = () => run(() => account.setSharing(on, on), () => {
    closeSheet();
    toast(on ? t('account.shareStarted') : t('account.shareStopped'));
  });
  return html`
    <${Sheet} title=${on ? t('account.shareOnTitle') : t('account.shareOffTitle')}>
      ${on
        ? html`<p class="consent">${t('account.consent')}</p><p class="note">${t('account.consentNote')}</p>`
        : html`<p class="note">${t('account.shareOffNote')}</p>`}
      <${Problem} text=${problem} />
      <div class="pair">
        <button class="btn ghost" disabled=${busy} onClick=${closeSheet}>${t('account.cancel')}</button>
        <button class=${`btn${on ? '' : ' danger'}`} disabled=${busy} onClick=${go}>${busy ? t('account.working') : on ? t('account.shareOnDo') : t('account.shareOffDo')}</button>
      </div>
    <//>
  `;
}

export function AccountPasswordSheet() {
  const [current, setCurrent] = useState('');
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const { busy, problem, run } = useWork();
  const submit = (e) => {
    e.preventDefault();
    run(() => account.changePassword({ current, password, again }), (result) => {
      closeSheet();
      toast(result.backedUp ? t('account.passwordChanged') : t('account.passwordChangedOnly'));
    });
  };
  return html`
    <${Sheet} title=${t('account.changePassword')}>
      <form class="account-form" novalidate onSubmit=${submit}>
        <div class="form">
          <${PasswordField} label=${t('account.currentPassword')} value=${current} onInput=${setCurrent} />
          <${PasswordField} label=${t('account.newPassword')} hint=${t('account.passwordHint', { n: MIN_PASSWORD })} value=${password} onInput=${setPassword} fresh=${true} />
          <${PasswordField} label=${t('account.newPasswordAgain')} value=${again} onInput=${setAgain} fresh=${true} />
        </div>
        <p class="note">${t('account.passwordNote')}</p>
        <p class="note">${t('account.forgetNote')}</p>
        <${Problem} text=${problem} />
        <button class="btn wide" type="submit" disabled=${busy}>${busy ? t('account.working') : t('account.changePassword')}</button>
      </form>
    <//>
  `;
}

/** Deleting asks for the password and says what is erased. */
export function AccountDeleteSheet() {
  const [password, setPassword] = useState('');
  const { busy, problem, run } = useWork();
  const submit = (e) => {
    e.preventDefault();
    run(() => account.deleteAccount({ password }), () => {
      closeSheet();
      toast(t('account.deleted'));
    });
  };
  return html`
    <${Sheet} title=${t('account.deleteTitle')}>
      <p class="note">${t('account.deleteNote')}</p>
      <form class="account-form" novalidate onSubmit=${submit}>
        <div class="form">
          <${PasswordField} label=${t('account.password')} value=${password} onInput=${setPassword} />
        </div>
        <${Problem} text=${problem} />
        <div class="pair">
          <button class="btn ghost" type="button" disabled=${busy} onClick=${closeSheet}>${t('account.cancel')}</button>
          <button class="btn danger" type="submit" disabled=${busy}>${busy ? t('account.working') : t('account.deleteDo')}</button>
        </div>
      </form>
    <//>
  `;
}
