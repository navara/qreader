import { findCodes, loadImage } from "./decode.js";
import { parse } from "./parse.js";

const $ = (id) => document.getElementById(id);
const seen = new Set();

scan().catch((e) => ($("status").textContent = `Scan failed: ${e.message}`));

async function scan() {
  const job = await chrome.runtime.sendMessage(location.hash.slice(1));
  if (!job) throw new Error("this result is gone, click the QReader button on the page again.");
  if (!job.screenshot && job.scanError) throw new Error(`Chrome does not allow reading this page (${job.scanError})`);

  const screenshot = job.screenshot && (await loadImage(job.screenshot));
  const notes = [];
  if (job.scanError) notes.push(`Parts of this page could not be scanned (${job.scanError}), only what is visible was checked there.`);
  if (job.screenshotError) notes.push(`No screenshot of the page (${job.screenshotError}), so only plain images were checked.`);

  // What the user sees comes first: visible elements, then the whole view (codes built from plain HTML), then the rest of the page.
  const visible = job.candidates.filter((c) => c.crop);
  const hidden = job.candidates.filter((c) => !c.crop);
  const steps = [...visible, ...(screenshot ? [null] : []), ...hidden];
  let unchecked = 0;
  for (const [i, candidate] of steps.entries()) {
    $("status").textContent = `Checking ${i + 1} of ${steps.length}, found ${seen.size}`;
    // Let the window repaint, decoding blocks it.
    await new Promise((resolve) => setTimeout(resolve));
    if (!candidate) findCodes(screenshot).forEach(addCard);
    else if (!(await checkElement(job.tabId, candidate, screenshot))) unchecked++;
  }

  if (unchecked) notes.push(`Not fully checked: ${unchecked} page element${unchecked > 1 ? "s" : ""}. If a code is missing, scroll it into view and click QReader again.`);
  $("status").textContent = seen.size ? `Found ${seen.size} QR code${seen.size > 1 ? "s" : ""}` : "No QR code found on this page.";
  $("note").textContent = notes.join(" ");
  $("note").hidden = !notes.length;
}

// Returns false when the element was not completely covered.
async function checkElement(tabId, { frameId, index, readable, crop, whole }, screenshot) {
  if (readable) {
    const pixels = await readPixels(tabId, frameId, index);
    if (pixels) {
      findCodes(await loadImage(pixels)).forEach(addCard);
      return true;
    }
  }
  if (!crop || !screenshot) return false;
  const codes = findCodes(screenshot, crop);
  codes.forEach(addCard);
  return whole || codes.length > 0;
}

async function readPixels(tabId, frameId, index) {
  try {
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId, frameIds: [frameId] },
      func: (i) => globalThis.qreaderPixels(i),
      args: [index],
    });
    return result;
  } catch {
    // The page was closed or has moved on. The caller falls back to the screenshot or counts the element as unchecked.
    return null;
  }
}

function addCard({ text, thumbnail }) {
  if (seen.has(text)) return;
  seen.add(text);
  const parsed = parse(text);

  const card = element("button", "card");
  card.type = "button";
  const image = element("img");
  image.src = thumbnail;
  image.alt = "";
  const label = element("span");
  label.append(element("b", "", parsed?.kind ?? "Text"), element("small", "", parsed?.title ?? text));
  card.append(image, label);
  card.addEventListener("click", () => select(card, text, parsed));
  $("cards").append(card);
  if (seen.size === 1) select(card, text, parsed);
}

function select(card, text, parsed) {
  document.querySelector(".card[aria-current]")?.removeAttribute("aria-current");
  card.setAttribute("aria-current", "true");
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
