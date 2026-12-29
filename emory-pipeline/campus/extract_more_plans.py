"""Turn two published plan figures into the same cyan line drawings as HSRB I.

Whitehead floor 3: NREL case study, page 3 (vector). HSRB II level 1: SEFA article, page 2 (image).
Neither has room numbers. Sources are saved in data/cache/plans/ as whitehead.pdf and hsrb2.pdf.
"""
from pathlib import Path

import pymupdf
from PIL import Image

HERE = Path(__file__).resolve().parent
CYAN = (127, 212, 255)


def cyan(gray, gain, path):
    """Dark ink becomes opaque cyan, white paper becomes transparent. Cropped to the ink."""
    ink = Image.frombytes("L", (gray.width, gray.height), gray.samples)
    alpha = ink.point(lambda v: 0 if (245 - v) * gain < 12 else min(255, int((245 - v) * gain)))
    drawing = Image.new("RGBA", ink.size, CYAN)
    drawing.putalpha(alpha)
    drawing = drawing.crop(alpha.getbbox())
    drawing.save(path)
    print(path.name, *drawing.size)


def whitehead(source, path):
    """Keep the thin black wall lines; the legend, shafts, scale bar and colour fills are left out."""
    old = pymupdf.open(source)[2]
    page = pymupdf.open().new_page(width=old.rect.width, height=old.rect.height)
    shape = page.new_shape()
    for d in old.get_drawings():
        if d["type"] != "s" or abs((d["width"] or 0) - 0.42) > 0.01 or d["rect"].y0 < 440:
            continue
        for item in d["items"]:
            if item[0] == "l":
                shape.draw_line(item[1], item[2])
            elif item[0] == "c":
                shape.draw_bezier(*item[1:5])
            elif item[0] == "re":
                shape.draw_rect(item[1])
            elif item[0] == "qu":
                shape.draw_quad(item[1])
        shape.finish(color=(0, 0, 0), width=0.42, closePath=d["closePath"])
    shape.commit()
    cyan(page.get_pixmap(dpi=220, colorspace=pymupdf.csGRAY), 1.6, path)


def hsrb2(source, path):
    doc = pymupdf.open(source)
    pix = pymupdf.Pixmap(doc, doc[1].get_images(full=True)[0][0])
    if pix.colorspace.n != 3:
        pix = pymupdf.Pixmap(pymupdf.csRGB, pix)
    # redraw three times larger so labels stay legible when zoomed
    page = pymupdf.open().new_page(width=pix.width, height=pix.height)
    page.insert_image(page.rect, pixmap=pix)
    cyan(page.get_pixmap(matrix=pymupdf.Matrix(3, 3), colorspace=pymupdf.csGRAY), 1.7, path)


if __name__ == "__main__":
    cache, out = HERE / "data" / "cache" / "plans", HERE / "data" / "floorplans"
    whitehead(cache / "whitehead.pdf", out / "whitehead_3.png")
    hsrb2(cache / "hsrb2.pdf", out / "hsrb2_1.png")
