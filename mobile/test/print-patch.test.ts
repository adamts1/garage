import { readFileSync } from 'fs';
import { join } from 'path';
import { describe, expect, it } from 'vitest';

/* patches/expo-print+57.0.1.patch turns JavaScript on in Android's print
   WebView, and the work order's one-page fit is a script. But Expo links most
   of its own modules into an Android build as ready-made binaries, and a
   binary does not see a patch to the source. Builds up to and including 19
   shipped the binary: the patch was applied on EAS and then ignored, the fit
   never ran, and the signature lines went onto a second sheet (seen on a
   Samsung tablet, 2026-11-30).

   `buildFromSource` in package.json is what makes the patch take effect. These
   tests fail if one is kept without the other. */
const root = join(__dirname, '..');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const patch = readFileSync(join(root, 'patches', 'expo-print+57.0.1.patch'), 'utf8');

describe('the expo-print patch reaches the Android build', () => {
  it('the patch still turns JavaScript on', () => {
    expect(patch).toContain('settings.javaScriptEnabled = true');
  });

  it('expo-print is compiled from source on Android, so the patch is used', () => {
    expect(pkg.expo?.autolinking?.android?.buildFromSource).toContain('expo-print');
  });
});
