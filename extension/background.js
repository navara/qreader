// Scans waiting for their result window. Kept in memory only, because a QR code may hold a secret.
const pending = new Map();
const SCAN_TIMEOUT = 3000;
const RESULT_PAGE = chrome.runtime.getURL("result.html");

chrome.action.onClicked.addListener(async (tab) => {
  const job = { tabId: tab.id, frames: [], screenshot: null };
  // The screenshot shows whichever tab is in front, so it starts right at the click. Both steps can fail on their own: browser pages and the PDF viewer
  // refuse scripts but may still allow a screenshot.
  await Promise.all([takeScreenshot(tab, job), scanPage(tab, job)]);
  await findMoved(tab, job);

  const id = crypto.randomUUID();
  pending.set(id, job);
  try {
    job.windowId = (await chrome.windows.create({ url: `${RESULT_PAGE}#${id}`, type: "popup", width: 900, height: 640 })).id;
  } catch (e) {
    pending.delete(id);
    throw e;
  }
});

chrome.runtime.onMessage.addListener((id, sender, respond) => {
  if (!sender.url?.startsWith(RESULT_PAGE)) return;
  respond(pending.get(id) ?? null);
  pending.delete(id);
});

chrome.windows.onRemoved.addListener((windowId) => {
  for (const [id, job] of pending) if (job.windowId === windowId) pending.delete(id);
});

async function takeScreenshot(tab, job) {
  try {
    const screenshot = await chrome.tabs.captureVisibleTab(tab.windowId, { format: "png" });
    const now = await chrome.tabs.get(tab.id);
    if (!now.active || now.windowId !== tab.windowId || now.url !== tab.url) throw new Error("the tab changed while it was captured");
    job.screenshot = screenshot;
  } catch (e) {
    job.screenshotError = e.message;
  }
}

async function scanPage(tab, job) {
  try {
    // Without injectImmediately Chrome waits until every frame has finished loading, which may be never.
    const results = await withTimeout(
      chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, files: ["scan.js"], injectImmediately: true }),
    );
    job.frames = results.filter(({ result }) => result).map(({ frameId, result }) => ({ ...result, frameId }));
    // A script that crashes in the page comes back without a result instead of throwing here.
    if (job.frames.length < results.length || job.frames.some((f) => f.failed)) job.scanError = "the page scan failed";
  } catch (e) {
    job.scanError = e.message;
  }
}

// Elements that moved around the time of the screenshot were not necessarily where the scan saw them.
async function findMoved(tab, job) {
  if (!job.screenshot) return;
  await Promise.all(job.frames.map(async (frame) => {
    let moved = null;
    try {
      const [{ result }] = await withTimeout(chrome.scripting.executeScript({
        target: { tabId: tab.id, frameIds: [frame.frameId] },
        func: (scan) => globalThis.qreaderScans?.[scan]?.moved() ?? null,
        args: [frame.scan],
        injectImmediately: true,
      }));
      moved = result;
    } catch {
      // The frame is gone or busy: treat every position in it as unreliable.
    }
    for (const c of frame.candidates) if (!moved || moved.includes(c.index)) c.whole = false;
  }));
}

function withTimeout(promise) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error("the page did not answer in time")), SCAN_TIMEOUT);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}
