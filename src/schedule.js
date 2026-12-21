// Plans the reminders and hands them to the phone. The phone only rings them: every word is chosen here,
// so reminders arrive in the person's language.
import { getState, day } from './state.js';
import { native } from './native.js';
import { dayKey, addDays, atTime, clock } from './lib/dates.js';
import { PRAYERS, timesFor, isValidTime } from './lib/prayer.js';
import { itemsOf } from './content/index.js';
import { dhikrOfDay, themesOf } from './lib/daily.js';
import { adhkarText, pageText, nextPage } from './lib/readable.js';
import { quranText, hasQuran, loadQuran } from './quran-text.js';
import { surahsOnPage, surah } from './lib/quran.js';
import { factOfDay, factText } from './lib/facts.js';
import { content } from './content/remote.js';
import { t, lang } from './i18n/index.js';

export const HORIZON_DAYS = 60;
/** iPhone keeps only the 64 soonest pending notifications of an app; stay under it there. */
export const IOS_LIMIT = 60;
const MIN = 60000;

/**
 * The reminders from `now` on. A reminder is left out once its item is logged for its day.
 * `limit` keeps only the soonest ones and ends with a nudge to open the app so the plan is renewed.
 */
export function plan(now = new Date(), { days = HORIZON_DAYS, limit = 0 } = {}) {
  const state = getState();
  const { settings, onboarded } = state;
  if (!onboarded) return { v: 1, made: now.getTime(), items: [] };
  const r = settings.remind;
  const use12 = settings.clock12;
  let items = [];
  const today = dayKey(now);
  const add = (at, item) => {
    if (!isValidTime(at)) return;
    const ms = at.getTime();
    if (ms > now.getTime() + 5000) items.push({ t: ms, ...item });
  };
  // Opened out, a reminder holds the words themselves, so they can be read without the app.
  const times = (n) => t('notif.times', { n });
  const moreDuas = (n) => t('notif.moreInApp', { n });
  const setText = {};
  for (const id of ['morning', 'evening', 'sleep']) setText[id] = adhkarText(id, id === 'sleep' ? 'full' : settings.adhkarMode, times, moreDuas).text;
  // The Quran page: the next unread page, then one page further for each day after, as for someone
  // who keeps up. Opening the app plans again from the page that is really next.
  const withPages = settings.quranPages === 604 && hasQuran() && quranText.ready;
  let quranAt = state.quran.page;
  const moreAyahs = (n) => t('notif.moreAyahs', { n });
  const nMorning = itemsOf('morning', settings.adhkarMode).length;
  const nEvening = itemsOf('evening', settings.adhkarMode).length;
  const nSleep = itemsOf('sleep').length;
  const facts = content.facts();

  for (let i = 0; i < days; i++) {
    const key = addDays(today, i);
    const times = timesFor(settings, key);
    const d = day(key);
    if (r.prayers) {
      for (const p of PRAYERS) {
        if (d.p[p]) continue;
        add(times[p], {
          id: `p:${p}`, ch: 'prayer', title: `${t(`prayer.${p}`)} ${clock(times[p], use12)}`, body: t('notif.prayer.body'), route: 'today',
          act: { label: t('notif.prayed'), type: 'prayer', key: p, date: key },
        });
      }
    }
    if (r.morning && !(d.a.morning && d.a.morning.done) && isValidTime(times.fajr)) {
      add(new Date(times.fajr.getTime() + r.morningAfter * MIN), {
        id: 'a:morning', ch: 'wird', title: t('set.morning'), body: t('notif.morning.body', { n: nMorning }), route: 'session/morning',
        big: setText.morning, act: { label: t('notif.readThem'), type: 'set', key: 'morning', date: key },
      });
    }
    if (settings.track.duha && r.duha && !d.x.duha && isValidTime(times.sunrise)) {
      add(new Date(times.sunrise.getTime() + r.duhaAfter * MIN), {
        id: 'x:duha', ch: 'wird', title: t('notif.duha.title'), body: t('notif.duha.body', { time: clock(times.dhuhr, use12) }), route: 'today',
        act: { label: t('notif.prayed'), type: 'extra', key: 'duha', date: key },
      });
    }
    if (r.evening && !(d.a.evening && d.a.evening.done) && isValidTime(times.asr)) {
      add(new Date(times.asr.getTime() + r.eveningAfter * MIN), {
        id: 'a:evening', ch: 'wird', title: t('set.evening'), body: t('notif.evening.body', { n: nEvening }), route: 'session/evening',
        big: setText.evening, act: { label: t('notif.readThem'), type: 'set', key: 'evening', date: key },
      });
    }
    if (r.quran && !d.q.length) {
      const at = atTime(key, r.quranAt);
      if (withPages) {
        const page = quranAt;
        const name = surah(surahsOnPage(page)[0]).arabic;
        add(at, {
          id: 'q:page', ch: 'wird', title: t('notif.quran.pageTitle', { page, surah: name }), body: t('notif.quran.bodyText'), route: 'quran',
          big: pageText(page, quranText.ayahs, moreAyahs).text,
          act: { label: t('notif.readIt'), type: 'quran', key: 'page', date: key, page },
        });
        if (at.getTime() > now.getTime() + 5000) quranAt = nextPage(quranAt);
      } else {
        add(at, {
          id: 'q:page', ch: 'wird', title: t('notif.quran.title'), body: t('notif.quran.body'), route: 'quran',
          act: { label: t('notif.readIt'), type: 'quran', key: 'page', date: key },
        });
      }
    }
    if (r.daily) {
      const pick = dhikrOfDay(key, themesOf(r));
      if (pick) {
        add(atTime(key, r.dailyAt), {
          id: 'd:daily', ch: 'wird', title: `${t('daily.title')} · ${pick.title}`, body: pick.item.ar,
          // The phone shows this when the reminder is opened out: the dhikr, its meaning, its source.
          big: [pick.item.ar, pick.item.meaning, pick.item.ref].filter(Boolean).join('\n\n'), route: 'dhikr',
        });
      }
    }
    if (r.fact) {
      // Only on days that have a fact: with none published, nothing is planned.
      const fact = factOfDay(key, facts);
      const said = fact && factText(fact, lang());
      if (said) {
        add(atTime(key, r.factAt), {
          id: 'f:fact', ch: 'wird', title: t('fact.title'), body: said.text,
          // Opened out, the reminder shows the fact whole, with its source.
          big: [said.text, fact.source].filter(Boolean).join('\n\n'), route: 'fact',
        });
      }
    }
    if (r.sleep && !(d.a.sleep && d.a.sleep.done)) {
      add(atTime(key, r.sleepAt), {
        id: 'a:sleep', ch: 'wird', title: t('set.sleep'), body: t('notif.sleep.body', { n: nSleep }), route: 'session/sleep',
        big: setText.sleep, act: { label: t('notif.readThem'), type: 'set', key: 'sleep', date: key },
      });
    }
  }

  items.sort((a, b) => a.t - b.t);
  const renew = { id: 'sys:renew', ch: 'wird', title: t('notif.renew.title'), body: t('notif.renew.body'), route: 'today' };
  if (limit && items.length > limit - 1) {
    items = items.slice(0, limit - 1);
    items.push({ t: items[items.length - 1].t + 30 * MIN, ...renew });
  } else {
    const end = atTime(addDays(today, days - 1), '12:00').getTime();
    if (end > now.getTime() + 5000) items.push({ t: end, ...renew });
    items.sort((a, b) => a.t - b.t);
  }
  return { v: 1, made: now.getTime(), channels: { prayer: t('notif.channel.prayer'), wird: t('notif.channel.wird') }, items };
}

let timer = 0;

/** Re-plan soon. Calls made close together are folded into one. */
export function scheduleSoon() {
  clearTimeout(timer);
  timer = setTimeout(scheduleNow, 600);
}

export function scheduleNow() {
  clearTimeout(timer);
  timer = 0;
  const { days, limit } = native.horizon();
  native._testText = t('notif.test.body');
  native.scheduleAll(JSON.stringify(plan(new Date(), { days, limit })));
  // The Quran reminder carries the page itself once the text has been read: read it, then plan again.
  const { settings, onboarded } = getState();
  if (onboarded && settings.remind.quran && settings.quranPages === 604 && hasQuran() && !quranText.ready && !reading) {
    reading = true;
    loadQuran().then(scheduleSoon, () => {}).finally(() => {
      reading = false;
    });
  }
}
let reading = false;
