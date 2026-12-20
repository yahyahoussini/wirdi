// Puts a folder of build results (pictures, the test app) on the "build-output" branch of the repository,
// so they can be fetched with git. Each folder is replaced by its newest content; other folders are kept.
//   node tools/publish-output.mjs <local-folder> <folder-on-the-branch>
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const [from, to] = process.argv.slice(2);
if (!from || !to || !fs.existsSync(from)) {
  console.log(`nothing to publish from "${from}"`);
  process.exit(0);
}
const git = (args, cwd) => execFileSync('git', args, { cwd, stdio: ['ignore', 'pipe', 'inherit'] }).toString().trim();
// On the build machine the push signs in with the run's own token; elsewhere it uses the checkout's remote.
const token = process.env.GITHUB_TOKEN || '';
const repo = process.env.GITHUB_REPOSITORY || '';
const origin = token && repo ? `https://x-access-token:${token}@github.com/${repo}.git` : git(['config', '--get', 'remote.origin.url'], process.cwd());
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'wirdi-out-'));
const BRANCH = 'build-output';

for (let attempt = 1; attempt <= 4; attempt++) {
  fs.rmSync(work, { recursive: true, force: true });
  fs.mkdirSync(work, { recursive: true });
  git(['init', '-q', '-b', BRANCH], work);
  git(['remote', 'add', 'origin', origin], work);
  git(['config', 'user.name', 'wirdi-build'], work);
  git(['config', 'user.email', 'build@users.noreply.github.com'], work);
  let had = true;
  try {
    execFileSync('git', ['fetch', '-q', '--depth=1', 'origin', BRANCH], { cwd: work, stdio: 'ignore' });
    git(['reset', '-q', '--hard', 'FETCH_HEAD'], work);
  } catch {
    had = false;
  }
  fs.rmSync(path.join(work, to), { recursive: true, force: true });
  fs.cpSync(from, path.join(work, to), { recursive: true });
  fs.writeFileSync(path.join(work, 'README.md'), 'Build results from the Build workflow: screen pictures, the Android test app, emulator pictures.\nThis branch is rewritten by the build machine. Do not work on it.\n');
  git(['add', '-A'], work);
  // One commit only: the branch holds the newest results, not their history.
  const tree = git(['write-tree'], work);
  const commit = git(['commit-tree', tree, '-m', `Build output (${to}) from run ${process.env.GITHUB_RUN_NUMBER || 'local'}`], work);
  try {
    execFileSync('git', ['push', '-q', had ? '--force-with-lease' : '--force', 'origin', `${commit}:refs/heads/${BRANCH}`], { cwd: work, stdio: 'inherit' });
    console.log(`published ${from} to ${BRANCH}/${to}`);
    process.exit(0);
  } catch {
    console.log(`push attempt ${attempt} did not go through, trying again`);
    execFileSync('sleep', [String(3 * attempt)]);
  }
}
console.log('could not publish the build output');
process.exit(0);
