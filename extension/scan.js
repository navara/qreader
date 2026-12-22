// Injected into every reachable frame. Lists the elements that may show a QR code; result.js then asks for their pixels one by one.
(() => {
  const MIN_SIZE = 50;
  const elements = [];
  const candidates = [];

  const visit = (root) => {
    for (const el of root.querySelectorAll("*")) {
      // The call throws for SVG and other non-HTML elements.
      const shadow = el instanceof HTMLElement && chrome.dom.openOrClosedShadowRoot(el);
      if (shadow) visit(shadow);

      const rect = el.getBoundingClientRect();
      if (rect.width < MIN_SIZE || rect.height < MIN_SIZE) continue;
      const readable = el.matches("img, input[type=image], canvas");
      // Some sites build the code from table cells or divs: a square with at least 21 rows, the smallest QR size.
      const grid = el.childElementCount >= 21 && Math.abs(rect.width / rect.height - 1) < 0.05;
      const drawn = grid || el.matches("svg, iframe, frame, embed, object, video") || getComputedStyle(el).backgroundImage.includes("url(");
      if (!readable && !drawn) continue;

      const left = Math.max(rect.left, 0);
      const top = Math.max(rect.top, 0);
      const right = Math.min(rect.right, innerWidth);
      const bottom = Math.min(rect.bottom, innerHeight);
      // Position in the screenshot as fractions, so zoom and display scaling do not matter. Only the top frame knows it.
      const visible = window === window.top && right > left && bottom > top;
      candidates.push({
        index: elements.push(el) - 1,
        readable,
        crop: visible ? { x: left / innerWidth, y: top / innerHeight, w: (right - left) / innerWidth, h: (bottom - top) / innerHeight } : null,
        whole: visible && right === rect.right && bottom === rect.bottom && left === rect.left && top === rect.top,
      });
    }
  };
  visit(document);

  // Returns the element's pixels as a data URL, or null when the page may not read them (image from another site, not loaded).
  globalThis.qreaderPixels = (index) => {
    const el = elements[index];
    if (el.complete === false) return null;
    const rect = el.getBoundingClientRect();
    const width = el.naturalWidth || (el.localName === "canvas" && el.width) || rect.width;
    const height = el.naturalHeight || (el.localName === "canvas" && el.height) || rect.height;
    const scale = Math.min(1, 2000 / Math.max(width, height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    try {
      canvas.getContext("2d").drawImage(el, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL("image/png");
    } catch {
      return null;
    }
  };
  return candidates;
})();
