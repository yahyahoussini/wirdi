// Values fixed when the app is built. The store builds leave the Support page out:
// Google Play cannot take money for a developer in Morocco, and Apple allows a tip only as an in-app purchase.
/* global __VERSION__, __TARGET__, __SUPPORT_URL__, __HAS_QURAN__, __API_URL__, __HAS_ACCOUNTS__ */
export const BUILD = {
  version: typeof __VERSION__ !== 'undefined' ? __VERSION__ : 'dev',
  /** 'web', 'direct' (Android file from the website), 'play' or 'appstore' */
  target: typeof __TARGET__ !== 'undefined' ? __TARGET__ : 'web',
  supportUrl: typeof __SUPPORT_URL__ !== 'undefined' ? __SUPPORT_URL__ : '',
  /** True when the Quran text file is part of this build. Without it the reader is left out. */
  hasQuran: typeof __HAS_QURAN__ !== 'undefined' ? !!__HAS_QURAN__ : false,
  /** Where the optional account lives. No call goes there while nobody is signed in. */
  apiUrl: typeof __API_URL__ !== 'undefined' ? __API_URL__ : 'https://wirdi.brandhubos.cloud',
  /** False in a preview build: a preview page has no network, so the Account page is left out. */
  hasAccounts: typeof __HAS_ACCOUNTS__ !== 'undefined' ? !!__HAS_ACCOUNTS__ : true,
};
export const hasSupportPage = () => BUILD.target === 'web' || BUILD.target === 'direct';
export const MAKER_SITE = 'https://brandhub.ma';
