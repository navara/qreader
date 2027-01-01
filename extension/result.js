import { parse } from "./parse.js";

// Limits in milliseconds, so a page with huge or noisy pictures cannot keep the window busy for long.
const TOTAL_LIMIT = 30000;
const ELEMENT_LIMIT = { min: 500, max: 5000 };

const $ = (id) => document.getElementById(id);
const seen = new Set();
let decoder;

scan().catch((e) => ($("status").textContent = `Scan failed: ${e.message}`)).finally(() => decoder?.terminate());

async function scan() {
  const job = await chrome.runtime.sendMessage(location.hash.slice(1));
  if (!job) throw new Error("this result is gone, click the QReader button on the page again.");
  if (!job.screenshot && !job.frames.length) throw new Error(`this page cannot be read (${job.scanError ?? job.screenshotError})`);

  const screenshot = job.screenshot && (await loadImage(job.screenshot));
  const steps = plan(job, screenshot);
  const deadline = Date.now() + TOTAL_LIMIT;
  let done = 0;
  let unchecked = 0;
  for (const step of steps) {
    const left = deadline - Date.now();
    if (left <= 0) break;
    $("status").textContent = `Checking ${done + 1} of ${steps.length}, found ${seen.size}`;
    const limit = Math.min(Math.max(left / (steps.length - done), ELEMENT_LIMIT.min), ELEMENT_LIMIT.max);
    // One element that cannot be read must not end the scan.
    const complete = await checkElement(job.tabId, step, screenshot, limit).catch(() => false);
    if (!complete) unchecked++;
    done++;
  }
  for (const { frameId, scan } of job.frames) release(job.tabId, frameId, scan);

  $("status").textContent = seen.size ? `Found ${seen.size} QR code${seen.size > 1 ? "s" : ""}` : "No QR code found on this page.";
  const notes = describe(job, steps.length, done, unchecked);
  $("note").textContent = notes.join(" ");
  $("note").hidden = !notes.length;
}

// What the user sees comes first: visible elements, then the whole view (codes built from plain HTML), then the rest of the page, and last what the page hides.
function plan(job, screenshot) {
  const all = job.frames.flatMap(({ frameId, scan, candidates }) => candidates.map((c) => ({ ...c, frameId, scan })));
  const rank = (c) => (c.hidden ? 8 : c.crop ? 0 : 4) + (c.frame ? 2 : 0) + (c.big ? 1 : 0);
  const view = { view: true, crop: { x: 0, y: 0, w: 1, h: 1 }, whole: true };
  const sorted = all.toSorted((a, b) => rank(a) - rank(b));
  const split = sorted.findIndex((c) => rank(c) >= 4);
  if (screenshot) sorted.splice(split < 0 ? sorted.length : split, 0, view);
  return sorted;
}

function describe(job, total, done, unchecked) {
  const plural = (n, noun) => `${n} ${noun}${n > 1 ? "s" : ""}`;
  const foreign = job.frames.reduce((sum, f) => sum + f.foreignFrames, 0);
  const notes = [];
  if (job.scanError) notes.push(`Parts of this page could not be scanned (${job.scanError}), only what is visible was checked there.`);
  if (job.screenshotError) notes.push(`No screenshot of the page (${job.screenshotError}), so only plain images were checked.`);
  if (done < total) notes.push(`Stopped after ${TOTAL_LIMIT / 1000} seconds: ${done} of ${total} page elements checked.`);
  if (unchecked) notes.push(`Not fully checked: ${plural(unchecked, "page element")}. If a code is missing, scroll it into view and click QReader again.`);
  if (foreign) notes.push(`Only the visible part of ${plural(foreign, "embedded frame")} from other sites could be read.`);
  return notes;
}

// Returns false when the element was not completely covered.
async function checkElement(tabId, step, screenshot, limit) {
  const { crop, whole, readable, canvas } = step;
  const origin = step.view ? "" : step.hidden ? "May not be visible on the page" : step.frame ? `In a frame from ${step.frame}` : "";
  const report = (code) => addCard({ ...code, origin, hidden: !!step.hidden });
  if (readable) {
    const pixels = await readPixels(tabId, step);
    if (pixels) {
      const result = await findCodes(await loadImage(pixels), undefined, limit, report);
      // Some canvases (WebGL) read as blank, so an empty result is checked against the screenshot.
      if (!canvas || result.found || !crop || !screenshot) return result.complete;
    }
  }
  if (!crop || !screenshot) return false;
  const result = await findCodes(screenshot, crop, limit, report);
  return result.complete && (whole || result.found > 0);
}

async function loadImage(dataUrl) {
  const img = new Image();
  img.src = dataUrl;
  await img.decode();
  return img;
}

// Runs the decoder on a part of the image (crop is in fractions of it) and passes on each code. complete is false when it ran out of time or failed.
async function findCodes(img, crop = { x: 0, y: 0, w: 1, h: 1 }, limit, report) {
  const [x, y] = [Math.floor(crop.x * img.naturalWidth), Math.floor(crop.y * img.naturalHeight)];
  const [w, h] = [Math.ceil(crop.w * img.naturalWidth), Math.ceil(crop.h * img.naturalHeight)];
  const bitmap = await createImageBitmap(img, x, y, Math.max(w, 1), Math.max(h, 1));
  decoder ??= new Worker("decode.js", { type: "module" });
  const worker = decoder;
  let found = 0;
  const complete = await new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), limit);
    const finish = (value) => {
      clearTimeout(timer);
      resolve(value);
    };
    worker.onerror = () => finish(false);
    worker.onmessage = ({ data }) => {
      if (data.done) return finish(true);
      found++;
      report(data.code);
    };
    worker.postMessage(bitmap, [bitmap]);
  });
  if (!complete) {
    worker.terminate();
    decoder = null;
  }
  return { complete, found };
}

async function readPixels(tabId, { frameId, scan, index }) {
  let timer;
  try {
    const read = chrome.scripting.executeScript({
      target: { tabId, frameIds: [frameId] },
      func: (scan, i) => globalThis.qreaderScans?.[scan]?.pixels(i) ?? null,
      args: [scan, index],
      injectImmediately: true,
    });
    const timeout = new Promise((resolve) => (timer = setTimeout(() => resolve([{ result: null }]), ELEMENT_LIMIT.max)));
    const [{ result }] = await Promise.race([read, timeout]);
    return result;
  } catch {
    // The page was closed or has moved on. The caller falls back to the screenshot or counts the element as unchecked.
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// Lets the page free the scanned elements. Nothing to do when the page is already gone.
function release(tabId, frameId, scan) {
  chrome.scripting.executeScript({
    target: { tabId, frameIds: [frameId] },
    func: (scan) => void delete globalThis.qreaderScans?.[scan],
    args: [scan],
    injectImmediately: true,
  }).catch(() => {});
}

function addCard({ text, uncertain, thumbnail, origin, hidden }) {
  if (seen.has(text)) return;
  seen.add(text);
  const parsed = parse(text);

  const card = element("button", "card");
  card.type = "button";
  const image = element("canvas");
  image.width = thumbnail.width;
  image.height = thumbnail.height;
  image.getContext("bitmaprenderer").transferFromImageBitmap(thumbnail);
  const label = element("span");
  label.append(element("b", "", parsed?.kind ?? "Text"), element("small", "", parsed?.title ?? text));
  if (origin) label.append(element("em", "", origin));
  card.append(image, label);
  const show = () => select(card, text, parsed, [origin, uncertain && "Not UTF-8 text, some characters may be wrong"].filter(Boolean));
  card.addEventListener("click", show);
  $("cards").append(card);
  // A code the page hides is never the one shown first.
  if (!hidden && !document.querySelector(".card[aria-current]")) show();
}

function select(card, text, parsed, warnings) {
  document.querySelector(".card[aria-current]")?.removeAttribute("aria-current");
  card.setAttribute("aria-current", "true");
  $("warning").textContent = warnings.join(". ");
  $("warning").hidden = !warnings.length;
  $("parsed").hidden = !parsed;
  $("kind").textContent = parsed?.kind ?? "";
  $("rows").replaceChildren(...(parsed?.rows ?? []).map(row));
  $("raw").replaceChildren(valueButton("raw value", text));
  $("details").hidden = false;
}

function row([label, value, isDefault]) {
  const tr = element("tr");
  const th = element("th", "", label);
  th.scope = "row";
  const td = element("td");
  td.append(valueButton(label, value));
  if (isDefault !== undefined) td.append(element("span", "default", isDefault ? "default" : "not the default, set this in your app"));
  tr.append(th, td);
  return tr;
}

function valueButton(label, value) {
  const button = element("button", "value", value);
  button.type = "button";
  button.title = `Copy ${label}`;
  button.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(value);
      button.dataset.feedback = "Copied";
    } catch {
      button.dataset.feedback = "Copy failed";
    }
    setTimeout(() => delete button.dataset.feedback, 1500);
  });
  return button;
}

// Text goes in as textContent only: the QR code's content is untrusted.
function element(tag, className = "", text = "") {
  const el = document.createElement(tag);
  if (className) el.className = className;
  el.textContent = text;
  return el;
}
