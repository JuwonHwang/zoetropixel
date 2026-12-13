#!/usr/bin/env python3
"""Quarter-view helmet from a 3D shape. Left: cel-shaded vector regions traced from the
render. Right: the same render sampled into flat pixel cells. Usage: helm3d.py <out.svg>"""
import math
import sys

OUT = sys.argv[1]
BG = "#1b1e30"
SCALE, PCX, PCY = 240, 516, 524          # units per model unit, projected centre
AZ, EL = math.radians(22), math.radians(22)
CELL, GY = 48, 128                       # pixel cell size and first row
S = 1                                    # sample step for the smooth half

# tone table: material -> (highlight, lit, base, shade)
TONES = {
    "dome": ("#e9f8fb", "#b4e6f0", "#86d2e3", "#5eafd0"),
    "band": ("#f3fbfc", "#dff5f8", "#b9e6ef", "#8fcfe0"),
    "face": ("#a9baf0", "#93a6e8", "#7890dc", "#5c72c2"),
    "rim": ("#8f7bd0", "#8f7bd0", "#6f5cb8", "#54459f"),
    "crest": ("#9a86d8", "#9a86d8", "#7763c0", "#5a48a8"),
    "hole": ("#14172a",) * 4,
}

sa, ca, se, ce = math.sin(AZ), math.cos(AZ), math.sin(EL), math.cos(EL)
RIGHT = (ca, 0.0, -sa)
UP = (-se * sa, ce, -se * ca)
FWD = (-ce * sa, -se, -ce * ca)
_l = [-1.0 * RIGHT[k] + 0.95 * UP[k] - 0.75 * FWD[k] for k in range(3)]
_n = math.sqrt(sum(v * v for v in _l))
LIGHT = [v / _n for v in _l]
_h = [LIGHT[k] - FWD[k] for k in range(3)]
_n = math.sqrt(sum(v * v for v in _h))
HALF = [v / _n for v in _h]

HOLES = []
for ang, y in ((-24, -0.46), (-46, -0.62), (24, -0.46), (46, -0.62)):
    rad = 1.0 - 0.18 * min(1.0, max(0.0, (-y - 0.15) / 0.93))
    HOLES.append((rad * math.sin(math.radians(ang)), y, rad * math.cos(math.radians(ang))))


def parts(x, y, z):
    """Distances of the helmet parts: (body, band, crest, slit, holes)."""
    rxz = math.sqrt(x * x + z * z)
    rad = 1.0 - 0.18 * min(1.0, max(0.0, (-y - 0.15) / 0.93))
    if y > 0.25:
        body = math.sqrt(x * x + (y - 0.25) ** 2 + z * z) - 1.0
    else:
        body = rxz - rad
    body = max(body, -(y + 1.08))
    band = max(rxz - 1.05, abs(y - 0.22) - 0.085)
    crest = max(abs(x) - 0.085, math.sqrt(x * x + (y - 0.25) ** 2 + z * z) - 1.17, 0.40 - y)
    qx, qy, qz = abs(x) - 0.82, abs(y + 0.06) - 0.12, abs(z - 1.0) - 0.62
    slit = max(qx, qy, qz)
    holes = min(math.sqrt((x - hx) ** 2 + (y - hy) ** 2 + (z - hz) ** 2) for hx, hy, hz in HOLES) - 0.085
    return body, band, crest, slit, holes


def sdf(x, y, z):
    body, band, crest, slit, holes = parts(x, y, z)
    return max(min(body, band, crest), -slit, -holes)


def shade(sx, sy):
    """Colour at screen-plane position (model units), or None for a miss."""
    ox = RIGHT[0] * sx + UP[0] * sy - FWD[0] * 4
    oy = RIGHT[1] * sx + UP[1] * sy - FWD[1] * 4
    oz = RIGHT[2] * sx + UP[2] * sy - FWD[2] * 4
    if sx * sx + sy * sy > 1.5 * 1.5:
        return None
    t = 4 - math.sqrt(1.5 * 1.5 - sx * sx - sy * sy)
    for _ in range(90):
        x, y, z = ox + FWD[0] * t, oy + FWD[1] * t, oz + FWD[2] * t
        d = sdf(x, y, z)
        if d < 0.0015:
            break
        t += d * 0.8
        if t > 6:
            return None
    else:
        return None
    body, band, crest, slit, holes = parts(x, y, z)
    if -slit > min(body, band, crest) - 0.004 or -holes > min(body, band, crest) - 0.004:
        return TONES["hole"][0]
    if crest <= body and crest <= band:
        mat = "crest"
    elif band <= body:
        mat = "band"
    elif y > 0.3:
        mat = "dome"
    elif y < -0.84:
        mat = "rim"
    else:
        mat = "face"
    e = 0.002
    nx = sdf(x + e, y, z) - sdf(x - e, y, z)
    ny = sdf(x, y + e, z) - sdf(x, y - e, z)
    nz = sdf(x, y, z + e) - sdf(x, y, z - e)
    n = math.sqrt(nx * nx + ny * ny + nz * nz) or 1.0
    nx, ny, nz = nx / n, ny / n, nz / n
    nl = nx * LIGHT[0] + ny * LIGHT[1] + nz * LIGHT[2]
    nh = nx * HALF[0] + ny * HALF[1] + nz * HALF[2]
    hi, lit, base, dark = TONES[mat]
    if nh > 0.985:
        return hi
    if nl > 0.6:
        return lit
    if nl > 0.08:
        return base
    return dark


def at(px, py):
    return shade((px - PCX) / SCALE, (PCY - py) / SCALE)


# --- right half: pixel cells; the seam is a stair that shifts by row
ROWS = range(0, 16)
SPLIT = dict(zip(ROWS, [0, 0, 1, 0, 0, -1, 0, 1, 0, 0, -1, 0, 0, 1, 0, 0]))
cells = []
for r in ROWS:
    y0 = GY + r * CELL
    for c in range(SPLIT[r], 9):
        x0 = 512 + c * CELL
        votes = {}
        for a in (0.2, 0.5, 0.8):
            for b in (0.2, 0.5, 0.8):
                col = at(x0 + a * CELL, y0 + b * CELL)
                if col:
                    votes[col] = votes.get(col, 0) + 1
        if sum(votes.values()) >= 5:
            cells.append((x0, y0, max(votes, key=votes.get)))

# --- left half: label image, then one traced outline per colour
X0, Y0, X1, Y1 = 180, 150, 512 + 2 * CELL, 900
W, H = (X1 - X0) // S, (Y1 - Y0) // S
img = [[at(X0 + (i + 0.5) * S, Y0 + (j + 0.5) * S) for i in range(W)] for j in range(H)]


def loops(col):
    nxt = {}
    for j in range(H):
        row = img[j]
        for i in range(W):
            if row[i] != col:
                continue
            if j == 0 or img[j - 1][i] != col:
                nxt.setdefault((i, j), []).append((i + 1, j))
            if i == W - 1 or row[i + 1] != col:
                nxt.setdefault((i + 1, j), []).append((i + 1, j + 1))
            if j == H - 1 or img[j + 1][i] != col:
                nxt.setdefault((i + 1, j + 1), []).append((i, j + 1))
            if i == 0 or row[i - 1] != col:
                nxt.setdefault((i, j + 1), []).append((i, j))
    out = []
    while nxt:
        start = next(iter(nxt))
        loop, cur = [], start
        while True:
            loop.append(cur)
            ends = nxt[cur]
            n = ends.pop()
            if not ends:
                del nxt[cur]
            cur = n
            if cur == start:
                break
        out.append(loop)
    return out


def simplify(pts, eps):
    """Douglas-Peucker on an open chain."""
    if len(pts) < 3:
        return pts
    (x1, y1), (x2, y2) = pts[0], pts[-1]
    dx, dy = x2 - x1, y2 - y1
    n = math.hypot(dx, dy) or 1e-9
    k, dmax = 0, 0.0
    for i in range(1, len(pts) - 1):
        d = abs((pts[i][0] - x1) * dy - (pts[i][1] - y1) * dx) / n
        if d > dmax:
            k, dmax = i, d
    if dmax <= eps:
        return [pts[0], pts[-1]]
    return simplify(pts[:k + 1], eps)[:-1] + simplify(pts[k:], eps)


def smooth(loop):
    p = [(X0 + i * S, Y0 + j * S) for i, j in loop]
    n = len(p)
    mid = [((p[k][0] + p[(k + 1) % n][0]) / 2, (p[k][1] + p[(k + 1) % n][1]) / 2) for k in range(n)]
    n = len(mid)                                       # one Chaikin pass
    ch = []
    for k in range(n):
        (ax, ay), (bx, by) = mid[k], mid[(k + 1) % n]
        ch += [(0.75 * ax + 0.25 * bx, 0.75 * ay + 0.25 * by), (0.25 * ax + 0.75 * bx, 0.25 * ay + 0.75 * by)]
    h = len(ch) // 2
    if h < 3:
        return ch
    return simplify(ch[:h + 1], 0.55)[:-1] + simplify(ch[h:] + ch[:1], 0.55)[:-1]


sys.setrecursionlimit(100000)
order = [t for m in ("rim", "face", "dome", "band", "crest", "hole") for t in TONES[m][::-1]]
seen, paths = set(), []
for col in order:
    if col in seen:
        continue
    seen.add(col)
    d = ""
    for lp in loops(col):
        if len(lp) < 16:
            continue
        sm = smooth(lp)
        d += "M" + "L".join(f"{x:.1f} {y:.1f}" for x, y in sm) + "Z"
    if d:
        paths.append((col, d))

clip = [(0, 0)]
for r in ROWS:
    x = 512 + SPLIT[r] * CELL
    clip += [(x, GY + r * CELL), (x, GY + (r + 1) * CELL)]
clip += [(0, 1024)]

o = ['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024">',
     "  <defs>",
     '    <clipPath id="smooth"><polygon points="' + " ".join(f"{x},{y}" for x, y in clip) + '"/></clipPath>',
     "  </defs>",
     f'  <rect x="100" y="100" width="824" height="824" rx="186" fill="{BG}"/>',
     '  <g clip-path="url(#smooth)" fill-rule="evenodd" stroke-width="1.2" stroke-linejoin="round">']
for col, d in paths:
    o.append(f'    <path fill="{col}" stroke="{col}" d="{d}"/>')
o.append("  </g>")
o.append('  <g shape-rendering="crispEdges">')
for x, y, c in cells:
    o.append(f'    <rect x="{x}" y="{y}" width="{CELL}" height="{CELL}" fill="{c}"/>')
o += ["  </g>", "</svg>"]
open(OUT, "w").write("\n".join(o) + "\n")
print(len(cells), "cells,", len(paths), "tone paths,", sum(len(d) for _, d in paths), "path bytes")
