// Values fixed when the app is built. The store builds leave the Support page out:
// Google Play cannot take money for a developer in Morocco, and Apple allows a tip only as an in-app purchase.
/* global __VERSION__, __TARGET__, __SUPPORT_URL__ */
export const BUILD = {
  version: typeof __VERSION__ !== 'undefined' ? __VERSION__ : 'dev',
  /** 'web', 'direct' (Android file from the website), 'play' or 'appstore' */
  target: typeof __TARGET__ !== 'undefined' ? __TARGET__ : 'web',
  supportUrl: typeof __SUPPORT_URL__ !== 'undefined' ? __SUPPORT_URL__ : '',
};
export const hasSupportPage = () => BUILD.target === 'web' || BUILD.target === 'direct';
export const MAKER_SITE = 'https://brandhub.ma';
