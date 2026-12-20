// Values fixed when the app is built. The store builds leave the Support page out:
// Google Play cannot take money for a developer in Morocco, and Apple allows a tip only as an in-app purchase.
/* global __ANDROID_FILE__ */
/* global __VERSION__, __TARGET__, __SUPPORT_URL__, __HAS_QURAN__, __API_URL__, __HAS_NETWORK__ */
// False in a preview build: a preview page has no network.
const network = typeof __HAS_NETWORK__ !== 'undefined' ? !!__HAS_NETWORK__ : true;
export const BUILD = {
  version: typeof __VERSION__ !== 'undefined' ? __VERSION__ : 'dev',
  /** 'web', 'direct' (Android file from the website), 'play' or 'appstore' */
  target: typeof __TARGET__ !== 'undefined' ? __TARGET__ : 'web',
  supportUrl: typeof __SUPPORT_URL__ !== 'undefined' ? __SUPPORT_URL__ : '',
  /** On the website: the path of the signed Android file, or '' when this build has none. */
  androidFile: typeof __ANDROID_FILE__ !== 'undefined' ? __ANDROID_FILE__ : '',
  /**
   * True when the Quran text file is part of this build. A build without it shows the reader once
   * the text has been taken from the server: ask hasQuran() in quran-text.js, not this value.
   */
  hasQuran: typeof __HAS_QURAN__ !== 'undefined' ? !!__HAS_QURAN__ : false,
  /**
   * The Wirdi server. Once a day the app asks it what it has for every phone (the Quran text, the
   * daily facts); that request carries no sign-in. The optional account lives there too.
   */
  apiUrl: typeof __API_URL__ !== 'undefined' ? __API_URL__ : 'https://wirdi.brandhubos.cloud',
  /** May this build call the server at all? Without it nothing is asked and nothing is taken from there. */
  hasNetwork: network,
  /** The Account page needs the server, so it follows the same rule. */
  hasAccounts: network,
};
export const hasSupportPage = () => BUILD.target === 'web' || BUILD.target === 'direct';
export const MAKER_SITE = 'https://brandhub.ma';
