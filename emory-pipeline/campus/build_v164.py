"""Build campus.html and add the "Campus map" button to the Atlas page.

    python build_v164.py --page <v163 page> --out <folder>

Writes <folder>/campus.html and <folder>/Emory_Lab_Atlas_v164_full.html.
Needs data/labs.json (collect_labs.py), data/footprints.json (fetch_footprints.py)
and data/osm_buildings.json (fetch_buildings.py).
"""
import argparse
import base64
import json
import math
import pathlib

from buildings import ROWS

HERE = pathlib.Path(__file__).parent
ATLAS_NAME = "Emory_Lab_Atlas_v164_full.html"
LAT0, LON0 = 33.7955, -84.3215
CONTEXT_METRES = 700
# Published floor counts: HSRB II has six floors above two lower levels. Other buildings use
# OpenStreetMap, or the highest floor in people's room numbers, and are marked as a guess.
FLOORS = {"hsrb2": [-2, -1, 1, 2, 3, 4, 5, 6]}
GUESSED_FLOORS = 4


def metres(lat, lon):
    east = (lon - LON0) * 111320 * math.cos(math.radians(LAT0))
    north = (lat - LAT0) * 110540
    return [round(east, 1), round(north, 1)]


def outline(points):
    points = [metres(*p) for p in points]
    if points[0] == points[-1]:
        points.pop()
    return points


def context_shapes(taken):
    raw = json.loads((HERE / "data" / "osm_buildings.json").read_text(encoding="utf-8"))
    out = []
    for element in raw["elements"]:
        if element["type"] != "way" or element["id"] in taken or "geometry" not in element:
            continue
        points = outline([[p["lat"], p["lon"]] for p in element["geometry"]])
        if len(points) < 3 or math.hypot(*points[0]) > CONTEXT_METRES:
            continue
        levels = element.get("tags", {}).get("building:levels", "")
        out.append({"id": element["id"], "h": int(levels) * 4.0 if levels.isdigit() else 11.0, "p": points,
                    "name": element.get("tags", {}).get("name", "")})
    return out


def roads():
    raw = json.loads((HERE / "data" / "osm_roads.json").read_text(encoding="utf-8"))
    out = []
    for element in raw["elements"]:
        points = outline([[p["lat"], p["lon"]] for p in element["geometry"]] + [[LAT0, LON0]])[:-1]
        if min(math.hypot(*p) for p in points) > CONTEXT_METRES * 1.3:
            continue
        tags = element.get("tags", {})
        width = {"primary": 16, "secondary": 13, "tertiary": 11, "residential": 8, "unclassified": 8,
                 "service": 5, "pedestrian": 4, "footway": 2}[tags["highway"]]
        out.append({"w": width, "n": tags.get("name", "") if width >= 8 else "", "p": points})
    return sorted(out, key=lambda road: road["w"])


def drawing(path):
    raw = path.read_bytes()
    width, height = (int.from_bytes(raw[i:i + 4], "big") for i in (16, 20))
    return "data:image/png;base64," + base64.b64encode(raw).decode(), width, height


# area names read off the HSRB II figure, as percent of its width and height
HSRB2_AREAS = [["Classroom and workplace", 52, 27.8], ["Landscaped terrace", 78.1, 31.6], ["Social hub", 56, 42.3],
               ["PI lab neighbourhood", 30.1, 76.2], ["Innovation labs", 62.1, 70.7], ["Incubator", 80.6, 64.6]]


def best(path):
    """The tinted copy of a drawing, when tint_plans.py has made one."""
    tinted = path.with_name(path.stem + "_tint.png")
    return tinted if tinted.exists() else path


def other_plans():
    """Published drawings without room numbers, if extract_more_plans.py has been run."""
    folder = HERE / "data" / "floorplans"
    plans = {}
    # (building, file, floor drawn, floors shown, link text, link)
    for key, name, drawn, floors, title, url in (
        ("whitehead", "whitehead_3.png", 3, range(2, 9), "a 2005 laboratory case study",
         "https://docs.nlr.gov/docs/fy05osti/36993.pdf"),
        ("hsrb2", "hsrb2_1.png", 1, (1,), "a 2025 award article",
         "https://www.sefalabs.com/assets/docs/White-Papers/Lab-of-The-Year-Articles/"
         "2025%20-%20SEFA%20LOY%20Emory%20University%5EJ%20HSRB-II%20Article.pdf"),
    ):
        if not (folder / name).exists():
            continue
        img, width, height = drawing(best(folder / name))
        for floor in floors:
            plans.setdefault(key, {})[str(floor)] = {
                "img": img, "ratio": round(width / height, 4), "rooms": {}, "borrowed": floor != drawn,
                "labels": HSRB2_AREAS if key == "hsrb2" else [],
                "drawn": drawn, "title": title, "url": url}
    predicted = folder / "hsrb2_predicted.svg"
    if predicted.exists():
        img = "data:image/svg+xml;base64," + base64.b64encode(predicted.read_bytes()).decode()
        for floor in (2, 3, 4, 5, 6):
            plans.setdefault("hsrb2", {})[str(floor)] = {"img": img, "ratio": round(1323 / 900, 4), "rooms": {},
                                                        "predicted": True, "labels": []}
    return plans


def floor_plans():
    """Drawings and room positions, if extract_plans.py has been run. Floor 4 has no own drawing."""
    folder = HERE / "data" / "floorplans"
    if not (folder / "rooms.json").exists():
        return other_plans()
    rooms = json.loads((folder / "rooms.json").read_text(encoding="utf-8"))
    plans = {}
    for floor in (1, 2, 3, 4):
        drawn = 3 if floor == 4 else floor
        raw = best(folder / f"hsrb1_{drawn}.png").read_bytes()
        width, height = (int.from_bytes(raw[i:i + 4], "big") for i in (16, 20))
        at = {(f"{name[0]}{floor}{name[2:]}" if floor == 4 else name): [round(x / width * 100, 2), round(y / height * 100, 2)]
              for name, (x, y) in rooms[str(drawn)].items()}
        plans[str(floor)] = {"img": "data:image/png;base64," + base64.b64encode(raw).decode(), "ratio": round(width / height, 4),
                             "rooms": at, "borrowed": drawn != floor, "drawn": drawn,
                             "labels": [[name, *spot] for name, spot in at.items()],
                             "title": "a Pediatrics floor plan", "url": "https://pedsresearch.org/_files/HSRB_FloorPlans.pdf"}
    return {"hsrb1": plans, **other_plans()}


def campus_data():
    found = json.loads((HERE / "data" / "labs.json").read_text(encoding="utf-8"))
    footprints = json.loads((HERE / "data" / "footprints.json").read_text(encoding="utf-8"))
    buildings, shapes = [], []
    for key, label, short, kind, _pattern, _source in ROWS:
        seen = [e["floor"] for e in found["labs"] if e["building"] == key and e["floor"] is not None]
        if not any(e["building"] == key for e in found["labs"]):
            continue
        shape = footprints.get(key)
        if shape is None:
            raise SystemExit(f"no outline for {key}: run fetch_footprints.py")
        floors, guess = FLOORS.get(key), False
        if floors is None:
            guess = shape["levels"] is None
            top = max([shape["levels"] or GUESSED_FLOORS] + seen)
            floors = list(range(1, top + 1))
        points = outline(shape["points"])
        far = math.hypot(*points[0]) > CONTEXT_METRES
        buildings.append({"key": key, "label": label, "short": short, "kind": kind, "way": shape.get("way", key),
                          "floors": floors, "guess": guess, "square": shape["square"], "far": far,
                          "at": [round(sum(p[i] for p in shape["points"]) / len(shape["points"]), 6) for i in (0, 1)]})
        shapes.append({"id": shape.get("way", key), "h": len([f for f in floors if f > 0]) * 4.0, "p": points})
    # Raw address text stays out of the page: floor and room number only.
    labs = [{"id": e["id"], "n": e["name"], "b": e["building"], "f": e["floor"], "r": e.get("room", ""),
             "y": e["date"][:4], "s": e["source"], "d": e["from"], "w": e.get("role", "")} for e in found["labs"]]
    taken = {shape["id"] for shape in shapes}
    return {"atlas": ATLAS_NAME, "checked": found["checked"], "since": found["since"],
            "placed": found["people_placed"], "total": found["people_in_atlas"],
            "plans": floor_plans(), "buildings": buildings, "roads": roads(), "labs": labs, "shapes": shapes + context_shapes(taken)}


def sub(text, old, new, label):
    if text.count(old) != 1:
        raise SystemExit(f"{label}: expected one match, found {text.count(old)}")
    return text.replace(old, new)


def atlas_page(page):
    page = sub(page, '<div class="seg theme-seg" id="themeSeg"',
               '<a class="campus-link" href="campus.html" target="campus">Campus map</a>\n'
               '  <div class="seg theme-seg" id="themeSeg"', "campus link")
    page = sub(page, "window.addEventListener('hashchange', applyHash);",
               "window.addEventListener('hashchange', applyHash);\n"
               "function openPersonFromHash(){\n"
               "  const found = /^#person-(\\d+)$/.exec(location.hash);\n"
               "  if(found && PIS[+found[1]]) openProfile(+found[1]);\n"
               "}\n"
               "window.addEventListener('hashchange', openPersonFromHash);", "person link")
    page = sub(page, "if(startView && startView !== 'atlas') go(startView, true);",
               "if(startView && startView !== 'atlas') go(startView, true);\n"
               "window.addEventListener('load', openPersonFromHash);", "boot")
    style = ("<style>.campus-link{font:inherit;font-size:13px;color:inherit;border:1px solid currentColor;"
             "border-radius:6px;padding:4px 10px;text-decoration:none;opacity:.85;white-space:nowrap}"
             ".campus-link:hover,.campus-link:focus-visible{opacity:1;text-decoration:underline}</style>\n")
    return sub(page, '<header class="masthead" id="masthead">',
               style + '<header class="masthead" id="masthead">', "style")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--page", required=True)
    parser.add_argument("--out", required=True)
    args = parser.parse_args()
    out = pathlib.Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    template = (HERE / "campus.template.html").read_text(encoding="utf-8")
    blob = json.dumps(campus_data(), separators=(",", ":")).replace("</", "<\\/")
    (out / "campus.html").write_text(sub(template, "__DATA__", blob, "data slot"), encoding="utf-8")
    page = pathlib.Path(args.page).read_bytes().decode("utf-8")
    (out / ATLAS_NAME).write_bytes(atlas_page(page).encode("utf-8"))
    for name in ("campus.html", ATLAS_NAME):
        print(name, (out / name).stat().st_size, "bytes")


if __name__ == "__main__":
    main()
