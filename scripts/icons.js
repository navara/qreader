// Draws extension/icons/*.png. The large icons are a real QR code with the given text: node scripts/icons.js [text]
import fs from "node:fs";
import assert from "node:assert/strict";
import { PNG } from "pngjs";
import QRCode from "qrcode";
import jsQR from "jsqr";

const text = process.argv[2] ?? "QReader";
const DARK = [27, 38, 120];
const LIGHT = [255, 255, 255];

// A real code is unreadable at toolbar size, so 16 and 32 px get a simplified one: three corner markers and a few modules.
const SMALL = [
  "#######..#######",
  "#.....#..#.....#",
  "#.###.#..#.###.#",
  "#.###.#..#.###.#",
  "#.###.#..#.###.#",
  "#.....#..#.....#",
  "#######..#######",
  "................",
  "................",
  "#######..###..##",
  "#.....#..###..##",
  "#.###.#..###..##",
  "#.###.#.....##..",
  "#.###.#.....##..",
  "#.....#..##...##",
  "#######..##...##",
];
const code = QRCode.create(text, { errorCorrectionLevel: "L" }).modules;

draw(16, 16, (x, y) => SMALL[y][x] === "#", 0);
draw(32, 16, (x, y) => SMALL[y][x] === "#", 0);
for (const size of [48, 128]) {
  const png = draw(size, code.size, (x, y) => code.data[y * code.size + x], size / 8);
  // Scan it on white with a margin around it, as on a web page.
  const readable = jsQR(...onWhite(png))?.data === text;
  console.log(`${size}px: ${readable ? "scans" : "does not scan"}`);
  if (size === 128) assert(readable, "the 128px icon must scan");
}

function draw(size, modules, isDark, radius) {
  // Rounded icons keep a margin, so the corners do not cut into the code.
  const scale = Math.floor((radius ? size * 0.9 : size) / modules);
  const offset = Math.floor((size - modules * scale) / 2);
  const png = new PNG({ width: size, height: size });
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const [mx, my] = [Math.floor((x - offset) / scale), Math.floor((y - offset) / scale)];
      const dark = mx >= 0 && my >= 0 && mx < modules && my < modules && isDark(mx, my);
      // Distance past the rounded corner, turned into a soft edge.
      const dx = Math.max(radius - x - 0.5, x + 0.5 - (size - radius), 0);
      const dy = Math.max(radius - y - 0.5, y + 0.5 - (size - radius), 0);
      const alpha = Math.min(1, Math.max(0, radius - Math.hypot(dx, dy) + 0.5));
      png.data.set([...(dark ? DARK : LIGHT), Math.round((radius ? alpha : 1) * 255)], (y * size + x) * 4);
    }
  }
  fs.writeFileSync(new URL(`../extension/icons/${size}.png`, import.meta.url), PNG.sync.write(png));
  return png;
}

function onWhite(png) {
  const size = png.width * 1.5;
  const data = new Uint8ClampedArray(size * size * 4).fill(255);
  for (let y = 0; y < png.height; y++) {
    for (let x = 0; x < png.width; x++) {
      const from = (y * png.width + x) * 4;
      if (png.data[from + 3] < 255) continue;
      data.set(png.data.subarray(from, from + 4), ((y + png.height / 4) * size + x + png.width / 4) * 4);
    }
  }
  return [data, size, size];
}
