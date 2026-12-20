// Distances, the offline city list, and country guesses. Nothing here uses the network.
import CITIES from '../content/cities.json';

const RAD = Math.PI / 180;

/** Great-circle distance in km between two {lat, lon} points (haversine, mean Earth radius). */
export function distanceKm(a, b) {
  if (!a || !b) return 0;
  const dLat = (b.lat - a.lat) * RAD;
  const dLon = (b.lon - a.lon) * RAD;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.min(1, Math.sqrt(s)));
}

const asCity = (row) => ({ name: row[0], country: row[1], lat: row[2], lon: row[3] });

/** The listed city closest to a position, or null when none is within `maxKm`. */
export function nearestCity(lat, lon, maxKm = 80) {
  let best = null;
  let bestKm = Infinity;
  const here = { lat, lon };
  for (const row of CITIES) {
    if (Math.abs(row[2] - lat) > 2) continue; // cheap skip: more than about 220 km north or south
    const km = distanceKm(here, { lat: row[2], lon: row[3] });
    if (km < bestKm) {
      bestKm = km;
      best = row;
    }
  }
  return best && bestKm <= maxKm ? { ...asCity(best), km: bestKm } : null;
}

const fold = (s) =>
  String(s)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** Cities whose name starts with, then contains, the query. The list is sorted by population already. */
export function searchCities(query, limit = 12, preferCountry = '') {
  const q = fold(query);
  if (q.length < 2) return [];
  const starts = [];
  const contains = [];
  for (const row of CITIES) {
    const name = fold(row[0]);
    if (name.startsWith(q)) starts.push(row);
    else if (name.includes(q)) contains.push(row);
    if (starts.length >= limit * 4) break;
  }
  const rank = (rows) => (preferCountry ? [...rows.filter((r) => r[1] === preferCountry), ...rows.filter((r) => r[1] !== preferCountry)] : rows);
  return [...rank(starts), ...rank(contains)].slice(0, limit).map(asCity);
}

export function citiesOf(country) {
  return CITIES.filter((r) => r[1] === country).map(asCity).sort((a, b) => a.name.localeCompare(b.name));
}

// Time zones that name one country with its own prayer-time convention in the app.
const TZ_COUNTRY = {
  'Africa/Casablanca': 'MA', 'Africa/El_Aaiun': 'MA', 'Africa/Algiers': 'DZ', 'Africa/Tunis': 'TN', 'Africa/Tripoli': 'LY',
  'Africa/Nouakchott': 'MR', 'Africa/Cairo': 'EG', 'Asia/Riyadh': 'SA', 'Asia/Dubai': 'AE', 'Asia/Kuwait': 'KW', 'Asia/Qatar': 'QA',
  'Asia/Bahrain': 'BH', 'Asia/Muscat': 'OM', 'Asia/Karachi': 'PK', 'Asia/Kolkata': 'IN', 'Asia/Calcutta': 'IN', 'Asia/Dhaka': 'BD',
  'Asia/Kabul': 'AF', 'Asia/Singapore': 'SG', 'Asia/Kuala_Lumpur': 'MY', 'Asia/Kuching': 'MY', 'Asia/Jakarta': 'ID', 'Asia/Makassar': 'ID',
  'Asia/Jayapura': 'ID', 'Asia/Pontianak': 'ID', 'Asia/Brunei': 'BN', 'Europe/Istanbul': 'TR', 'Asia/Istanbul': 'TR', 'Asia/Tehran': 'IR',
  'America/New_York': 'US', 'America/Chicago': 'US', 'America/Denver': 'US', 'America/Los_Angeles': 'US', 'America/Phoenix': 'US',
  'America/Detroit': 'US', 'America/Anchorage': 'US', 'Pacific/Honolulu': 'US', 'America/Toronto': 'CA', 'America/Vancouver': 'CA',
  'America/Edmonton': 'CA', 'America/Winnipeg': 'CA', 'America/Halifax': 'CA', 'America/Montreal': 'CA',
  'Europe/Paris': 'FR', 'Europe/Brussels': 'BE', 'Europe/London': 'GB', 'Europe/Madrid': 'ES', 'Europe/Amsterdam': 'NL', 'Europe/Berlin': 'DE', 'Europe/Rome': 'IT',
};

/** Country code for a time-zone name, or '' when the app has no entry for it. */
export function countryFromTimeZone(tz) {
  return TZ_COUNTRY[tz] || '';
}

export function deviceTimeZone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || '';
  } catch {
    return '';
  }
}

/** Best guess of the country for a position: the nearest listed city, else the phone's time zone. */
export function countryFor(lat, lon) {
  const city = nearestCity(lat, lon, 150);
  return city ? city.country : countryFromTimeZone(deviceTimeZone());
}

/** A short label for a position: the nearest city within reach, else rounded coordinates. */
export function placeLabel(lat, lon) {
  const city = nearestCity(lat, lon, 60);
  if (city) return { name: city.name, country: city.country };
  return { name: `${lat.toFixed(2)}, ${lon.toFixed(2)}`, country: countryFromTimeZone(deviceTimeZone()) };
}

/** The most populous listed city of a country, or null. */
export function biggestCityOf(country) {
  const row = CITIES.find((r) => r[1] === country);
  return row ? asCity(row) : null;
}
