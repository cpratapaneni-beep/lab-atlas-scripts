"""Pull the bare HSRB I drawings out of the public pediatrics floor plan PDF.

    python extract_plans.py <HSRB_FloorPlans.pdf>

Source: https://pedsresearch.org/_files/HSRB_FloorPlans.pdf
The PDF lays coloured boxes with people's names over the drawings. Only the drawings (the
wide image strips) are kept, so the old names are left behind. Writes data/floorplans/.

The PDF's "Fourth Floor" page repeats the third-floor drawing (its labels read E3xx), so
the page tells the reader that. data/floorplans/rooms.json holds the room-label positions,
read off the drawings by hand.
"""
import io
import pathlib
import sys

import pymupdf
from PIL import Image

OUT = pathlib.Path(__file__).parent / "data" / "floorplans"
PAGES = {1: 2, 2: 3, 3: 5, 4: 8}  # floor: page number in the PDF


def main():
    document = pymupdf.open(sys.argv[1])
    OUT.mkdir(parents=True, exist_ok=True)
    for floor, number in PAGES.items():
        page = document[number - 1]
        strips = sorted((info for info in page.get_image_info(xrefs=True) if info["width"] >= 1000),
                        key=lambda info: info["bbox"][0])
        images = [Image.open(io.BytesIO(document.extract_image(info["xref"])["image"])).convert("L")
                  for info in strips]
        width = max(image.width for image in images)
        sheet = Image.new("L", (width, sum(image.height for image in images)), 255)
        top = 0
        for image in images:
            sheet.paste(image.resize((width, image.height)), (0, top))
            top += image.height
        # Cyan lines on a clear background, to sit on the dark page.
        alpha = sheet.point(lambda g: min(255, int((255 - g) * 1.15)) // 32 * 36)
        lines = Image.new("RGBA", sheet.size, (159, 226, 255, 0))
        lines.putalpha(alpha)
        lines.quantize(16).save(OUT / f"hsrb1_{floor}.png", optimize=True)
        print("floor", floor, sheet.size, len(images), "strips")


if __name__ == "__main__":
    main()
