// Insights: the last 30 days.
import { html } from './html.js';
import { Icon } from './common.js';
import { closePage } from './nav.js';
import { getState, day } from '../state.js';
import { dayKey, lastDays, shortDate } from '../lib/dates.js';
import { PRAYERS } from '../lib/prayer.js';
import { dayScore, streak, allFivePrayed, quranRead, bothAdhkar, prayerTally, counterTotals, countDays, percent, prayed, EXTRAS } from '../lib/summary.js';
import { tasbihList } from '../content/index.js';
import { t, tn, locale } from '../i18n/index.js';

const DAYS = 30;

function PrayerGrid({ keys }) {
  return html`
    <div class="grid" role="img" aria-label=${t('insights.gridLabel')}>
      ${PRAYERS.map((p) => html`
        <div class="grid-row" key=${p}>
          <span class="grid-name">${t(`prayer.${p}`)}</span>
          <span class="grid-cells">${keys.map((key) => html`<i key=${key} class=${`cell is-${day(key).p[p] || 'blank'}`}></i>`)}</span>
        </div>
      `)}
      <div class="grid-row grid-axis"><span class="grid-name"></span><span class="grid-ends"><span>${shortDate(keys[0], locale())}</span><span>${t('tab.today')}</span></span></div>
    </div>
  `;
}

const Stat = ({ value, label }) => html`<div class="stat"><strong>${value}</strong><span>${label}</span></div>`;
const Per = ({ label, n, of, wide = false, count = null }) => html`
  <div class=${`per-row${wide ? ' wide' : ''}`}><span>${label}</span><span class="per-track"><span style=${`width:${percent(n, of)}%`}></span></span><span class="per-n">${count === null ? t('common.nOf', { n, total: of }) : count}</span></div>
`;

export function InsightsTab({ now, asPage = false }) {
  const state = getState();
  const s = state.settings;
  const today = dayKey(now);
  const keys = lastDays(today, DAYS);
  const tally = prayerTally(keys);
  const totals = counterTotals(keys);
  const phrases = [...tasbihList(), ...state.tasbih.custom].filter((p) => totals[p.key]).sort((a, b) => totals[b.key] - totals[a.key]);
  const top = phrases.length ? totals[phrases[0].key] : 0;
  const setDays = (id) => countDays(keys, (key) => !!(day(key).a[id] && day(key).a[id].done));
  const pagesRead = keys.reduce((sum, key) => sum + day(key).q.length, 0);
  const average = Math.round((keys.reduce((sum, key) => { const sc = dayScore(key); return sum + sc.done / sc.total; }, 0) / DAYS) * 100);
  const extras = EXTRAS.filter((id) => s.track[id]);
  const page = state.quran.page;
  const wird = [
    [t('set.morning'), setDays('morning')], [t('set.evening'), setDays('evening')], [t('set.sleep'), setDays('sleep')],
    [t('item.quranPage'), countDays(keys, quranRead)],
    [t('insights.istighfarGoal'), countDays(keys, (key) => (day(key).t['t-istighfar'] || 0) >= s.istighfarTarget)],
    ...extras.map((id) => [t(`extra.${id}`), countDays(keys, (key) => !!day(key).x[id])]),
  ];
  return html`
    <div class="screen">
      ${asPage
        ? html`<header class="session-top">
            <button class="round" aria-label=${t('common.back')} onClick=${closePage}><${Icon} name="prev" /></button>
            <div class="session-title"><h1>${t('tab.insights')}</h1></div>
            <span class="round ghost" aria-hidden="true"></span>
          </header>`
        : html`<header class="top plain"><div class="top-date"><h1>${t('tab.insights')}</h1><p>${t('insights.lead')}</p></div></header>`}

      <section class="block">
        <div class="stats three">
          <${Stat} value=${`${average}%`} label=${t('insights.avg')} />
          <${Stat} value=${streak(allFivePrayed, today)} label=${t('insights.streakPrayers')} />
          <${Stat} value=${pagesRead} label=${t('insights.pagesRead')} />
        </div>
      </section>

      <section class="block">
        <div class="block-head"><h2>${t('today.prayers')}</h2></div>
        <div class="card pad">
          <${PrayerGrid} keys=${keys} />
          <div class="legend">
            <span><i class="cell is-on"></i>${t('insights.onTime')} ${percent(tally.on, tally.total)}%</span>
            <span><i class="cell is-late"></i>${t('insights.late')} ${percent(tally.late, tally.total)}%</span>
            <span><i class="cell is-missed"></i>${t('insights.missed')} ${percent(tally.missed, tally.total)}%</span>
            <span><i class="cell is-blank"></i>${t('insights.notLogged')} ${percent(tally.blank, tally.total)}%</span>
          </div>
          <div class="per">
            ${PRAYERS.map((p) => html`<${Per} key=${p} label=${t(`prayer.${p}`)} n=${countDays(keys, (key) => prayed(day(key).p[p]))} of=${DAYS} />`)}
          </div>
        </div>
      </section>

      <section class="block">
        <div class="block-head"><h2>${t('insights.dailyWird')}</h2><p>${t('insights.daysOutOf', { days: DAYS })}</p></div>
        <div class="card pad per">
          ${wird.map(([label, n]) => html`<${Per} key=${label} label=${label} n=${n} of=${DAYS} wide=${true} />`)}
        </div>
        <div class="stats two">
          <${Stat} value=${streak(quranRead, today)} label=${t('insights.streakQuran')} />
          <${Stat} value=${streak(bothAdhkar, today)} label=${t('insights.streakAdhkar')} />
        </div>
      </section>

      <section class="block">
        <div class="block-head"><h2>${t('insights.quran')}</h2></div>
        <div class="card pad">
          <p class="quran-page small">${t('quran.page', { page })}<span> ${t('quran.ofPages', { pages: s.quranPages })}</span></p>
          <div class="meter"><span style=${`width:${((page - 1) / s.quranPages) * 100}%`}></span></div>
          <p class="note">${state.quran.rounds ? `${tn('insights.completed', state.quran.rounds)} ` : ''}${tn('insights.pagesLeft', s.quranPages - page + 1)}</p>
        </div>
      </section>

      <section class="block">
        <div class="block-head"><h2>${t('insights.counterTitle')}</h2><p>${t('insights.totalsFor', { days: DAYS })}</p></div>
        <div class="card pad per">
          ${phrases.length === 0 && html`<p class="note">${t('insights.nothingCounted')}</p>`}
          ${phrases.map((p) => html`<${Per} key=${p.key} label=${p.custom ? p.ar : p.title} n=${totals[p.key]} of=${top} wide=${true} count=${totals[p.key]} />`)}
        </div>
      </section>
    </div>
  `;
}
