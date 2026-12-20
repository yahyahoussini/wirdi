// Checks of what callers send. Each gives back the clean value or stops the request with a plain message.
import { bad } from './http.js';
import { isDay } from './days.js';

export const LANGS = ['en', 'fr', 'ar'];
export const PLATFORMS = ['android', 'ios', 'web'];

const EMAIL = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

/**
 * An email in lower case. Plain ASCII only: the app builds its keys from the lower-case email, and
 * other alphabets do not lower-case the same way on every phone, which would lock a person out.
 */
export function email(value) {
  if (typeof value !== 'string' || value.length > 254 || !/^[\x21-\x7e]+$/.test(value)) throw bad('The email address is not valid.');
  const clean = value.toLowerCase();
  if (!EMAIL.test(clean)) throw bad('The email address is not valid.');
  return clean;
}

/** Exactly `length` lower-case hex characters. */
export function hex(value, length, name) {
  if (typeof value !== 'string' || value.length !== length || !/^[0-9a-f]+$/.test(value)) {
    throw bad(`${name} must be ${length} lower-case hex characters.`);
  }
  return value;
}

export function oneOf(value, list, name) {
  if (typeof value !== 'string' || !list.includes(value)) throw bad(`${name} must be one of: ${list.join(', ')}.`);
  return value;
}

export function whole(value, min, max, name) {
  if (!Number.isInteger(value) || value < min || value > max) throw bad(`${name} must be a whole number from ${min} to ${max}.`);
  return value;
}

export function day(value, name) {
  if (!isDay(value)) throw bad(`${name} must be a day written as YYYY-MM-DD.`);
  return value;
}
