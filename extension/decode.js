const MAX_CODES = 20;

export async function loadImage(dataUrl) {
  const img = new Image();
  img.src = dataUrl;
  await img.decode();
  return img;
}

// Returns every QR code found as { text, thumbnail }. crop is in fractions of the image.
export function findCodes(img, crop = { x: 0, y: 0, w: 1, h: 1 }) {
  const [sx, sy, sw, sh] = [crop.x * img.naturalWidth, crop.y * img.naturalHeight, crop.w * img.naturalWidth, crop.h * img.naturalHeight];
  const longest = Math.max(sw, sh);
  const found = new Map();
  let transparent = false;

  const search = (size, background) => {
    const scale = size / longest;
    const margin = Math.round(size / 10);
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(sw * scale) + 2 * margin;
    canvas.height = Math.round(sh * scale) + 2 * margin;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.imageSmoothingEnabled = scale < 1;
    ctx.drawImage(img, sx, sy, sw, sh, margin, margin, sw * scale, sh * scale);
    if (!transparent) {
      const { data } = ctx.getImageData(margin + 1, margin + 1, Math.max(1, canvas.width - 2 * margin - 2), Math.max(1, canvas.height - 2 * margin - 2));
      for (let i = 3; i < data.length && !transparent; i += 4) transparent = data[i] < 255;
    }
    ctx.globalCompositeOperation = "destination-over";
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.globalCompositeOperation = "source-over";

    // jsQR returns one code at a time, so paint over each one and look again.
    for (let i = 0; i < MAX_CODES; i++) {
      const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const code = jsQR(pixels.data, pixels.width, pixels.height);
      if (!code) return;
      const text = code.data || new TextDecoder().decode(new Uint8Array(code.binaryData));
      const { topLeftCorner: a, topRightCorner: b, bottomRightCorner: c, bottomLeftCorner: d } = code.location;
      if (text && !found.has(text)) found.set(text, { text, thumbnail: thumbnail(canvas, [a, b, c, d]) });
      ctx.fillStyle = background;
      ctx.beginPath();
      for (const p of [a, b, c, d]) ctx.lineTo(p.x, p.y);
      ctx.fill();
    }
  };

  // jsQR misses some codes at one size and finds them at another.
  const sizes = [...new Set([400, 800, Math.min(Math.round(longest), 2000)])];
  for (const size of sizes) search(size, "white");
  // White codes on a transparent background only show up on black.
  if (transparent) for (const size of sizes) search(size, "black");
  return [...found.values()];
}

function thumbnail(source, corners) {
  const xs = corners.map((p) => p.x);
  const ys = corners.map((p) => p.y);
  const pad = (Math.max(...xs) - Math.min(...xs)) * 0.08;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 128;
  const x = Math.min(...xs) - pad;
  const y = Math.min(...ys) - pad;
  canvas.getContext("2d").drawImage(source, x, y, Math.max(...xs) + pad - x, Math.max(...ys) + pad - y, 0, 0, 128, 128);
  return canvas.toDataURL("image/png");
}
