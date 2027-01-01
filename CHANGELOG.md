# Changelog

Notes for users of each release: what to do before updating, what is new, what behaves differently, what was fixed, known problems.

## 1.0.0 (unreleased)

First version, for Chrome and other Chromium browsers.

### New

- Finds the QR codes on the current page when you click the toolbar button, and lists them in a separate window.
- Shows the values inside a code separately: two-factor (TOTP and HOTP) setup codes, web addresses, JSON, Wi-Fi codes and contact cards. The raw text is always
  there too.
- Copies any value with one click.
- Marks two-factor settings that differ from the defaults, so you know what to change in your authenticator app.
- Everything stays in your browser: no network requests, nothing stored, and no access to a page until you click the button.

### Known problems

- A code in an image from another site can only be read while it is visible on the screen. The window says how many elements it could not check.
- On the browser's own pages, such as `chrome://` addresses, only the visible part is checked.
- Copied secrets stay in the Windows clipboard history (Win+V) if you have it switched on.
