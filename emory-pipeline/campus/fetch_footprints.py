"""Get one outline per building in buildings.py from OpenStreetMap (ODbL, credit required).

Rows with a way id use the downloaded campus file. Rows with search text are looked up
on Nominatim, at most one request a second; if only a point is found, a plain square is
used and marked as such.
"""
import json
import pathlib
import time
import urllib.parse
import urllib.request

from buildings import ROWS

HERE = pathlib.Path(__file__).parent
OUT = HERE / "data" / "footprints.json"


def lookup(text):
    params = {"q": text, "format": "jsonv2", "limit": 5, "polygon_geojson": 1}
    request = urllib.request.Request("https://nominatim.openstreetmap.org/search?" + urllib.parse.urlencode(params),
                                     headers={"User-Agent": "LabAtlas/1.0"})
    with urllib.request.urlopen(request, timeout=60) as response:
        results = json.load(response)
    time.sleep(1.1)
    for result in results:
        shape = result.get("geojson", {})
        if shape.get("type") == "Polygon" and result.get("category") in ("building", "amenity"):
            points = shape["coordinates"][0]
            lons, lats = [p[0] for p in points], [p[1] for p in points]
            # A hospital "amenity" outline can be a whole campus; keep only building-sized ones.
            if max(lons) - min(lons) < 0.0022 and max(lats) - min(lats) < 0.0018:
                return {"points": [[p[1], p[0]] for p in points], "square": False, "levels": None}
    if not results:
        return None
    lat, lon = float(results[0]["lat"]), float(results[0]["lon"])
    half_lat, half_lon = 0.00018, 0.00022
    square = [[lat - half_lat, lon - half_lon], [lat - half_lat, lon + half_lon],
              [lat + half_lat, lon + half_lon], [lat + half_lat, lon - half_lon]]
    return {"points": square, "square": True, "levels": None}


def main():
    campus = json.loads((HERE / "data" / "osm_buildings.json").read_text(encoding="utf-8"))
    ways = {e["id"]: e for e in campus["elements"] if e["type"] == "way"}
    out = {}
    for key, label, _short, _kind, _pattern, source in ROWS:
        if isinstance(source, int):
            element = ways[source]
            levels = element.get("tags", {}).get("building:levels", "")
            out[key] = {"points": [[p["lat"], p["lon"]] for p in element["geometry"]], "square": False,
                        "levels": int(levels) if levels.isdigit() else None, "way": source}
        else:
            found = lookup(source)
            if found is None:
                print("NOT FOUND", label)
                continue
            out[key] = found
        print(key, "square" if out[key]["square"] else "outline")
    OUT.write_text(json.dumps(out), encoding="utf-8")


if __name__ == "__main__":
    main()
