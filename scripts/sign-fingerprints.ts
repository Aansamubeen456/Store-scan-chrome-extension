// `npm run sign:fingerprints -- --key <private key> --to <publishing folder>` (docs/app-list.md):
// signs data/fingerprints.json and writes the two files to publish. Sends nothing anywhere.
import { fromRoot, option, runAppList } from './run-app-list.ts';

const keyPath = option('key');
const folder = option('to');
if (keyPath === null || folder === null) {
  console.error('Usage: npm run sign:fingerprints -- --key <private key> --to <publishing folder>');
  process.exitCode = 2;
} else {
  await runAppList(async ({ signList }) => {
    const { keyId, version, changelog } = await signList({
      listPath: fromRoot('data/fingerprints.json'),
      sourcePath: fromRoot('data/update-source.json'),
      keyPath,
      folder,
    });
    process.stdout.write(
      `sign:fingerprints — version ${version} signed with ${keyId}\n` +
        `  Written: fingerprints.json and version.json, in ${folder}\n` +
        `  For its CHANGELOG.md:\n\n${changelog}`,
    );
  });
}
