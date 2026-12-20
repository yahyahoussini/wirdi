// The More tab and its pages: Qibla, travel mode, About, Sources, Privacy, Support.
// The Account page it links to is in account.js.
import { useState, useEffect } from 'preact/hooks';
import { html } from './html.js';
import { Icon, Page, Row, Toggle, Segments, Select, Stepper, Rosette, OutLink, placeName } from './common.js';
import { openPage, openSheet } from './nav.js';
import { getState, setSetting, setTravel, setHomeHere } from '../state.js';
import { native } from '../native.js';
import { dayKey, addDays, longDate, daysBetween } from '../lib/dates.js';
import { PRAYERS, qiblaBearing, KAABA } from '../lib/prayer.js';
import { distanceKm } from '../lib/geo.js';
import { travelInfo, RAKAT, SCHOOLS, STAY_LIMIT_DAYS } from '../lib/travel.js';
import { BUILD, hasSupportPage, MAKER_SITE } from '../build-info.js';
import { isSignedIn } from '../account/session.js';
import { hasQuran } from '../quran-text.js';
import { useQuranText } from './quran.js';
import { t, tn, locale } from '../i18n/index.js';

export function MoreTab() {
  const s = getState().settings;
  const travel = travelInfo(s, dayKey());
  const go = (name) => () => openPage({ name });
  return html`
    <div class="screen">
      <header class="top plain"><div class="top-date"><h1>${t('tab.more')}</h1><p>${t('more.lead')}</p></div></header>
      <div class="rows card">
        <${Row} icon="compass" title=${t('qibla.title')} detail=${t('more.qiblaDetail', { place: placeName(s.loc) })} onOpen=${go('qibla')} />
        <${Row} icon="plane" title=${t('travel.title')} detail=${travel.on ? tn('travel.dayN', travel.days) : t('more.travelDetail')} isNow=${travel.on} onOpen=${go('travel')} />
        ${hasQuran() && html`<${Row} icon="chart" title=${t('tab.insights')} detail=${t('more.insightsDetail')} onOpen=${go('insights')} />`}
        <${Row} icon="settings" title=${t('settings.title')} detail=${t('more.settingsDetail')} onOpen=${go('settings')} />
        ${BUILD.hasAccounts && html`<${Row} icon="user" title=${t('account.title')} detail=${isSignedIn() ? t('more.accountOn') : t('more.accountDetail')} onOpen=${go('account')} />`}
      </div>
      <section class="block">
        <div class="rows card">
          <${Row} icon="info" title=${t('about.title')} onOpen=${go('about')} />
          <${Row} icon="book" title=${t('sources.title')} onOpen=${go('sources')} />
          <${Row} icon="shield" title=${t('privacy.title')} onOpen=${go('privacy')} />
          ${hasSupportPage() && html`<${Row} icon="heart" title=${t('support.title')} onOpen=${go('support')} />`}
        </div>
      </section>
      ${!hasQuran() && BUILD.hasNetwork && html`<p class="note">${t('more.quranComing')}</p>`}
      <p class="note">${t('more.coming')}</p>
    </div>
  `;
}

// --- Qibla -----------------------------------------------------------------------------------

const COMPASS_POINTS = ['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw'];
export const compassPoint = (deg) => COMPASS_POINTS[Math.round((((deg % 360) + 360) % 360) / 45) % 8];
const pointKey = (deg) => (compassPoint(deg) === 'n' ? 'compass.north' : `compass.${compassPoint(deg)}`);

export function QiblaPage() {
  const s = getState().settings;
  const bearing = qiblaBearing(s.loc.lat, s.loc.lon);
  const km = Math.round(distanceKm(s.loc, KAABA));
  const [heading, setHeading] = useState(null);
  useEffect(() => {
    const stop = native.watchHeading((h) => setHeading(h));
    return () => stop && stop();
  }, []);
  // With a heading the whole dial turns so that north on the dial is north in the room.
  const turn = heading === null ? 0 : -heading;
  const facing = heading !== null && Math.abs(((bearing - heading + 540) % 360) - 180) <= 4;
  return html`
    <${Page} title=${t('qibla.title')}>
      <div class=${`qibla${facing ? ' is-facing' : ''}`}>
        <svg viewBox="0 0 240 240" role="img" aria-label=${t('qibla.dialLabel', { deg: Math.round(bearing) })}>
          <g transform=${`rotate(${turn.toFixed(1)} 120 120)`}>
            <circle class="qibla-ring" cx="120" cy="120" r="104" />
            ${[0, 45, 90, 135, 180, 225, 270, 315].map((a) => html`<path key=${a} class="qibla-tick" d="M120 20v${a % 90 === 0 ? 14 : 8}" transform=${`rotate(${a} 120 120)`} />`)}
            <text class="qibla-n" x="120" y="54" text-anchor="middle">${t('compass.n')}</text>
            <g transform=${`rotate(${bearing.toFixed(1)} 120 120)`}>
              <path class="qibla-arrow" d="M120 26l13 30h-9v64h-8V56h-9z" />
              <rect class="qibla-kaaba" x="111" y="6" width="18" height="18" rx="3" />
            </g>
          </g>
          <circle class="qibla-hub" cx="120" cy="120" r="6" />
        </svg>
      </div>
      <p class="qibla-big"><span dir="ltr">${Math.round(bearing)}°</span> ${t('qibla.fromNorth', { point: t(pointKey(bearing)) })}</p>
      <p class="qibla-sub">${t('qibla.distance', { km, place: placeName(s.loc) })}</p>
      <p class="notice">${heading === null ? t('qibla.noCompass') : facing ? t('qibla.facing') : t('qibla.turn')}</p>
      <p class="note">${t('qibla.note')}</p>
      <button class="btn ghost wide" onClick=${() => openSheet({ name: 'place' })}><${Icon} name="pin" size=${18} /> ${t('qibla.changePlace')}</button>
    <//>
  `;
}

// --- Travel mode -----------------------------------------------------------------------------

export function TravelPage() {
  const s = getState().settings;
  const today = dayKey();
  const info = travelInfo(s, today);
  const order = s.school ? [s.school, ...SCHOOLS.filter((x) => x !== s.school)] : SCHOOLS;
  const startDaysAgo = info.since ? Math.max(0, daysBetween(info.since, today)) : 0;
  return html`
    <${Page} title=${t('travel.title')}>
      <p class="notice">${t('travel.lead')}</p>
      <div class="card fields">
        <${Toggle} label=${t('travel.toggle')} hint=${info.on ? tn('travel.dayN', info.days) : t('travel.toggleHint')} value=${info.on} onChange=${(v) => setTravel(v, today)} />
        ${info.on && html`
          <${Stepper} label=${t('travel.arrived')} hint=${longDate(info.since, locale())} value=${startDaysAgo} unit=${` ${t('unit.day')}`} min=${0} max=${60} onChange=${(v) => setSetting('travel.since', addDays(today, -v))} />
          <${Segments} label=${t('travel.choice')} value=${s.travel.shorten !== false ? 'short' : 'full'} options=${[['short', t('travel.shorten')], ['full', t('travel.full')]]} onChange=${(v) => setSetting('travel.shorten', v === 'short')} />
        `}
        <${Select} label=${t('settings.schoolLabel')} value=${s.school} options=${[['', t('settings.schoolNone')], ...SCHOOLS.map((id) => [id, t(`school.${id}`)])]} onChange=${(v) => setSetting('school', v)} />
      </div>

      <section class="block">
        <div class="block-head"><h2>${t('travel.rakat')}</h2></div>
        <div class="card pad">
          <div class="rakat">
            <div class="rakat-row rakat-head"><span></span><span>${t('travel.atHome')}</span><span>${t('travel.onJourney')}</span></div>
            ${PRAYERS.map((p) => html`
              <div class=${`rakat-row${RAKAT[p].short !== RAKAT[p].full ? ' is-short' : ''}`} key=${p}>
                <span>${t(`prayer.${p}`)}</span><span>${RAKAT[p].full}</span><span>${RAKAT[p].short}</span>
              </div>
            `)}
          </div>
          <p class="note">${t('travel.rakatNote')}</p>
        </div>
      </section>

      <section class="block">
        <div class="block-head"><h2>${t('travel.home')}</h2></div>
        <div class="card fields">
          <div class="field">
            <span class="field-text"><span>${s.home ? placeName(s.home) : t('travel.noHome')}</span><small>${s.home ? t('travel.kmFromHome', { km: Math.round(info.km), place: placeName(s.loc) }) : ''}</small></span>
            <button class="btn small ghost" onClick=${setHomeHere}>${t('travel.setHome')}</button>
          </div>
        </div>
        <p class="note">${t('travel.distanceNote')}</p>
      </section>

      <section class="block">
        <div class="block-head"><h2>${t('travel.schools')}</h2></div>
        <p class="notice draft">${t('travel.draft')}</p>
        ${order.map((id) => html`
          <div class=${`card pad school${id === s.school ? ' is-mine' : ''}`} key=${id}>
            <h3>${t(`school.${id}`)}${id === s.school && html`<span class="pill">${t('travel.yours')}</span>`}</h3>
            <p>${t(`travel.rule.status.${id}`)}</p>
            <p>${t(`travel.rule.stay.${id}`)}${info.on ? ` ${t('travel.youAreOn', { n: info.days, limit: STAY_LIMIT_DAYS[id] })}` : ''}</p>
            <p>${t(`travel.rule.combine.${id}`)}</p>
          </div>
        `)}
        <p class="note">${t('travel.startsNote')}</p>
        <p class="note">${t('travel.imamNote')}</p>
        <p class="note">${t('travel.sources')}</p>
        <p class="note"><strong>${t('travel.ask')}</strong></p>
      </section>
    <//>
  `;
}

// --- About, Sources, Privacy, Support ---------------------------------------------------------

const DEMO_TILES = Array.from({ length: 12 }, (_, i) => ({ id: `a${i}`, kind: i % 2 ? 'wird' : 'prayer', name: '', done: true }));

export function AboutPage() {
  return html`
    <${Page} title=${t('about.title')}>
      <div class="about-head">
        <${Rosette} tiles=${DEMO_TILES} size=${120} bare=${true} />
        <h2>Wirdi <span lang="ar" dir="rtl">وِرْدِي</span></h2>
        <p dir="ltr">${t('about.version', { version: BUILD.version })}</p>
      </div>
      <div class="card pad">
        <p class="about-maker">${t('about.maker')}</p>
        <${OutLink} url=${MAKER_SITE} cls="btn ghost wide"><${Icon} name="globe" size=${18} /> brandhub.ma<//>
      </div>
      ${BUILD.androidFile && html`
        <div class="card pad">
          <p class="about-maker">${t('about.androidLead')}</p>
          <a class="btn wide" href=${BUILD.androidFile} download="wirdi.apk">${t('about.android')}</a>
          <p class="note">${t('about.androidNote')}</p>
        </div>
      `}
      <p class="note">${t('about.free')}</p>
      <p class="note">${t('about.texts')}</p>
      <p class="note">${t('about.notFatwa')}</p>
    <//>
  `;
}

const SOURCES = ['adhkar', 'prayer', 'cities', 'fonts', 'code', 'facts'];
const TANZIL_SITE = 'https://tanzil.net';

export function SourcesPage() {
  // The notice is the file's own, so the text is read here as the reader reads it.
  const text = useQuranText();
  return html`
    <${Page} title=${t('sources.title')}>
      <p class="notice">${t('sources.lead')}</p>
      ${SOURCES.map((id) => html`
        <div class="card pad source-card" key=${id}>
          <h3>${t(`sources.${id}.title`)}</h3>
          <p>${t(`sources.${id}.text`)}</p>
        </div>
      `)}
      <div class="card pad source-card">
        <h3>${t('sources.quran.title')}</h3>
        <p>${t('sources.quran.text')}</p>
        ${!hasQuran() && html`<p>${t('sources.quran.notYet')}</p>`}
        ${text.standIn && html`<p class="notice warn">${t('mushaf.standIn')}</p>`}
        ${text.ready && text.notice && html`
          <p>${t('sources.quran.noticeLead')}</p>
          <pre class="quran-notice" lang="en" dir="ltr">${text.notice}</pre>
        `}
        <${OutLink} url=${TANZIL_SITE} cls="btn ghost wide"><${Icon} name="globe" size=${18} /> tanzil.net<//>
      </div>
    <//>
  `;
}

// A build without the Account page (a preview) leaves out the two cards that point to it.
const PRIVACY = BUILD.hasAccounts ? ['none', 'account', 'control', 'place', 'stays', 'backup', 'internet'] : ['none', 'place', 'stays', 'backup', 'internet'];

export function PrivacyPage({ onBack }) {
  return html`
    <${Page} title=${t('privacy.title')} onBack=${onBack}>
      <p class="notice">${t('privacy.lead')}</p>
      ${PRIVACY.map((id) => html`
        <div class="card pad source-card" key=${id}>
          <h3>${t(`privacy.${id}.title`)}</h3>
          <p>${t(`privacy.${id}.text`)}</p>
        </div>
      `)}
    <//>
  `;
}

export function SupportPage() {
  return html`
    <${Page} title=${t('support.title')}>
      <div class="about-head"><span class="support-heart"><${Icon} name="heart" size=${44} stroke=${1.6} /></span></div>
      <p class="onboarding-lead">${t('support.lead')}</p>
      <p class="note">${t('support.free')}</p>
      ${BUILD.supportUrl
        ? html`<${OutLink} url=${BUILD.supportUrl}>${t('support.button')}<//>`
        : html`<p class="notice">${t('support.notYet')}</p>`}
      <p class="note">${t('support.dua')}</p>
    <//>
  `;
}
