"""Predicted upper floor of HSRB II, drawn in the frame of the published level 1 figure.

This is NOT a floor plan. It is assembled from: the level 1 figure (tower positions), HOK's published
description (dry office tower and wet lab tower either side of an atrium; open labs split by a
"ghost corridor"; four five-module laboratories and eight principal investigators a floor; lab
support beside them; write-up desks facing the atrium) and atrium photographs (curved balconies); one round atrium ringed by four ledges, as described by the person who uses this map.
"""
import math
from pathlib import Path

OUT = Path(__file__).resolve().parent / "data" / "floorplans" / "hsrb2_predicted.svg"
W, H = 1323, 900


def along(line, t):
    """Point a fraction t of the way along a polyline, measured by x."""
    x = line[0][0] + (line[-1][0] - line[0][0]) * t
    for (x0, y0), (x1, y1) in zip(line, line[1:]):
        if x <= x1:
            return x, y0 + (y1 - y0) * (x - x0) / (x1 - x0)
    return line[-1]


def cell(top, bottom, t0, t1, v0, v1):
    """Four-sided piece of a bent band: t runs along it, v from its top edge to its bottom edge."""
    def at(t, v):
        (ax, ay), (bx, by) = along(top, t), along(bottom, t)
        return f"{ax + (bx - ax) * v:.1f},{ay + (by - ay) * v:.1f}"
    return f'<polygon points="{at(t0, v0)} {at(t1, v0)} {at(t1, v1)} {at(t0, v1)}"/>'


def text(x, y, words, size=19):
    wide = len(words) * size * 0.56 + 14
    return (f'<rect x="{x - wide / 2:.0f}" y="{y - size:.0f}" width="{wide:.0f}" height="{size * 1.5:.0f}" rx="4" '
            f'fill="#0a162a" fill-opacity=".88" stroke="none"/><text x="{x}" y="{y}" font-size="{size}" text-anchor="middle" '
            f'fill="#cfefff" stroke="none" font-family="Segoe UI, sans-serif" font-weight="600">{words}</text>')


def draw():
    wet_top = [(170, 520), (600, 492), (1140, 420)]
    wet_low = [(115, 795), (545, 826), (1195, 668)]
    dry_top = [(165, 372), (445, 185), (885, 52)]
    dry_low = [(262, 446), (545, 268), (940, 118)]
    thin, wall = [], []

    # wet lab tower: support rooms on the atrium side, four open labs behind them
    for i in range(16):
        thin.append(cell(wet_top, wet_low, i / 16 + .004, (i + 1) / 16 - .004, 0.03, 0.22))
    for lab in range(4):
        left, right = 0.035 + lab * 0.238, 0.035 + lab * 0.238 + 0.222
        wall.append(cell(wet_top, wet_low, left, right, 0.30, 0.97))
        module = (right - left) / 5
        for m in range(5):
            x = left + m * module
            for v0, v1 in ((0.34, 0.58), (0.68, 0.93)):
                thin.append(cell(wet_top, wet_low, x + module * .18, x + module * .42, v0, v1))
                thin.append(cell(wet_top, wet_low, x + module * .58, x + module * .82, v0, v1))
    thin.append(cell(wet_top, wet_low, 0.02, 0.98, 0.605, 0.655))  # ghost corridor

    # dry tower: offices on the outside wall, open write-up desks facing the atrium
    for i in range(18):
        wall.append(cell(dry_top, dry_low, i / 18, (i + 1) / 18, 0.0, 0.38))
    for i in range(14):
        for v in (0.58, 0.78):
            thin.append(cell(dry_top, dry_low, 0.03 + i * 0.068, 0.03 + i * 0.068 + 0.045, v, v + 0.13))

    wet_ring = " ".join(f"{x},{y}" for x, y in wet_top + wet_low[::-1])
    dry_ring = " ".join(f"{x},{y}" for x, y in dry_top + dry_low[::-1])
    support, benches, offices, desks = [], [], [], []
    for i in range(16):
        support.append(cell(wet_top, wet_low, i / 16 + .004, (i + 1) / 16 - .004, 0.04, 0.23))
    labs = []
    for lab in range(4):
        left, right = 0.035 + lab * 0.238, 0.035 + lab * 0.238 + 0.222
        labs.append(cell(wet_top, wet_low, left, right, 0.29, 0.96))
        module = (right - left) / 5
        for m in range(5):
            x = left + m * module
            for v0, v1 in ((0.34, 0.57), (0.69, 0.92)):
                benches.append(cell(wet_top, wet_low, x + module * .18, x + module * .42, v0, v1))
                benches.append(cell(wet_top, wet_low, x + module * .58, x + module * .82, v0, v1))
    corridor = cell(wet_top, wet_low, 0.02, 0.98, 0.595, 0.665)
    for i in range(18):
        offices.append(cell(dry_top, dry_low, i / 18 + .003, (i + 1) / 18 - .003, 0.05, 0.40))
    for i in range(14):
        for v in (0.57, 0.78):
            desks.append(cell(dry_top, dry_low, 0.03 + i * 0.068, 0.03 + i * 0.068 + 0.045, v, v + 0.13))

    cx, cy, tilt = 620, 372, math.radians(-17)

    def oval(rx, ry, deg):
        x, y = rx * math.cos(math.radians(deg)), ry * math.sin(math.radians(deg))
        return (f"{cx + x * math.cos(tilt) - y * math.sin(tilt):.1f},"
                f"{cy + x * math.sin(tilt) + y * math.cos(tilt):.1f}")

    ledges = []  # four balcony arcs with a gap between each
    for start in (8, 98, 188, 278):
        outer = [oval(214, 100, start + k * 7.4) for k in range(11)]
        inner = [oval(160, 66, start + k * 7.4) for k in range(10, -1, -1)]
        ledges.append(f'<polygon points="{" ".join(outer + inner)}"/>')
    void = " ".join(oval(150, 58, d) for d in range(0, 360, 8))
    stair = "".join(f"M{oval(150 - k * 16, 20, 150)}L{oval(150 - k * 16, 58, 150)}" for k in range(7))
    svg = (f'<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{H}" viewBox="0 0 {W} {H}">'
           '<defs><radialGradient id="sky" cx="50%" cy="45%" r="65%"><stop offset="0" stop-color="#e9f8ff" stop-opacity=".85"/>'
           '<stop offset=".55" stop-color="#6fc3ee" stop-opacity=".4"/><stop offset="1" stop-color="#2a6c99" stop-opacity=".25"/></radialGradient></defs>'
           # soft shadow under each tower, then its floor slab
           f'<g fill="#02060d" opacity=".5" transform="translate(10 16)"><polygon points="{wet_ring}"/><polygon points="{dry_ring}"/></g>'
           f'<g fill="#17304f" stroke="#cfe9f7" stroke-width="4" stroke-linejoin="round"><polygon points="{wet_ring}"/><polygon points="{dry_ring}"/></g>'
           f'<g fill="#8a78b8" fill-opacity=".75" stroke="#d9d0f2" stroke-width="1">{"".join(support)}</g>'
           f'<g fill="#1f7a86" fill-opacity=".55" stroke="#8fe0e4" stroke-width="1.6">{"".join(labs)}</g>'
           f'<g fill="#bdeff0" fill-opacity=".8">{"".join(benches)}</g>'
           f'<g fill="#0f2540">{corridor}</g>'
           f'<g fill="#c89b5e" fill-opacity=".8" stroke="#f3ddb8" stroke-width="1">{"".join(offices)}</g>'
           f'<g fill="#f6e7c9" fill-opacity=".75">{"".join(desks)}</g>'
           f'<polygon points="{void}" fill="url(#sky)" stroke="#f4fbff" stroke-width="3"/>'
           f'<g fill="#e8f4fb" fill-opacity=".92" stroke="#ffffff" stroke-width="2" stroke-linejoin="round">{"".join(ledges)}</g>'
           + text(cx, cy + 6, "Open atrium") + text(560, 672, "Open wet labs") + text(760, 500, "Lab support")
           + text(330, 370, "Offices") + text(700, 228, "Write-up desks")
           + "</svg>")
    OUT.write_text(svg, encoding="utf-8")
    print(OUT.name, len(svg), "bytes")


if __name__ == "__main__":
    draw()
