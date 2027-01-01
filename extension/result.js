import { parse } from "./parse.js";

// Limits in milliseconds, so a page with huge or noisy pictures cannot keep the window busy for long.
const TOTAL_LIMIT = 30000;
const QUICK_LIMIT = 15000;
const STEP = { min: 120, max: 5000 };

// Where a code was found, best first. Cards are sorted by this, and a HIDDEN code is never selected by itself.
const PLACE = { PAGE: 0, FRAME: 1, OFF_SCREEN: 2, HIDDEN: 3 };
const PLACE_TEXT = ["", "In an embedded frame", "Outside the visible part of the page", "May not be visible on the page"];

const $ = (id) => document.getElementById(id);
const cards = new Map();
let chosen = false;
let decoder;

scan().catch((e) => ($("status").textContent = `Scan failed: ${e.message}`)).finally(() => decoder?.terminate());

async function scan() {
  const job = await chrome.runtime.sendMessage(location.hash.slice(1));
  if (!job) throw new Error("this result is gone, click the QReader button on the page again.");
  if (!job.screenshot && !job.frames.length) throw new Error(`this page cannot be read (${job.scanError ?? job.screenshotError})`);

  const view = job.screenshot && (await loadImage(job.screenshot));
  const candidates = job.frames.flatMap(({ frameId, scan, candidates }) => candidates
    .map((c) => ({ ...c, tabId: job.tabId, frameId, scan, complete: false, texts: new Set() })));
  const page = { view, frames: candidates.filter((c) => c.frame && c.crop && !c.unshown) };
  const start = Date.now();

  // First a quick look at all that the screenshot shows, so that slow pictures cannot keep a visible code from being read.
  if (view) {
    const onScreen = candidates.filter((c) => c.crop);
    await findInView(page, {}, { quick: true, deep: true }, STEP.max);
    await eachWithin(onScreen, start + QUICK_LIMIT, async (c, limit) => {
      const result = await findInView(page, c, { quick: true }, limit);
      c.complete = result.complete;
      c.texts = new Set(result.texts);
    });
  }
  // Then every element thoroughly: what is on the screen, the rest of the page, and last what the page hides.
  const rank = (c) => (c.hidden ? 2 : c.crop ? 0 : 1);
  const sorted = candidates.toSorted((a, b) => rank(a) - rank(b));
  let unchecked = 0;
  const done = await eachWithin(sorted, start + TOTAL_LIMIT, async (c, limit) => {
    // One element that cannot be read must not end the scan.
    if (!(await checkElement(page, c, limit).catch(() => false))) unchecked++;
  });
  for (const { frameId, scan } of job.frames) release(job.tabId, frameId, scan);

  $("status").textContent = cards.size ? `Found ${cards.size} QR code${cards.size > 1 ? "s" : ""}` : "No QR code found on this page.";
  const notes = describe(job, done < sorted.length, unchecked + sorted.length - done);
  $("note").textContent = notes.join(" ");
  $("note").hidden = !notes.length;
}

// Runs the action on each item until the deadline, giving each its share of the time that is left. Returns how many were done.
async function eachWithin(items, deadline, action) {
  for (const [i, item] of items.entries()) {
    const left = deadline - Date.now();
    if (left <= 0) return i;
    $("status").textContent = `Checking ${i + 1} of ${items.length}, found ${cards.size}`;
    await action(item, Math.min(Math.max(left / (items.length - i), STEP.min), STEP.max));
  }
  return items.length;
}

function describe(job, stopped, unchecked) {
  const plural = (n, noun) => `${n} ${noun}${n > 1 ? "s" : ""}`;
  const foreign = job.frames.reduce((sum, f) => sum + f.foreignFrames, 0);
  const notes = [];
  if (job.scanError) notes.push(`Parts of this page could not be scanned (${job.scanError}), only what is visible was checked there.`);
  if (job.screenshotError) notes.push(`No screenshot of the page (${job.screenshotError}), so only plain images were checked.`);
  if (stopped) notes.push(`Stopped after ${TOTAL_LIMIT / 1000} seconds.`);
  if (unchecked) notes.push(`Not fully checked: ${plural(unchecked, "page element")}. If a code is missing, scroll it into view and click QReader again.`);
  if (foreign) notes.push(`Only the visible part of ${plural(foreign, "embedded frame")} could be read.`);
  return notes;
}

// Returns false when the element was not completely covered.
async function checkElement(page, c, limit) {
  if (c.readable) {
    const pixels = await readPixels(c);
    if (pixels) {
      const result = await findCodes(await loadImage(pixels), undefined, { quick: true, deep: true }, limit);
      for (const code of result.codes) addCard(code, await placeOf(page, c, code.text, limit));
      // Some canvases (WebGL) read as blank although they show something, so those are checked in the screenshot.
      if (!c.canvas || !result.blank) return result.complete;
    }
  }
  if (!c.crop || !page.view) return false;
  await lookCloser(page, c, limit);
  return c.complete && ((c.whole && !c.maybeCovered) || c.texts.size > 0);
}

// Where a code is that was read from an element's own pixels. The screenshot decides whether it can be seen: styles can hide an element in too many ways.
async function placeOf(page, c, text, limit) {
  const own = c.frameId ? PLACE.FRAME : PLACE.PAGE;
  if (!c.crop) return c.hidden ? PLACE.HIDDEN : PLACE.OFF_SCREEN;
  if (!page.view) return c.hidden ? PLACE.HIDDEN : own;
  if (!c.texts.has(text)) await lookCloser(page, c, limit);
  return c.texts.has(text) ? own : PLACE.HIDDEN;
}

// Decodes the element's part of the screenshot at the larger sizes, once per element however many codes it holds.
async function lookCloser(page, c, limit) {
  if (c.closer) return;
  c.closer = true;
  const result = await findInView(page, c, { deep: true }, limit);
  c.complete &&= result.complete;
  for (const text of result.texts) c.texts.add(text);
}

// Looks for codes in the element's part of the screenshot and adds their cards. A code inside a frame is labelled so, whichever element led to it.
async function findInView(page, { crop = { x: 0, y: 0, w: 1, h: 1 } }, sizes, limit) {
  const { codes, complete } = await findCodes(page.view, crop, sizes, limit);
  for (const code of codes) {
    const x = crop.x + code.x * crop.w;
    const y = crop.y + code.y * crop.h;
    const framed = page.frames.some(({ crop: f }) => x >= f.x && x <= f.x + f.w && y >= f.y && y <= f.y + f.h);
    addCard(code, framed ? PLACE.FRAME : PLACE.PAGE);
  }
  return { complete, texts: codes.map((code) => code.text) };
}

async function loadImage(dataUrl) {
  const img = new Image();
  img.src = dataUrl;
  await img.decode();
  return img;
}

// Runs the decoder on a part of the image (crop is in fractions of it). complete is false when it ran out of time or failed; the codes found until then count.
async function findCodes(img, crop = { x: 0, y: 0, w: 1, h: 1 }, sizes, limit) {
  const [x, y] = [Math.floor(crop.x * img.naturalWidth), Math.floor(crop.y * img.naturalHeight)];
  const [w, h] = [Math.ceil(crop.w * img.naturalWidth), Math.ceil(crop.h * img.naturalHeight)];
  const image = await createImageBitmap(img, x, y, Math.max(w, 1), Math.max(h, 1));
  decoder ??= await startDecoder();
  const worker = decoder;
  const codes = [];
  const end = await new Promise((resolve) => {
    const timer = setTimeout(resolve, limit);
    const finish = (value) => {
      clearTimeout(timer);
      resolve(value);
    };
    worker.onerror = () => finish();
    worker.onmessage = ({ data }) => (data.done ? finish(data) : codes.push(data.code));
    worker.postMessage({ image, ...sizes }, [image]);
  });
  if (!end) {
    worker.terminate();
    decoder = null;
  }
  return { complete: !!end, blank: !!end?.blank, codes };
}

// Resolves once the worker has loaded, so its start does not count against an element's time.
function startDecoder() {
  const worker = new Worker("decode.js", { type: "module" });
  return new Promise((resolve, reject) => {
    worker.onmessage = () => resolve(worker);
    worker.onerror = () => reject(new Error("the decoder did not start"));
  });
}

async function readPixels({ tabId, frameId, scan, index }) {
  let timer;
  try {
    const read = chrome.scripting.executeScript({
      target: { tabId, frameIds: [frameId] },
      func: (scan, i) => globalThis.qreaderScans?.[scan]?.pixels(i) ?? null,
      args: [scan, index],
      injectImmediately: true,
    });
    const timeout = new Promise((resolve) => (timer = setTimeout(() => resolve([{ result: null }]), STEP.max)));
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

// A code seen in several places keeps its best one.
function addCard({ text, uncertain, thumbnail }, place) {
  const known = cards.get(text);
  if (known && known.place <= place) return;
  const selected = known?.card.hasAttribute("aria-current");
  known?.card.remove();

  const parsed = parse(text);
  const card = element("button", "card");
  card.type = "button";
  const image = element("canvas");
  image.width = thumbnail.width;
  image.height = thumbnail.height;
  image.getContext("bitmaprenderer").transferFromImageBitmap(thumbnail);
  const label = element("span");
  label.append(element("b", "", parsed?.kind ?? "Text"), element("small", "", parsed?.title ?? text));
  if (PLACE_TEXT[place]) label.append(element("em", "", PLACE_TEXT[place]));
  card.append(image, label);
  const warnings = [PLACE_TEXT[place], uncertain && "Not UTF-8 text, some characters may be wrong"].filter(Boolean);
  const show = () => select(card, text, parsed, warnings);
  card.addEventListener("click", () => {
    chosen = true;
    show();
  });
  const next = [...cards.values()].filter((c) => c !== known && c.place > place).map((c) => c.card);
  $("cards").insertBefore(card, [...$("cards").children].find((c) => next.includes(c)) ?? null);
  cards.set(text, { card, place });
  // Until the user picks a card, the best one found so far is shown.
  if (selected || (!chosen && place < PLACE.HIDDEN && card === $("cards").firstElementChild)) show();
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
