// Splits a QR code's text into { kind, title?, rows: [[label, value, isDefault?]] }. Returns null when there is nothing to split.
export function parse(text) {
  const trimmed = text.trim();
  return parseJson(trimmed) ?? parseWifi(trimmed) ?? parseUrl(trimmed) ?? parseLines(trimmed);
}

function parseJson(text) {
  if (!/^[[{]/.test(text)) return null;
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  const rows = [];
  const walk = (value, path) => {
    if (value !== null && typeof value === "object" && Object.keys(value).length) {
      for (const [key, child] of Object.entries(value)) {
        walk(child, Array.isArray(value) ? `${path}[${key}]` : path ? `${path}.${key}` : key);
      }
    } else {
      rows.push([path || "(empty)", typeof value === "string" ? value : JSON.stringify(value)]);
    }
  };
  walk(data, "");
  return { kind: "JSON", rows };
}

function parseWifi(text) {
  if (!/^WIFI:/i.test(text)) return null;
  const names = { S: "Network", P: "Password", T: "Security", H: "Hidden" };
  const rows = [];
  // Values escape ; , : " and \ with a backslash.
  for (const [, key, value] of text.slice(5).matchAll(/([A-Za-z0-9]+):((?:\\.|[^\\;])*);/g)) {
    rows.push([names[key.toUpperCase()] ?? key, value.replace(/\\(.)/g, "$1")]);
  }
  return rows.length ? { kind: "Wi-Fi", rows } : null;
}

function parseUrl(text) {
  if (!/^([a-z][a-z0-9+.-]*:\/\/|(mailto|tel|sms|smsto|geo|bitcoin):)\S/i.test(text)) return null;
  let url;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.protocol === "otpauth:") return parseOtp(url);

  const rows = [["Scheme", url.protocol.slice(0, -1)]];
  if (url.username) rows.push(["User", decode(url.username)]);
  if (url.password) rows.push(["Password", decode(url.password)]);
  if (url.hostname) rows.push(["Host", url.hostname]);
  if (url.port) rows.push(["Port", url.port]);
  if (url.pathname && url.pathname !== "/") rows.push(["Path", decode(url.pathname)]);
  for (const [key, value] of url.searchParams) rows.push([key, value]);
  if (url.hash) rows.push(["Fragment", decode(url.hash.slice(1))]);
  return { kind: "URL", rows };
}

function parseOtp(url) {
  const params = new Map([...url.searchParams].map(([key, value]) => [key.toLowerCase(), value]));
  const take = (key) => {
    const value = params.get(key);
    params.delete(key);
    return value;
  };
  const type = url.hostname.toLowerCase();
  const label = decode(url.pathname.replace(/^\//, ""));
  const colon = label.indexOf(":");
  const issuer = take("issuer") || (colon < 0 ? "" : label.slice(0, colon).trim());

  const rows = [];
  const add = (name, value) => value && rows.push([name, value]);
  const addWithDefault = (name, value, fallback) => rows.push([name, value || fallback, !value || value.toUpperCase() === fallback]);
  add("Issuer", issuer);
  const account = label.slice(colon + 1).trim();
  add("Account", account);
  add("Secret", take("secret"));
  addWithDefault("Type", type.toUpperCase(), "TOTP");
  addWithDefault("Digits", take("digits"), "6");
  if (type === "hotp") add("Counter", take("counter"));
  else addWithDefault("Period (seconds)", take("period"), "30");
  addWithDefault("Algorithm", take("algorithm"), "SHA1");
  for (const [key, value] of params) add(key, value);
  return { kind: "2FA setup code", title: [issuer, account].filter(Boolean).join(": "), rows };
}

// Covers vCard, calendar events and similar "NAME:value" text.
function parseLines(text) {
  const lines = text.split(/\r?\n/).filter((line) => line.trim());
  const rows = lines.map((line) => line.match(/^([\w;=., -]{1,60}?):\s*(.*)$/)?.slice(1));
  return lines.length > 1 && rows.every(Boolean) ? { kind: "Text fields", rows } : null;
}

function decode(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}
