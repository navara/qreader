// Injected into every reachable frame. Lists the elements that may show a QR code; result.js then asks for their pixels one by one.
(() => {
  const MIN_SIZE = 50;
  const elements = [];
  const candidates = [];
  // Elements that let clicks through, which the hit test in covered() cannot see.
  const clickThrough = [];
  // Embedded documents other than those in <embed>, to compare with window.length.
  let documents = 0;
  let failed = false;

  // A form control named "matches" hides that method of its form, so methods are taken from the prototypes.
  const call = (name, el, ...args) => Element.prototype[name].call(el, ...args);
  const contains = (a, b) => Node.prototype.contains.call(a, b);

  // Where a rectangle lies in the top page's view: crop is its visible part (null when there is none), left and top its full position.
  // Above a page from another site nothing is known, so crop is null there too.
  const inTopView = (rect) => {
    let { left, top, right, bottom } = rect;
    let dx = 0;
    let dy = 0;
    for (let win = window; ; win = win.parent) {
      left = Math.max(left, 0);
      top = Math.max(top, 0);
      right = Math.min(right, win.innerWidth);
      bottom = Math.min(bottom, win.innerHeight);
      const position = { left: rect.left + dx, top: rect.top + dy };
      if (win === win.top) {
        if (right <= left || bottom <= top) return { crop: null, ...position };
        // Fractions of the view, so zoom and display scaling do not matter.
        const crop = { x: left / win.innerWidth, y: top / win.innerHeight, w: (right - left) / win.innerWidth, h: (bottom - top) / win.innerHeight };
        return { crop, ...position };
      }
      const frame = win.frameElement;
      if (!frame) return { crop: null, ...position };
      const outer = call("getBoundingClientRect", frame);
      const x = outer.left + frame.clientLeft;
      const y = outer.top + frame.clientTop;
      [left, right, top, bottom, dx, dy] = [left + x, right + x, top + y, bottom + y, dx + x, dy + y];
    }
  };

  const shown = (el) => call("checkVisibility", el, { opacityProperty: true, visibilityProperty: true });
  const frameShown = () => {
    for (let win = window; win !== win.top; win = win.parent) {
      const frame = win.frameElement;
      if (!frame) return true;
      const rect = call("getBoundingClientRect", frame);
      if (!shown(frame) || rect.width < MIN_SIZE || rect.height < MIN_SIZE) return false;
    }
    return true;
  };
  // Looks at five points: when none of them belongs to the element, something else lies on top of it.
  const covered = (el, rect) => {
    const root = Node.prototype.getRootNode.call(el);
    const inView = [[0.5, 0.5], [0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]]
      .map(([x, y]) => [rect.left + rect.width * x, rect.top + rect.height * y])
      .filter(([x, y]) => x >= 0 && y >= 0 && x < innerWidth && y < innerHeight);
    return inView.length > 0 && inView.every(([x, y]) => {
      const hit = root.elementFromPoint(x, y);
      return !hit || (!contains(el, hit) && !contains(hit, el));
    });
  };
  const visibleFrame = frameShown();

  const add = (el) => {
    const embed = el.localName === "embed";
    // An object without contentWindow shows an image.
    const isFrame = embed || call("matches", el, "iframe, frame") || (el.localName === "object" && !!el.contentWindow);
    if (isFrame && !embed && Node.prototype.getRootNode.call(el) === document) documents++;
    const rect = call("getBoundingClientRect", el);
    if (rect.width < MIN_SIZE || rect.height < MIN_SIZE) return;
    const style = getComputedStyle(el);
    if (style.pointerEvents === "none") clickThrough.push([el, rect]);
    const readable = call("matches", el, "img, input[type=image], canvas");
    // Some sites build the code from table cells or divs: a square with at least 21 rows, the smallest QR size.
    const grid = Reflect.get(Element.prototype, "childElementCount", el) >= 21 && Math.abs(rect.width / rect.height - 1) < 0.05;
    const drawn = grid || isFrame || call("matches", el, "svg, video, object") || style.backgroundImage.includes("url(");
    if (!readable && !drawn) return;

    const { crop, left: x, top: y } = inTopView(rect);
    const full = crop && Math.abs(crop.w * top.innerWidth - rect.width) < 1 && Math.abs(crop.h * top.innerHeight - rect.height) < 1;
    candidates.push({
      index: elements.push(el) - 1,
      readable,
      canvas: el.localName === "canvas",
      crop,
      whole: !!full,
      unshown: !visibleFrame || !shown(el),
      hidden: !visibleFrame || !shown(el) || covered(el, rect),
      frame: isFrame,
      // An embed gives access to its document only when that is an SVG.
      foreign: isFrame && !(embed ? el.getSVGDocument() : el.contentDocument),
      embed,
      position: [x, y],
    });
  };

  const visit = (root) => {
    for (const el of root.querySelectorAll("*")) {
      // One odd element must not end the scan of the page.
      try {
        // The call throws for SVG and other non-HTML elements.
        const shadow = el instanceof HTMLElement && chrome.dom.openOrClosedShadowRoot(el);
        if (shadow) visit(shadow);
        add(el);
      } catch {
        failed = true;
      }
    }
  };
  visit(document);

  for (const c of candidates) {
    // Without a document of its own an embed shows an image.
    if (c.embed && window.length === documents) c.frame = c.foreign = false;
    const el = elements[c.index];
    const rect = call("getBoundingClientRect", el);
    const [x, y] = [rect.left + rect.width / 2, rect.top + rect.height / 2];
    c.maybeCovered = c.hidden || clickThrough.some(([other, r]) => x > r.left && x < r.right && y > r.top && y < r.bottom
      && !contains(el, other) && !contains(other, el));
  }
  const foreignFrames = candidates.filter((c) => c.foreign).length;

  // Returns the element's pixels as a data URL, or null when the page may not read them (image from another site, not loaded).
  const pixels = (index) => {
    const el = elements[index];
    if (el.complete === false) return null;
    const rect = call("getBoundingClientRect", el);
    const width = el.naturalWidth || (el.localName === "canvas" && el.width) || rect.width;
    const height = el.naturalHeight || (el.localName === "canvas" && el.height) || rect.height;
    const scale = Math.min(1, 2000 / Math.max(width, height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    try {
      canvas.getContext("2d").drawImage(el, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL("image/png");
    } catch {
      return null;
    }
  };
  const moved = () => candidates.filter((c) => {
    const { left, top } = inTopView(call("getBoundingClientRect", elements[c.index]));
    return Math.abs(left - c.position[0]) > 1 || Math.abs(top - c.position[1]) > 1;
  }).map((c) => c.index);

  // Each click gets its own entry, so an earlier result window never reads the elements of a later scan. result.js deletes it when
  // done, the timer when result.js never gets to it.
  const scan = Array.from(crypto.getRandomValues(new Uint32Array(4))).join("-");
  (globalThis.qreaderScans ??= {})[scan] = { pixels, moved };
  setTimeout(() => delete globalThis.qreaderScans[scan], 120000);
  return { scan, candidates, foreignFrames, failed };
})();
