// Choosing the place the prayer times are for: the phone's position, or a city from the offline list.
import { useState } from 'preact/hooks';
import { html } from './html.js';
import { Icon, Sheet, placeName } from './common.js';
import { closeSheet, toast } from './nav.js';
import { getState, applyPosition, setCity } from '../state.js';
import { native } from '../native.js';
import { searchCities } from '../lib/geo.js';
import { t } from '../i18n/index.js';

/**
 * Reads the phone's position and applies it. Returns 'first', 'moved' or 'same';
 * rejects with 'denied', 'unavailable' or 'timeout'.
 */
export function locate(options) {
  return native.getPosition(options).then((pos) => applyPosition(pos));
}

/** On opening the app: if the place follows the phone, check quietly whether it has moved. */
export function refreshPlaceQuietly() {
  const { settings, onboarded } = getState();
  if (!onboarded || settings.loc.mode !== 'auto' || !native.canLocate()) return;
  locate({ quiet: true }).then(
    (result) => {
      if (result === 'moved') toast(t('place.updated', { place: placeName(getState().settings.loc) }));
    },
    () => {},
  );
}

const errorText = (code) => t(code === 'denied' ? 'place.denied' : code === 'timeout' ? 'place.timeout' : 'place.unavailable');

/** The two ways to set the place, used by the sheet and by the first-start screen. */
export function PlacePicker({ onPicked }) {
  const s = getState().settings;
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const results = searchCities(query, 8, s.loc.country);
  const useMine = () => {
    setBusy(true);
    setError('');
    locate().then(
      () => {
        setBusy(false);
        onPicked && onPicked();
      },
      (code) => {
        setBusy(false);
        setError(errorText(code));
      },
    );
  };
  const pick = (city) => {
    setCity(city);
    setQuery('');
    onPicked && onPicked();
  };
  return html`
    <div class="place">
      ${native.canLocate() && html`
        <button class="btn wide" disabled=${busy} onClick=${useMine}><${Icon} name="target" size=${18} /> ${busy ? t('place.locating') : t('place.useMine')}</button>
      `}
      ${error && html`<p class="notice">${error}</p>`}
      <label class="search">
        <${Icon} name="search" size=${18} />
        <input type="search" dir="auto" value=${query} onInput=${(e) => setQuery(e.target.value)} placeholder=${t('place.search')} aria-label=${t('place.search')} />
      </label>
      ${query.trim().length >= 2 && html`
        <div class="results">
          ${results.length === 0 && html`<p class="note">${t('place.none')}</p>`}
          ${results.map((c) => html`
            <button key=${`${c.name}${c.lat}`} class="result" onClick=${() => pick(c)}>
              <span>${placeName(c)}</span><small>${c.country}</small>
            </button>
          `)}
        </div>
      `}
    </div>
  `;
}

export function PlaceSheet() {
  const s = getState().settings;
  return html`
    <${Sheet} title=${t('place.title')}>
      <p class="place-now"><${Icon} name="pin" size=${18} /> <strong>${placeName(s.loc)}</strong> <span>${s.loc.mode === 'auto' ? t('place.modeAuto') : t('place.modeManual')}</span></p>
      <${PlacePicker} onPicked=${closeSheet} />
      <p class="note">${t('place.note')}</p>
    <//>
  `;
}
