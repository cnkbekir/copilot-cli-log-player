#!/usr/bin/env node
// README görsellerini genişliği %100 olan SVG'lere sarar: node docs/svg_sar.mjs
//
// VS Code'un plugin README görünümü HTML <img> etiketini siler ve Markdown görselini gerçek
// boyutunda (2160 px) çizer. Kendi sabit genişliği olmayan bir SVG ise bulunduğu alana sığar.
// PNG'yi yeniden aldıktan sonra bu betiği çalıştırın.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const KLASOR = dirname(fileURLToPath(import.meta.url));
for (const ad of readdirSync(KLASOR).filter((x) => x.endsWith(".png")).sort()) {
  const veri = readFileSync(join(KLASOR, ad));
  const g = veri.readUInt32BE(16), y = veri.readUInt32BE(20);
  const b = veri.toString("base64");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="100%" `
    + `viewBox="0 0 ${g} ${y}"><image width="${g}" height="${y}" href="data:image/png;base64,${b}" `
    + `xlink:href="data:image/png;base64,${b}"/></svg>\n`;
  writeFileSync(join(KLASOR, ad.slice(0, -4) + ".svg"), svg);
  console.log(ad.slice(0, -4) + ".svg");
}
