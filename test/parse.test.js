import test from "node:test";
import assert from "node:assert/strict";
import { parse } from "../extension/parse.js";

const rows = (text) => Object.fromEntries(parse(text).rows.map(([label, value]) => [label, value]));

test("otpauth with defaults filled in", () => {
  const parsed = parse("otpauth://totp/GitHub:me%40example.com?secret=JBSWY3DPEHPK3PXP&issuer=GitHub");
  assert.equal(parsed.kind, "2FA setup code");
  assert.deepEqual(parsed.rows, [
    ["Issuer", "GitHub"], ["Account", "me@example.com"], ["Secret", "JBSWY3DPEHPK3PXP"], ["Type", "TOTP", true],
    ["Digits", "6", true], ["Period (seconds)", "30", true], ["Algorithm", "SHA1", true],
  ]);
});

test("otpauth with other settings", () => {
  const parsed = parse("otpauth://totp/Big%20Co%3Ame?secret=ABC&digits=8&period=60&algorithm=SHA256&image=x");
  assert.deepEqual(parsed.rows.slice(0, 2), [["Issuer", "Big Co"], ["Account", "me"]]);
  assert.deepEqual(parsed.rows.slice(4), [["Digits", "8", false], ["Period (seconds)", "60", false], ["Algorithm", "SHA256", false], ["image", "x"]]);
});

test("hotp shows the counter, not a period", () => {
  const got = rows("otpauth://hotp/me?secret=ABC&counter=0");
  assert.equal(got.Counter, "0");
  assert.equal(got["Period (seconds)"], undefined);
});

test("URL", () => {
  assert.deepEqual(rows("https://example.com:8443/a%20b?x=1&y=two#end"), {
    Scheme: "https", Host: "example.com", Port: "8443", Path: "/a b", x: "1", y: "two", Fragment: "end",
  });
  assert.equal(rows("mailto:a@b.cz?subject=Hi").subject, "Hi");
});

test("a broken percent escape is shown as it is", () => {
  assert.equal(rows("https://example.com/100%").Path, "/100%");
});

test("JSON is flattened", () => {
  assert.deepEqual(rows('{"a":{"b":[1,"two"]},"c":null,"d":{}}'), { "a.b[0]": "1", "a.b[1]": "two", c: "null", d: "{}" });
});

test("Wi-Fi with escaped characters", () => {
  assert.deepEqual(rows(String.raw`WIFI:T:WPA;S:My\;Net;P:a\:b\\c;;`), { Security: "WPA", Network: "My;Net", Password: String.raw`a:b\c` });
});

test("vCard lines", () => {
  assert.equal(rows("BEGIN:VCARD\r\nFN:Jan Novak\r\nTEL;TYPE=CELL:+420123\r\nEND:VCARD")["TEL;TYPE=CELL"], "+420123");
});

test("plain or broken text is not split", () => {
  for (const text of ["hello world", "JBSWY3DPEHPK3PXP", "Note: buy milk", "{broken", "https://"]) assert.equal(parse(text), null, text);
});
