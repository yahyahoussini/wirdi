// Starts the server from the environment. See the README for the settings.
import { createApp } from './app.js';
import { fromEnv } from './config.js';

const config = fromEnv(process.env);
const app = createApp(config);

app.server.on('error', (err) => {
  console.error(`The server could not start (${err.code || err.name}). Is port ${config.port} already in use?`);
  process.exit(1);
});

app.server.listen(config.port, config.bind, () => {
  const admins = app.store.q.listAdmins.all().length;
  console.log(`Wirdi server ${app.config.version} listening on port ${app.server.address().port}`);
  console.log(`  app:   ${app.config.appHost}   admin: ${app.config.adminHost}`);
  console.log(`  new accounts: ${app.config.allowSignup ? 'open' : 'closed'}   shared progress: ${app.config.allowSharing ? 'open' : 'closed (ALLOW_SHARING=0)'}`);
  if (!admins) console.log('  No admin yet. Make one with: node server/src/cli.js admin:create you@example.com');
});

// Stop cleanly when the system asks, so the database file is closed properly.
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => {
    app.close().then(() => process.exit(0));
  });
}
