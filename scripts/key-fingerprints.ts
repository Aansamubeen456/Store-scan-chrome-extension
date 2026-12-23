// `npm run key:fingerprints -- --out <new file outside every repository>` (docs/app-list.md): makes
// the app list's signing key. Never prints the private half.
import { fromRoot, option, runAppList } from './run-app-list.ts';

const out = option('out');
if (out === null) {
  console.error('Usage: npm run key:fingerprints -- --out <new file outside every repository>');
  process.exitCode = 2;
} else {
  await runAppList(({ makeKey }) => {
    const id = makeKey(out, fromRoot('data/update-source.json'));
    process.stdout.write(
      `key:fingerprints — key ${id} made\n` +
        `  Private half: ${out}\n` +
        '  Keep it offline, with two separate backups. Whoever has it can sign lists; if it is\n' +
        '  lost, a new version of Store Scan has to bring a new key.\n' +
        `  Public half: added to data/update-source.json as ${id}\n`,
    );
  });
}
