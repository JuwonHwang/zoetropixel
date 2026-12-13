#!/usr/bin/env python3
"""App icon from a sprite frame: each opaque pixel becomes one square cell on the rounded
dark tile. Usage: sprite_icon.py <frame.png> <out.svg>"""
import sys
from PIL import Image

SRC, OUT = sys.argv[1], sys.argv[2]
BG, TILE, R = "#1b1e30", (100, 824), 186  # tile colour, origin and size, corner radius
FILL = 0.78                               # largest side of the sprite against the tile

im = Image.open(SRC).convert("RGBA")
im = im.crop(im.getbbox())
w, h = im.size
cell = int(TILE[1] * FILL / max(w, h))
ox = 512 - w * cell // 2
oy = 512 - h * cell // 2

rects = []
for y in range(h):
    x = 0
    while x < w:
        r, g, b, a = im.getpixel((x, y))
        if a < 128:
            x += 1
            continue
        run = 1  # merge a horizontal run of one colour into one rect
        while x + run < w and im.getpixel((x + run, y)) == (r, g, b, a):
            run += 1
        rects.append(f'<rect x="{ox + x * cell}" y="{oy + y * cell}" width="{run * cell}" height="{cell}" fill="#{r:02x}{g:02x}{b:02x}"/>')
        x += run

svg = [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024">',
    f'  <rect x="{TILE[0]}" y="{TILE[0]}" width="{TILE[1]}" height="{TILE[1]}" rx="{R}" fill="{BG}"/>',
    '  <g shape-rendering="crispEdges">',
    *("    " + r for r in rects),
    "  </g>",
    "</svg>",
]
open(OUT, "w", newline="\n").write("\n".join(svg) + "\n")
print(f"{w}x{h} px, cell {cell}, {len(rects)} rects -> {OUT}")
