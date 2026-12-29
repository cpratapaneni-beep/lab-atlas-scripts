"""Give each line drawing a soft floor fill: everything the walls enclose, found by flooding from outside."""
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageFilter

FOLDER = Path(__file__).resolve().parent / "data" / "floorplans"
FLOOR, WALL = (30, 62, 98), (196, 232, 250)


def tint(path, out):
    lines = Image.open(path).convert("RGBA").getchannel("A")
    pad = 24
    alpha = Image.new("L", (lines.width + pad * 2, lines.height + pad * 2), 0)
    alpha.paste(lines, (pad, pad))
    # thicken lines so door gaps close, flood the outside, then give the thickness back
    solid = alpha.point(lambda v: 255 if v > 90 else 0).filter(ImageFilter.MaxFilter(15))
    ImageDraw.floodfill(solid, (0, 0), 128)
    inside = solid.point(lambda v: 0 if v == 128 else 255).filter(ImageFilter.MinFilter(13))
    result = Image.new("RGBA", alpha.size, (0, 0, 0, 0))
    shadow = Image.new("RGBA", alpha.size, (2, 6, 13, 0))
    shadow.putalpha(ImageChops.offset(inside, 9, 12).filter(ImageFilter.GaussianBlur(9)).point(lambda v: v * 6 // 10))
    slab = Image.new("RGBA", alpha.size, FLOOR + (0,))
    slab.putalpha(inside.point(lambda v: v * 92 // 100))
    walls = Image.new("RGBA", alpha.size, WALL + (0,))
    walls.putalpha(alpha)
    for layer in (shadow, slab, walls):
        result.alpha_composite(layer)
    result.crop((pad, pad, pad + lines.width, pad + lines.height)).save(out)
    print(out.name)


if __name__ == "__main__":
    for name in ("hsrb1_1", "hsrb1_2", "hsrb1_3", "whitehead_3"):
        tint(FOLDER / f"{name}.png", FOLDER / f"{name}_tint.png")
