"""README görsellerini genişliği %100 olan SVG'lere sarar: python3 docs/svg_sar.py

VS Code'un plugin README görünümü HTML <img> etiketini siler ve Markdown görselini gerçek
boyutunda (2160 px) çizer. Kendi sabit genişliği olmayan bir SVG ise bulunduğu alana sığar.
PNG'yi yeniden aldıktan sonra bu betiği çalıştırın.
"""
import base64
import glob
import os
import struct

KLASOR = os.path.dirname(os.path.abspath(__file__))
for png in sorted(glob.glob(os.path.join(KLASOR, "*.png"))):
    veri = open(png, "rb").read()
    g, y = struct.unpack(">II", veri[16:24])
    b = base64.b64encode(veri).decode()
    svg = (f'<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="100%" '
           f'viewBox="0 0 {g} {y}"><image width="{g}" height="{y}" href="data:image/png;base64,{b}" '
           f'xlink:href="data:image/png;base64,{b}"/></svg>\n')
    with open(png[:-4] + ".svg", "w") as f:
        f.write(svg)
    print(os.path.basename(png)[:-4] + ".svg")
