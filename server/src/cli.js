// Admins are made here, by hand, on the machine that runs the server. None exists until this is run.
//   node server/src/cli.js admin:create <email>
//   node server/src/cli.js admin:list
//   node server/src/cli.js admin:remove <email>
import { fromEnv } from './config.js';
import { openDb } from './db.js';
import { addAdmin, removeAdmin, MIN_PASSWORD } from './admin.js';

const USAGE = `Usage:
  node server/src/cli.js admin:create <email>   make an admin (asks for the password, at least ${MIN_PASSWORD} characters)
  node server/src/cli.js admin:list             show the admins
  node server/src/cli.js admin:remove <email>   remove an admin and end their sessions
The database is the one in WIRDI_DATA (default ./data). Without a terminal, admin:create reads the
password from the environment variable WIRDI_ADMIN_PASSWORD.`;

// Characters that arrived after an Enter (two lines pasted at once): kept for the next question.
let leftover = '';

/** Reads a line from the terminal without showing it. */
function askHidden(question) {
  return new Promise((resolve, reject) => {
    const input = process.stdin;
    let value = '';
    const stop = () => {
      input.setRawMode(false);
      input.pause();
      input.off('data', onData);
      process.stderr.write('\n');
    };
    const onData = (chunk) => {
      const chars = Array.from(chunk);
      for (let i = 0; i < chars.length; i++) {
        const ch = chars[i];
        if (ch === '\r' || ch === '\n' || ch === '\u0004') {
          leftover = chars.slice(i + 1).join('').replace(/^\n/, '');
          stop();
          return resolve(value);
        }
        if (ch === '\u0003') {
          stop();
          return reject(new Error('Stopped.'));
        }
        if (ch === '\u007f' || ch === '\b') value = Array.from(value).slice(0, -1).join('');
        else if (ch >= ' ') value += ch;
      }
    };
    process.stderr.write(question);
    input.setEncoding('utf8');
    input.setRawMode(true);
    input.resume();
    input.on('data', onData);
    if (leftover) {
      const waiting = leftover;
      leftover = '';
      onData(waiting);
    }
  });
}

async function readPassword() {
  if (process.stdin.isTTY) {
    const first = await askHidden(`Password (at least ${MIN_PASSWORD} characters): `);
    const second = await askHidden('The same password again: ');
    if (first !== second) throw new Error('The two passwords are not the same.');
    return first;
  }
  const fromEnvironment = process.env.WIRDI_ADMIN_PASSWORD;
  if (!fromEnvironment) throw new Error('No terminal to ask on. Put the password in WIRDI_ADMIN_PASSWORD.');
  return fromEnvironment;
}

async function main(argv) {
  const [command, email] = argv;
  if (!['admin:create', 'admin:list', 'admin:remove'].includes(command) || (command !== 'admin:list' && !email)) {
    console.error(USAGE);
    return 2;
  }
  const store = openDb(fromEnv(process.env).dataDir);
  try {
    if (command === 'admin:list') {
      const admins = store.q.listAdmins.all();
      if (!admins.length) console.log('No admin yet.');
      for (const admin of admins) console.log(`${admin.email}  (since ${new Date(admin.created_at).toISOString().slice(0, 10)})`);
      return 0;
    }
    if (command === 'admin:remove') {
      if (!removeAdmin(store, email)) {
        console.error('There is no admin with this email.');
        return 1;
      }
      console.log('Admin removed.');
      return 0;
    }
    // Checked before asking, so nobody types a password for nothing.
    if (store.q.adminByEmail.get(String(email).toLowerCase())) {
      console.error('This admin exists already. Remove it first to set a new password.');
      return 1;
    }
    const created = await addAdmin(store, email, await readPassword());
    console.log(`Admin created: ${created}`);
    return 0;
  } catch (err) {
    console.error(err.message);
    return 1;
  } finally {
    store.db.close();
  }
}

process.exitCode = await main(process.argv.slice(2));
