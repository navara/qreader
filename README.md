# QReader

A Chrome extension that finds the QR codes on the current page and shows what is in them, so you can copy the values. Made for setting up two-factor codes in a
desktop authenticator app that cannot scan the screen. Everything happens in your browser; nothing is stored or sent anywhere.

Works in Chrome and other Chromium browsers, version 116 or later.

## Use

Click the QReader button on a page with a QR code. A window opens with the codes it found on the left and the values of the selected one on the right. Click a
value to copy it.

- Two-factor setup codes (`otpauth://`) are split into issuer, account, secret, type, digits, period and algorithm. Settings that differ from the defaults are
  marked.
- Web addresses, JSON, Wi-Fi codes and contact cards are split into their parts too. The raw text is always shown.

QReader can see a page only after you click its button, and only that page.

## Install

1. Download `qreader-<version>.zip` from the [latest release](https://github.com/navara/qreader/releases/latest) and unzip it somewhere permanent, or clone this
   repository.
2. Open `chrome://extensions` and switch on "Developer mode".
3. Press "Load unpacked" and pick the unzipped `qreader-<version>` folder, or `extension` in the clone.

To update, replace the folder's contents with the new version and press the reload arrow on the extension's card.

## Development

```bash
npm install
npm test
npm run test:browser
npm run pack
```

`npm run test:browser` needs `CHROMIUM_PATH=<path to chrome.exe>` of a full Chromium, such as Playwright's. `npm run icons` redraws the icons. Pushing a tag
`v<version>` publishes a release with the zip and the version's notes from `CHANGELOG.md`. A tag that does not match `extension/manifest.json` or has no notes
is refused.

## Credits and license

QR codes are decoded with [jsQR](https://github.com/cozmo/jsQR) 1.4.0, included unmodified under the
[Apache License 2.0](extension/vendor/jsQR.LICENSE).

QReader is free software under the GNU General Public License, version 3 or later; see [LICENSE](LICENSE).
