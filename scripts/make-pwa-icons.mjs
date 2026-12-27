#!/usr/bin/env node
// Renders the home-screen icons in public/icons/ from public/lattice-logo-dark.svg
// (the brand mark the favicon set was made from). Run it again after the mark changes:
//
//   node scripts/make-pwa-icons.mjs
//
// Uses sharp, which next already installs; it is not a dependency of the app.
// Every icon is full bleed (square corners, no transparency): iOS and Android
// apply their own mask, and iOS paints transparent corners black.
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "public", "icons");
mkdirSync(out, { recursive: true });

const logo = readFileSync(join(root, "public", "lattice-logo-dark.svg"), "utf8");
// Full bleed: drop the rounded corners of the background square.
const square = logo.replace(/<rect width="512" height="512" rx="112"/, '<rect width="512" height="512"');
if (square === logo) throw new Error("lattice-logo-dark.svg changed shape: update the background match");

// Maskable: the mark inside the 80% safe zone (a circle of radius 40%), on the same background.
const maskable = square
  .replace(/(<rect width="512" height="512"[^>]*\/>)/, '$1<g transform="translate(256 256) scale(0.8) translate(-256 -256)">')
  .replace(/<\/svg>\s*$/, "</g></svg>");

const render = (svg, size, file) =>
  sharp(Buffer.from(svg), { density: 72 * (size / 512) * 2 })
    .resize(size, size)
    .flatten({ background: "#09090b" })
    .png({ compressionLevel: 9 })
    .toFile(join(out, file));

await Promise.all([
  render(square, 180, "apple-touch-icon.png"),
  render(square, 192, "icon-192.png"),
  render(square, 512, "icon-512.png"),
  render(maskable, 512, "maskable-512.png"),
]);
console.log("wrote public/icons/{apple-touch-icon,icon-192,icon-512,maskable-512}.png");
