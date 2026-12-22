// Runs the unmodified extension in Chromium and presses its real toolbar action, so activeTab is the only page access, as for the user.
import http from "node:http";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import QRCode from "qrcode";

const root = path.resolve(import.meta.dirname, "..");
const secret = "otpauth://totp/GitHub:me@example.com?secret=JBSWY3DPEHPK3PXP&issuer=GitHub&digits=8";
const png = (text, options) => QRCode.toBuffer(text, options);
const dataUrl = (text, options) => QRCode.toDataURL(text, options);
const svg = (text) => QRCode.toString(text, { type: "svg", width: 160 });
const htmlTable = (text) => {
  const { size, data } = QRCode.create(text).modules;
  const cell = (dark) => `<td style="width:5px;height:5px;padding:0;background:${dark ? "#000" : "#fff"}"></td>`;
  const rows = Array.from({ length: size }, (_, y) => `<tr>${Array.from({ length: size }, (_, x) => cell(data[y * size + x])).join("")}</tr>`);
  return `<table style="border-collapse:collapse;border-spacing:0">${rows.join("")}</table>`;
};

let base, other;
const pages = {
  "/": async () => `<title>t</title><h1>Setup</h1><style>body>*{margin:12px;float:left}</style>
    <img src="${await dataUrl(secret)}">
    <img src="${other}/cross.png" width="160">
    <canvas id="c" width="160" height="160"></canvas>
    <div>${await svg("from svg")}</div>
    <div style="width:160px;height:160px;background:url(${base}/bg.png) 0/contain"></div>
    <iframe src="${other}/frame" width="200" height="200"></iframe>
    <div id="shadow"></div>
    <div>${htmlTable("from html table")}</div>
    <div style="background:#222"><img src="${await dataUrl("white on transparent", { color: { dark: "#ffffffff", light: "#00000000" } })}"></div>
    <div style="clear:both;height:3000px;float:none"></div>
    <img src="${await dataUrl('{"far":{"down":1}}')}">
    <img src="${other}/unreachable.png" width="160">
    <script>
      const i = new Image(); i.onload = () => c.getContext("2d").drawImage(i, 0, 0, 160, 160); i.src = "/canvas.png";
      document.getElementById("shadow").attachShadow({ mode: "closed" }).innerHTML = '<img src="/shadow.png">';
    </script>`,
  "/none": async () => "<h1>Nothing here</h1><img src='data:image/svg+xml,<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"99\" height=\"99\"/>'>",
  "/frame": async () => `<img src="/inframe.png" width="160">`,
};
const images = {
  "/cross.png": "from another site", "/canvas.png": "from canvas", "/bg.png": "from css background", "/inframe.png": "https://example.com/in?frame=yes",
  "/shadow.png": "from shadow dom", "/unreachable.png": "off-screen from another site",
};
const server = http.createServer(async (req, res) => {
  if (pages[req.url]) return res.setHeader("content-type", "text/html").end(await pages[req.url]());
  if (images[req.url]) return res.setHeader("content-type", "image/png").end(await png(images[req.url]));
  res.writeHead(404).end();
});
await new Promise((resolve) => server.listen(0, resolve));
base = `http://127.0.0.1:${server.address().port}`;
other = `http://localhost:${server.address().port}`;

const profile = fs.mkdtempSync(path.join(os.tmpdir(), "qreader-"));
const extension = path.join(root, "extension");
const context = await chromium.launchPersistentContext(profile, {
  executablePath: process.env.CHROMIUM_PATH,
  headless: false,
  viewport: { width: 1200, height: 800 },
  ignoreDefaultArgs: ["--disable-extensions"],
  args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`, "--enable-unsafe-extension-debugging"],
});
try {
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  const id = new URL(worker.url()).host;
  const cdp = await context.browser().newBrowserCDPSession();

  const run = async (url) => {
    const page = await context.newPage();
    await page.goto(url, { waitUntil: "networkidle" });
    const { targetInfos } = await cdp.send("Target.getTargets", { filter: [{ type: "tab" }] });
    const target = targetInfos.find((t) => t.url === page.url());
    const opened = context.waitForEvent("page");
    await cdp.send("Extensions.triggerAction", { id, targetId: target.targetId });
    const result = await opened;
    const errors = [];
    result.on("pageerror", (e) => errors.push(e.message));
    await result.waitForFunction(() => /^(Found|No QR|Scan failed)/.test(document.getElementById("status").textContent), null, { timeout: 60000 });
    assert.deepEqual(errors, []);
    return result;
  };

  const part = process.argv[2];
  if (part !== "none") await testCodes();
  if (part !== "codes") await testNone();

  async function testCodes() {
    const started = Date.now();
    const result = await run(`${base}/`);
    console.log(`scan took ${Date.now() - started} ms including page load`);
    const texts = [];
    for (const card of await result.locator(".card").all()) {
      await card.click();
      texts.push(await result.locator("#raw .value").textContent());
    }
    console.log(await result.locator("header").innerText());
    const expected = [secret, "from svg", "from html table", "white on transparent", '{"far":{"down":1}}', ...Object.values(images)]
      .filter((text) => text !== images["/unreachable.png"]);
    assert.deepEqual(texts.toSorted(), expected.toSorted());
    assert.match(await result.locator("#note").textContent(), /^Not fully checked: 1 page element\./);

    await result.locator(".card", { hasText: "GitHub: me@example.com" }).click();
    await result.screenshot({ path: process.env.SHOT ?? path.join(profile, "shot.png") });
    await result.locator("tr", { hasText: "Secret" }).locator(".value").click();
    await result.locator(".value[data-feedback=Copied]").waitFor();
    await context.grantPermissions(["clipboard-read"]);
    assert.equal(await result.evaluate(() => navigator.clipboard.readText()), "JBSWY3DPEHPK3PXP");
    await result.close();
    console.log(`ok: ${texts.length} of ${expected.length} codes read, copy works`);
  }

  async function testNone() {
    const none = await run(`${base}/none`);
    assert.equal(await none.locator("#status").textContent(), "No QR code found on this page.");
    const blocked = await run("chrome://version/");
    assert.match(await blocked.locator("header").innerText(), /Chrome does not allow reading this page|could not be scanned/);
    console.log(await blocked.locator("header").innerText());
    console.log("ok: empty page and blocked page reported");
  }
} finally {
  // context.close() alone waits 30 seconds for this browser, so ask the browser itself to quit first.
  const closed = new Promise((resolve) => context.once("close", resolve));
  const session = await context.browser().newBrowserCDPSession();
  await session.send("Browser.close").catch(() => {});
  await closed;
  server.close();
  server.closeAllConnections();
  fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
