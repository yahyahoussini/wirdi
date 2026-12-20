// The settings, read once from the environment. Each has a default, so the server starts with none set.
import path from 'node:path';

const isOn = (value, fallback) => {
  if (value === undefined || value === '') return fallback;
  return !['0', 'false', 'no', 'off'].includes(String(value).toLowerCase());
};

export function fromEnv(env = process.env) {
  const port = env.PORT === undefined || env.PORT === '' ? 8787 : Number(env.PORT);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('PORT must be a number from 0 to 65535.');
  return {
    port,
    bind: env.BIND || undefined,
    dataDir: path.resolve(env.WIRDI_DATA || './data'),
    appHost: env.APP_HOST || 'wirdi.brandhubos.cloud',
    adminHost: env.ADMIN_HOST || 'admin.wirdi.brandhubos.cloud',
    appDir: path.resolve(env.APP_DIR || './dist/web'),
    trustProxy: isOn(env.TRUST_PROXY, true),
    allowSignup: isOn(env.ALLOW_SIGNUP, true),
    // Off unless the owner switches it on himself: shared progress is sensitive data (see the README).
    allowSharing: isOn(env.ALLOW_SHARING, false),
  };
}
