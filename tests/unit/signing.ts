// A signing key of the test's own and app lists signed with it (SRS F15), for the unit, browser and
// end-to-end tests: made fresh each run with WebCrypto, so no private key is in the repository.
import type { FingerprintList } from '../../src/core/fingerprints/list';
import type { ListKey } from '../../src/core/fingerprints/source';

export interface TestSigner {
  publicKey: ListKey;
  /** The published file's text for these exact bytes. */
  envelope(payload: string, keyId?: string): Promise<string>;
}

const base64 = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes));

export async function testSigner(): Promise<TestSigner> {
  const pair = (await crypto.subtle.generateKey('Ed25519', true, [
    'sign',
    'verify',
  ])) as CryptoKeyPair;
  const { x = '' } = await crypto.subtle.exportKey('jwk', pair.publicKey);
  return {
    publicKey: { kty: 'OKP', crv: 'Ed25519', x },
    async envelope(payload, keyId = 'k1') {
      const bytes = new TextEncoder().encode(payload);
      const signature = await crypto.subtle.sign('Ed25519', pair.privateKey, bytes);
      return JSON.stringify({
        keyId,
        payload: base64(bytes),
        signature: base64(new Uint8Array(signature)),
      });
    },
  };
}

/** The same file with one letter of its list changed and the signature left as it was. */
export function tampered(envelope: string): string {
  const file = JSON.parse(envelope) as { payload: string };
  const changed = atob(file.payload).replace('Test App', 'Fake App');
  if (btoa(changed) === file.payload) throw new Error('nothing to tamper with');
  return JSON.stringify({ ...file, payload: btoa(changed) });
}

/** A small valid list; `version` 900 is newer than any we ship. */
export const testList = (more: Partial<FingerprintList> = {}): FingerprintList => ({
  version: 900,
  publishedAt: '2026-12-23',
  compatibleExtensionVersions: { min: '0.0.1' },
  apps: [
    {
      id: 'test-app',
      name: 'Test App',
      maker: 'Test Maker',
      category: 'other',
      byShopify: false,
      patterns: { addresses: ['cdn.test-app.test/'], extensions: [], globals: [], markers: [] },
      checkedAt: '2026-12-23',
    },
  ],
  themes: [],
  ...more,
});
