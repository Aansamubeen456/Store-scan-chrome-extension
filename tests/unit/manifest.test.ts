import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  buildManifest,
  extensionIdFromKey,
  toChromeVersion,
  type Manifest,
} from '../../scripts/manifest';

const manifest = JSON.parse(readFileSync('manifest.json', 'utf8')) as Manifest;

describe('[D61] manifest version from package.json', () => {
  it('keeps a plain x.y.z version as it is', () => {
    expect(toChromeVersion('1.2.3')).toEqual({ version: '1.2.3' });
  });

  it('puts the numeric part of a labelled version in version and the label in version_name', () => {
    expect(toChromeVersion('1.0.0-beta.1')).toEqual({
      version: '1.0.0',
      version_name: '1.0.0-beta.1',
    });
  });

  it.each(['1.2', '1.2.3.4', 'v1.2.3', '1.2.x', '70000.0.0'])('refuses "%s"', (bad) => {
    expect(() => toChromeVersion(bad)).toThrow();
  });

  it('writes the package version into the built manifest', () => {
    const built = buildManifest(manifest, '0.4.0-rc.2');
    expect(built.version).toBe('0.4.0');
    expect(built.version_name).toBe('0.4.0-rc.2');
  });
});

describe('[D61] shipped permissions equal SRS B9 exactly', () => {
  it('requests exactly the install-time permissions B9 lists', () => {
    expect(manifest.permissions).toEqual([
      'activeTab',
      'scripting',
      'sidePanel',
      'contextMenus',
      'storage',
      'unlimitedStorage',
      'downloads',
      'offscreen',
    ]);
  });

  it('has no host permissions at install, only optional ones asked per job', () => {
    expect(manifest.host_permissions).toBeUndefined();
    expect(manifest.optional_host_permissions).toEqual(['https://*/*', 'http://*/*']);
  });

  it('never runs content scripts on every site', () => {
    expect(manifest.content_scripts).toBeUndefined();
  });
});

describe('[D54] nothing outside the extension can reach it', () => {
  it('declares externally_connectable empty', () => {
    expect(manifest.externally_connectable).toEqual({ ids: [], matches: [] });
  });

  it('has no web-accessible resources', () => {
    expect(manifest.web_accessible_resources).toBeUndefined();
  });

  it('allows only its own scripts on its pages (§11.1)', () => {
    expect(manifest.content_security_policy).toEqual({
      extension_pages: "script-src 'self'; object-src 'self';",
    });
  });
});

describe('[D35] the icon to click', () => {
  it('has one of its own, each file a PNG of the size it is named for', () => {
    const { default_icon: toolbar } = manifest.action as { default_icon: Record<string, string> };
    const icons = manifest.icons as Record<string, string>;
    expect(Object.keys(icons)).toEqual(['16', '32', '48', '128']);
    expect(icons).toMatchObject(toolbar);
    for (const [size, path] of Object.entries(icons)) {
      const png = readFileSync(`public/${path}`);
      expect(png.subarray(1, 4).toString('latin1')).toBe('PNG');
      // The header's width and height.
      expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([Number(size), Number(size)]);
    }
  });
});

describe('[D1] minimum Chrome and incognito', () => {
  it('requires Chrome 142 and stays out of incognito', () => {
    expect(manifest.minimum_chrome_version).toBe('142');
    expect(manifest.incognito).toBe('not_allowed');
  });
});

describe('[D22] fixed extension ID', () => {
  it('derives the team extension ID from the manifest key', () => {
    expect(manifest.key).toBeTypeOf('string');
    expect(extensionIdFromKey(manifest.key as string)).toBe('kjkphjoblogmhmifkiocdfffjiajlhjf');
  });
});
