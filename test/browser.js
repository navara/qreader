// Runs the unmodified extension in Chromium and presses its real toolbar action, so activeTab is the only page access, as for the user.
import http from "node:http";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { PNG } from "pngjs";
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
const box = (inner) => `<div style="position:relative;display:inline-block;margin:4px">${inner}</div>`;
const far = '<div style="height:3000px"></div>';
const thinPng = (() => {
  const image = new PNG({ width: 5000, height: 1 });
  image.data.fill(255);
  return PNG.sync.write(image);
})();
const noisePage = (size, count, style, code) => `<style>img.n{${style}}</style><script>
    const c = document.createElement("canvas"); c.width = c.height = ${size};
    const x = c.getContext("2d"), d = x.createImageData(${size}, ${size});
    for (let i = 0; i < d.data.length; i += 4) d.data.set([...Array(3).fill(Math.random() < 0.5 ? 0 : 255), 255], i);
    x.putImageData(d, 0, 0);
    c.toBlob((b) => { const u = URL.createObjectURL(b); for (const i of document.querySelectorAll("img.n")) i.src = u; });
  </script>${'<img class="n">'.repeat(count)}<img src="${code}">`;
// Pages that try to break, mislead or stall the scan.
Object.assign(pages, {
  "/a": async () => `<h1>A</h1><img src="${await dataUrl("code of tab A")}">`,
  "/b": async () => `<h1>B</h1><img src="${await dataUrl("code of tab B")}">`,
  "/thin": async () => `<img src="/thin.png" style="width:60px;height:60px"><img src="${await dataUrl("after thin image")}">`,
  "/corner": async () => `<img src="${await dataUrl("next to sliver")}">
    <div style="position:fixed;left:calc(100% - 0.3px);top:calc(100% - 0.3px);width:100px;height:100px;background:url(/bg.png)"></div>`,
  "/clobber": async () => `<form style="width:300px"><input name="matches"><input name="getBoundingClientRect"><input name="childElementCount"></form>
    <img src="${await dataUrl("near form")}">${far}<img src="${await dataUrl("far from form")}">`,
  "/hidden": async () => `<img style="opacity:0;position:absolute;left:0;top:0" src="${await dataUrl("invisible")}"><h1>x</h1>
    <div style="position:relative"><img src="${await dataUrl("covered")}"><div style="position:absolute;inset:0;background:#fff"></div></div>
    <img src="${await dataUrl("really visible")}">`,
  // Every "inv" code cannot be seen by the user.
  "/disguised": async () => `<body style="background:#fff">
    ${box(`<img style="opacity:0.01" src="${await dataUrl("inv opacity")}">`)}
    ${box(`<img src="${await dataUrl("inv click-through cover")}"><div style="position:absolute;inset:0;background:#fff;pointer-events:none"></div>`)}
    <div style="background:#fff;display:inline-block"><img style="position:relative;z-index:-1" src="${await dataUrl("inv behind")}"></div>
    ${box(`<img style="filter:opacity(0)" src="${await dataUrl("inv filter")}">`)}
    <div style="width:1px;height:1px;overflow:hidden;display:inline-block"><img src="${await dataUrl("inv clipped")}"></div>
    ${box(`<img width="90" src="${await dataUrl("seen under glass")}"><div style="position:absolute;inset:0"></div>`)}
    <br><img src="${await dataUrl("plainly visible")}">`,
  "/wrapper": async () => `<div style="background:url(/thin.png);padding:20px"><iframe src="${other}/ad" width="300" height="300"></iframe>
    <object data="${other}/inner" width="300" height="200"></object></div><img src="${await dataUrl("own code")}">`,
  "/ad": async () => `<img src="${await dataUrl("code of an ad")}">`,
  "/unreadable": async () => `${box(`<img src="${other}/cross.png" width="160"><div style="position:absolute;inset:0;background:#fff"></div>`)}
    <img src="${await dataUrl("plain code")}">`,
  // The planted code is faint and over the edge or moving, the real one is further down.
  "/edge": async () => `<img style="position:absolute;left:-3px;top:0;opacity:0.01" src="${await dataUrl("inv edge")}">
    <img id="m" style="position:absolute;left:300px;top:0;opacity:0.01" src="${await dataUrl("inv moving")}">${far}<img src="${await dataUrl("real below")}">
    <script>let x = 0; setInterval(() => (m.style.left = 300 + (x = (x + 3) % 300) + "px"), 10);</script>`,
  "/ghost": async () => [["hidden", "visibility:hidden"], ["clear", "pointer-events:none"]].map(([name, style]) => box(`<img src="/${name}.png">
    <iframe src="${other}/empty" style="position:absolute;inset:0;width:100%;height:100%;border:0;${style}"></iframe>`)).join(""),
  "/empty": async () => "",
  "/pictures": async () => `<object data="/hidden.png" width="160" height="160"></object><embed src="/clear.png" width="160" height="160">`,
  "/unreadable2": async () => `${box(`<img src="${other}/cross.png" width="160">
    <div style="position:absolute;inset:0;background:#fff;pointer-events:none"></div>`)}<img src="${await dataUrl("plain code")}">`,
  "/smallnoise": async () => noisePage(900, 100, "width:50px;height:50px", await dataUrl("after small noise")),
  "/frames": async () => `<img src="${await dataUrl("top")}"><iframe src="${other}/inner" width="300" height="200"></iframe>
    <iframe src="${base}/inner2" width="300" height="200"></iframe>`,
  "/inner": async () => `<p>x</p><img src="${await dataUrl("seen in foreign frame")}" width="150">${far}<img src="${await dataUrl("deep in foreign frame")}">`,
  "/inner2": async () => `<p>x</p>${far}<img src="${await dataUrl("deep in own frame")}">`,
  "/latin1": async () => `<img src="${await dataUrl([{ data: "12345", mode: "numeric" }, { data: new Uint8Array([0x63, 0x61, 0x66, 0xe9]), mode: "byte" }])}">`,
  "/moving": async () => `<img id="m" src="${other}/cross.png" width="160" style="position:absolute;left:0;top:0"><script>
      let x = 0; setInterval(() => (m.style.left = (x = (x + 3) % 900) + "px"), 10);</script>`,
  "/noise": async () => noisePage(2000, 50, "width:60px", await dataUrl("behind the noise")),
});
const images = {
  "/cross.png": "from another site", "/canvas.png": "from canvas", "/bg.png": "from css background", "/inframe.png": "https://example.com/in?frame=yes",
  "/shadow.png": "from shadow dom", "/unreachable.png": "off-screen from another site",
  "/hidden.png": "code one", "/clear.png": "code two",
};
const server = http.createServer(async (req, res) => {
  // Responses that never end.
  if (req.url === "/hang") return res.setHeader("content-type", "text/html").write(`<img src="${await dataUrl("on hanging page")}">${" ".repeat(2000)}`);
  if (req.url === "/hangframe") {
    return res.setHeader("content-type", "text/html").end(`<img src="${await dataUrl("above hanging frame")}"><iframe src="/hang"></iframe>`);
  }
  if (req.url === "/thin.png") return res.setHeader("content-type", "image/png").end(thinPng);
  if (pages[req.url]) return res.setHeader("content-type", "text/html").end(await pages[req.url]());
  if (images[req.url]) return res.setHeader("content-type", "image/png").end(await png(images[req.url]));
  res.writeHead(404).end();
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
base = `http://127.0.0.1:${server.address().port}`;
other = `http://localhost:${server.address().port}`;

const profile = fs.mkdtempSync(path.join(os.tmpdir(), "qreader-"));
const extension = path.join(root, "extension");
const launch = () => chromium.launchPersistentContext(profile, {
  executablePath: process.env.CHROMIUM_PATH,
  headless: false,
  viewport: { width: 1200, height: 800 },
  ignoreDefaultArgs: ["--disable-extensions"],
  args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`, "--enable-unsafe-extension-debugging"],
});
// context.close() alone waits 30 seconds for this browser, so ask the browser itself to quit first.
const quit = async () => {
  const closed = new Promise((resolve) => context.once("close", resolve));
  const session = await context.browser().newBrowserCDPSession();
  await session.send("Browser.close").catch(() => {});
  await closed;
};
let context = await launch();
try {
  let worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  const id = new URL(worker.url()).host;
  let cdp = await context.browser().newBrowserCDPSession();

  const click = async (page) => {
    const { targetInfos } = await cdp.send("Target.getTargets", { filter: [{ type: "tab" }] });
    const target = targetInfos.find((t) => t.url === page.url());
    const opened = context.waitForEvent("page", { timeout: 10000 });
    await cdp.send("Extensions.triggerAction", { id, targetId: target.targetId });
    return opened;
  };
  const finished = async (result) => {
    const errors = [];
    result.on("pageerror", (e) => errors.push(e.message));
    await result.waitForFunction(() => /^(Found|No QR|Scan failed)/.test(document.getElementById("status").textContent), null, { timeout: 55000 });
    assert.deepEqual(errors, []);
    return result;
  };
  const open = async (url, waitUntil = "networkidle") => {
    const page = await context.newPage();
    await page.goto(url, { waitUntil });
    // A page that never finishes still needs a moment to show its content.
    if (waitUntil === "commit") await page.waitForTimeout(1500);
    return page;
  };
  const run = async (url, waitUntil) => finished(await click(await open(url, waitUntil)));
  const textsOf = async (result) => {
    const texts = [];
    for (const card of await result.locator(".card").all()) {
      await card.click();
      texts.push(await result.locator("#raw .value").textContent());
    }
    return texts;
  };
  const noteOf = (result) => result.locator("#note").textContent();

  const part = process.argv[2];
  const parts = {
    codes: testCodes, none: testNone, hostile: testHostile, noise: testNoise, smallnoise: () => testNoise("/smallnoise", "after small noise"),
    tabs: testTabs, incognito: testIncognito,
  };
  for (const [name, test] of Object.entries(parts)) if (!part || part === name) await test();

  async function testCodes() {
    const started = Date.now();
    const result = await run(`${base}/`);
    console.log(`scan took ${Date.now() - started} ms including page load`);
    const texts = await textsOf(result);
    console.log(await result.locator("header").innerText());
    const expected = [secret, "from svg", "from html table", "white on transparent", '{"far":{"down":1}}', ...Object.values(images)]
      .filter((text) => ![images["/unreachable.png"], "code one", "code two"].includes(text));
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
    assert.match(await blocked.locator("header").innerText(), /this page cannot be read|could not be scanned/);
    console.log(await blocked.locator("header").innerText());
    console.log("ok: empty page and blocked page reported");
  }

  async function testHostile() {
    for (const [url, code, waitUntil] of [["/hang", "on hanging page", "commit"], ["/hangframe", "above hanging frame", "commit"],
      ["/thin", "after thin image"], ["/corner", "next to sliver"]]) {
      assert.ok((await textsOf(await run(base + url, waitUntil))).includes(code), url);
    }
    const clobber = await run(`${base}/clobber`);
    assert.deepEqual(await textsOf(clobber), ["near form", "far from form"]);
    assert.equal(await noteOf(clobber), "");

    const latin1 = await run(`${base}/latin1`);
    assert.deepEqual(await textsOf(latin1), ["12345caf\u00e9"]);
    assert.match(await latin1.locator("#warning").textContent(), /Not UTF-8/);

    // The position in the screenshot is not reliable, so either the code is found or the element is reported.
    const moving = await run(`${base}/moving`);
    if (!(await textsOf(moving)).length) assert.match(await noteOf(moving), /Not fully checked: 1 page element/);

    const hidden = await run(`${base}/hidden`);
    assert.equal(await hidden.locator("#raw .value").textContent(), "really visible");
    assert.equal((await textsOf(hidden))[0], "really visible");
    for (const text of ["invisible", "covered"]) {
      assert.match(await hidden.locator(".card", { has: hidden.getByText(text, { exact: true }) }).innerText(), /May not be visible on the page/, text);
    }

    const disguised = await run(`${base}/disguised`);
    const all = await disguised.locator(".card").allInnerTexts();
    assert.equal(all.length, 7);
    for (const card of all) assert.equal(/May not be visible/.test(card), /inv /.test(card), card);
    assert.ok(all.slice(0, 2).every((card) => !/inv /.test(card)));
    assert.doesNotMatch(await disguised.locator("#raw .value").textContent(), /^inv/);

    const wrapper = await run(`${base}/wrapper`);
    assert.equal(await wrapper.locator("#raw .value").textContent(), "own code");
    for (const text of ["code of an ad", "seen in foreign frame"]) {
      assert.match(await wrapper.locator(".card", { hasText: text }).innerText(), /In an embedded frame/, text);
    }
    assert.match(await noteOf(wrapper), /visible part of 2 embedded frames/);

    for (const url of ["/unreadable", "/unreadable2"]) assert.match(await noteOf(await run(base + url)), /Not fully checked: 1 page element\./, url);

    const edge = await run(`${base}/edge`);
    assert.equal(await edge.locator("#raw .value").textContent(), "real below");
    for (const text of ["inv edge", "inv moving"]) assert.match(await edge.locator(".card", { hasText: text }).innerText(), /May not be visible/, text);

    for (const url of ["/ghost", "/pictures"]) {
      const plain = await run(base + url);
      assert.deepEqual((await textsOf(plain)).toSorted(), ["code one", "code two"], url);
      assert.doesNotMatch(await plain.locator("#cards").innerText(), /frame/, url);
      if (url === "/pictures") assert.equal(await noteOf(plain), "");
    }

    const frames = await run(`${base}/frames`);
    assert.deepEqual((await textsOf(frames)).toSorted(), ["deep in own frame", "seen in foreign frame", "top"]);
    assert.match(await noteOf(frames), /Only the visible part of 1 embedded frame could be read/);
    assert.match(await frames.locator(".card", { hasText: "seen in foreign" }).innerText(), /In an embedded frame/);
    console.log("ok: hanging, odd, clobbering, hidden and framed pages");
  }

  async function testNoise(url = "/noise", code = "behind the noise") {
    const page = await open(base + url);
    await page.waitForFunction(() => [...document.images].every((i) => i.complete && i.naturalWidth));
    const started = Date.now();
    const result = await click(page);
    await result.locator(".card", { hasText: code }).waitFor({ timeout: 30000 });
    const found = Date.now() - started;
    // The window must stay usable while noise is being decoded.
    const before = Date.now();
    await result.locator(".card").click();
    assert.ok(Date.now() - before < 1000);
    await finished(result);
    assert.ok(Date.now() - started < 45000);
    assert.match(await noteOf(result), /^Stopped after 30 seconds\. Not fully checked: \d+ page elements\.[^\d]*$/);
    console.log(`ok: ${url} code after ${found} ms, end after ${Date.now() - started} ms, note: ${await noteOf(result)}`);
  }

  async function testTabs() {
    // Both tabs are granted, then the user switches to B just before the screenshot for A is taken.
    const [b, a] = [await open(`${base}/b`), await open(`${base}/a`)];
    await b.bringToFront();
    await finished(await click(b));
    await a.bringToFront();
    await worker.evaluate(async (url) => {
      const other = (await chrome.tabs.query({})).find((t) => t.url === url);
      const capture = chrome.tabs.captureVisibleTab;
      chrome.tabs.captureVisibleTab = async (...args) => {
        chrome.tabs.captureVisibleTab = capture;
        await chrome.tabs.update(other.id, { active: true });
        return capture.apply(chrome.tabs, args);
      };
    }, b.url());
    const switched = await finished(await click(a));
    assert.deepEqual(await textsOf(switched), ["code of tab A"]);
    assert.match(await noteOf(switched), /No screenshot of the page \(the tab changed/);

    // A second scan after a navigation does not leak into the first window.
    await a.bringToFront();
    const first = await click(a);
    await a.goto(`${base}/b`);
    const second = await click(a);
    assert.ok(!(await textsOf(await finished(first))).includes("code of tab B"));
    assert.deepEqual(await textsOf(await finished(second)), ["code of tab B"]);
    assert.deepEqual(await worker.evaluate(() => pending.size), 0);
    console.log("ok: switching tabs and repeated scans");
  }

  async function testIncognito() {
    // Allow the extension in incognito, as the user would on chrome://extensions, then click it in an incognito window.
    const settings = await open("chrome://extensions/");
    await settings.evaluate((extensionId) => chrome.developerPrivate.updateExtensionConfiguration({ extensionId, incognitoAccess: true }), id);
    // An extension loaded from the command line only comes back after a restart.
    await settings.waitForTimeout(500);
    await quit();
    context = await launch();
    worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
    cdp = await context.browser().newBrowserCDPSession();
    const page = await open("about:blank");
    assert.ok(await worker.evaluate(() => chrome.extension.isAllowedIncognitoAccess()));
    await worker.evaluate((url) => chrome.windows.create({ incognito: true, url }), `${base}/b`);
    const targets = async () => (await cdp.send("Target.getTargets", { filter: [{}] })).targetInfos;
    const until = async (find) => {
      for (let i = 0; i < 50; i++) {
        const target = (await targets()).find(find);
        if (target) return target;
        await page.waitForTimeout(100);
      }
      throw new Error(`target not found in ${JSON.stringify((await targets()).map((t) => [t.type, t.url, t.browserContextId]))}`);
    };
    const tab = await until((t) => t.type === "tab" && t.url === `${base}/b`);
    await page.waitForTimeout(1000);
    await cdp.send("Extensions.triggerAction", { id, targetId: tab.targetId });
    await until((t) => t.type === "page" && t.url.includes("result.html") && t.browserContextId === tab.browserContextId);
    console.log("ok: the result of an incognito page opens in the incognito profile");
  }
} finally {
  await quit();
  server.close();
  server.closeAllConnections();
  fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
