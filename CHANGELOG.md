# Changelog

Notes for users of each release: what to do before updating, what is new, what behaves differently, what was fixed, known problems.

## 1.0.1 (2027-01-01)

Fixes from a security and bug review. Needs Chrome 130 or later, because older versions split two-factor codes wrongly.

### New

- A card says when its code is in an embedded frame, outside the visible part of the page, or may not be visible at all. Codes you can see come first, and a
  hidden one is never selected by itself. A very small code may be marked as hidden by mistake.
- The window says when embedded frames could only be read where visible.

### Behaves differently

- A scan stops after 30 seconds and says how many page elements it did not fully check. The window stays usable in the meantime.
- In incognito, the result window opens in incognito too.

### Fixed

- Switching tabs right after the click could list a code from the other tab.
- Nothing happened on a page that never finished loading.
- One unusual image or form on the page could end the scan early.
- Long numbers in JSON were rounded, the last field of some Wi-Fi codes was missing, and separate lines could be joined into one address.
- Repeated values in a two-factor code are all shown, and text that is not UTF-8 is no longer cut off.

### Known problems

- A code in an embedded frame smaller than 50 pixels is not marked as coming from a frame.
- Pages with many small pictures can take longer to finish, but codes you can see are still listed first.

## 1.0.0 (2027-01-01)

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
