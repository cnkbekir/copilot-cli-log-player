#!/usr/bin/env node
// Wraps the README images in SVGs whose width is 100%: node docs/svg_wrap.mjs
//
// VS Code's plugin README view strips the HTML <img> tag and draws a Markdown image at its real
// size (2160 px). An SVG without a fixed width of its own fits the space it is in instead.
// Run this script after retaking a PNG.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const DIR = dirname(fileURLToPath(import.meta.url));
for (const name of readdirSync(DIR).filter((x) => x.endsWith(".png")).sort()) {
  const png = readFileSync(join(DIR, name));
  const w = png.readUInt32BE(16), h = png.readUInt32BE(20);
  const b = png.toString("base64");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="100%" `
    + `viewBox="0 0 ${w} ${h}"><image width="${w}" height="${h}" href="data:image/png;base64,${b}" `
    + `xlink:href="data:image/png;base64,${b}"/></svg>\n`;
  writeFileSync(join(DIR, name.slice(0, -4) + ".svg"), svg);
  console.log(name.slice(0, -4) + ".svg");
}
