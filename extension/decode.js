// Worker: gets { image: ImageBitmap, quick, deep }, posts { code: { text, uncertain, thumbnail, x, y } } for each QR code as soon as it is found, then
// { done: true, blank }. x and y are the code's centre in fractions of the image; blank means that every pixel has the same colour.
// It runs apart from the window because jsQR can take many seconds on a noisy picture; result.js stops the worker when it takes too long.
import "./vendor/jsQR.js";

const MAX_CODES = 20;
// The smallest QR code is 21 modules wide.
const MIN_PIXELS = 21;

self.onmessage = ({ data: { image, quick, deep } }) => {
  const seen = new Set();
  const longest = Math.max(image.width, image.height);
  let blank = false;
  if (Math.min(image.width, image.height) >= MIN_PIXELS) {
    // jsQR misses some codes at one size and finds them at another. The smallest is the fastest.
    const sizes = [...new Set([...(quick ? [400] : []), ...(deep ? [800, Math.min(longest, 2000)] : [])])];
    let transparent = false;
    for (const size of sizes) {
      const result = search(image, size, "white", seen);
      transparent ||= result.transparent;
      blank = result.blank;
    }
    // White codes on a transparent background only show up on black.
    if (transparent) for (const size of sizes) search(image, size, "black", seen);
  }
  image.close();
  self.postMessage({ done: true, blank });
};
self.postMessage({ ready: true });

// Posts the codes found at this size and returns whether the image has transparent pixels and whether it is blank.
function search(image, size, background, seen) {
  const scale = size / Math.max(image.width, image.height);
  const margin = Math.round(size / 10);
  const width = Math.max(1, Math.round(image.width * scale));
  const height = Math.max(1, Math.round(image.height * scale));
  const canvas = new OffscreenCanvas(width + 2 * margin, height + 2 * margin);
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.imageSmoothingEnabled = scale < 1;
  ctx.drawImage(image, margin, margin, width, height);
  // The outermost pixels may be half transparent from scaling.
  const { data } = ctx.getImageData(margin + 1, margin + 1, Math.max(1, width - 2), Math.max(1, height - 2));
  let transparent = false;
  for (let i = 3; i < data.length && !transparent; i += 4) transparent = data[i] < 255;
  const colours = new Uint32Array(data.buffer);
  const blank = colours.every((colour) => colour === colours[0]);
  ctx.globalCompositeOperation = "destination-over";
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.globalCompositeOperation = "source-over";

  // jsQR returns one code at a time, so paint over each one and look again.
  for (let i = 0; i < MAX_CODES; i++) {
    const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const code = jsQR(pixels.data, pixels.width, pixels.height);
    if (!code) break;
    const { text, uncertain } = textOf(code);
    const { topLeftCorner: a, topRightCorner: b, bottomRightCorner: c, bottomLeftCorner: d } = code.location;
    if (text && !seen.has(text)) {
      seen.add(text);
      const preview = thumbnail(canvas, [a, b, c, d]);
      const x = ((a.x + b.x + c.x + d.x) / 4 - margin) / width;
      const y = ((a.y + b.y + c.y + d.y) / 4 - margin) / height;
      self.postMessage({ code: { text, uncertain, thumbnail: preview, x, y } }, [preview]);
    }
    ctx.beginPath();
    for (const p of [a, b, c, d]) ctx.lineTo(p.x, p.y);
    ctx.fill();
  }
  return { transparent, blank };
}

// jsQR leaves out byte segments that are not UTF-8. Those are read as Windows-1252, which may show some characters wrong.
function textOf(code) {
  let uncertain = false;
  const text = code.chunks.map((chunk) => {
    if (chunk.type !== "byte" || chunk.text || !chunk.bytes.length) return chunk.text ?? "";
    uncertain = true;
    return new TextDecoder("windows-1252").decode(new Uint8Array(chunk.bytes));
  }).join("");
  return { text, uncertain };
}

function thumbnail(source, corners) {
  const xs = corners.map((p) => p.x);
  const ys = corners.map((p) => p.y);
  const pad = (Math.max(...xs) - Math.min(...xs)) * 0.08;
  const canvas = new OffscreenCanvas(128, 128);
  const x = Math.min(...xs) - pad;
  const y = Math.min(...ys) - pad;
  canvas.getContext("2d").drawImage(source, x, y, Math.max(...xs) + pad - x, Math.max(...ys) + pad - y, 0, 0, 128, 128);
  return canvas.transferToImageBitmap();
}
