// Scans waiting for their result window. Kept in memory only, because a QR code may hold a secret.
const pending = new Map();

chrome.action.onClicked.addListener(async (tab) => {
  const job = { tabId: tab.id, candidates: [], screenshot: null };
  // Browser pages and the PDF viewer refuse scripts but may still allow a screenshot, so each step can fail on its own.
  try {
    const frames = await chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, files: ["scan.js"] });
    job.candidates = frames.flatMap(({ frameId, result }) => (result ?? []).map((c) => ({ ...c, frameId })));
    // A script that crashes in the page comes back without a result instead of throwing here.
    if (frames.some(({ result }) => !result)) job.scanError = "the page scan failed";
  } catch (e) {
    job.scanError = e.message;
  }
  try {
    job.screenshot = await chrome.tabs.captureVisibleTab(tab.windowId, { format: "png" });
  } catch (e) {
    job.screenshotError = e.message;
  }
  const id = crypto.randomUUID();
  pending.set(id, job);
  await chrome.windows.create({ url: `result.html#${id}`, type: "popup", width: 900, height: 640 });
});

chrome.runtime.onMessage.addListener((id, _sender, respond) => {
  respond(pending.get(id) ?? null);
  pending.delete(id);
});
