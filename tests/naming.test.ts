import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
/** Everything a user can read a name in: pages, the installable-app manifest, and both store apps. */
const VISIBLE = ['index.html', 'public/how.html', 'public/privacy.html', 'public/support.html', 'public/manifest.webmanifest', 'android/app/src/main/res/values/strings.xml', 'ios/App/App/Info.plist', 'capacitor.config.ts', 'src/main.ts', 'src/share.ts'];
// The web address and the code repository still carry the first name. They are addresses, not the app's name.
const withoutAddresses = (text: string) => text.replace(/[\w./:-]*safeforme-app[\w./#-]*/g, '');

describe('the app is called Greenlit everywhere a user can see a name', () => {
  it('no earlier name is left in anything a user reads', () => {
    for (const file of VISIBLE) {
      const text = withoutAddresses(read(file));
      expect(text, file).not.toMatch(/safe\s?for\s?me|safe\s?scan(?!\.)|yuka/i);
    }
  });
  it('the name shown under the icon is Greenlit on the web, Android and iPhone', () => {
    expect(JSON.parse(read('public/manifest.webmanifest'))).toMatchObject({ name: 'Greenlit', short_name: 'Greenlit' });
    expect(read('android/app/src/main/res/values/strings.xml')).toContain('<string name="app_name">Greenlit</string>');
    expect(read('ios/App/App/Info.plist')).toMatch(/<key>CFBundleDisplayName<\/key>\s*<string>Greenlit<\/string>/);
    expect(read('capacitor.config.ts')).toContain("appName: 'Greenlit'");
    expect(read('index.html')).toMatch(/<title>Greenlit\b/);
  });
  it('storage keys and the app ID are deliberately unchanged, so nobody loses their data or their install', () => {
    expect(read('src/storage.ts')).toContain("profile: 'safescan.profile.v1'");
    expect(read('capacitor.config.ts')).toContain("appId: 'io.github.yoginoit39.greenlit'");
  });
});
