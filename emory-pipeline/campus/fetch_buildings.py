"""Download Emory-area building outlines from OpenStreetMap (ODbL, credit required)."""
import json, pathlib, urllib.parse, urllib.request

BBOX = "33.787,-84.332,33.805,-84.311"  # south,west,north,east
QUERY = f'[out:json][timeout:90];(way["building"]({BBOX});relation["building"]({BBOX}););out geom tags;'
OUT = pathlib.Path(__file__).parent / "data" / "osm_buildings.json"
ROADS = OUT.with_name("osm_roads.json")

req = urllib.request.Request(
    "https://overpass-api.de/api/interpreter",
    data=urllib.parse.urlencode({"data": QUERY}).encode(),
    headers={"User-Agent": "LabAtlas/1.0"},
)
with urllib.request.urlopen(req, timeout=120) as response:
    data = json.load(response)
OUT.parent.mkdir(exist_ok=True)
OUT.write_text(json.dumps(data), encoding="utf-8")
named = [e for e in data["elements"] if e.get("tags", {}).get("name")]
print(len(data["elements"]), "buildings,", len(named), "named")
for e in named:
    t = e["tags"]
    print(e["type"], e["id"], t["name"], "|", t.get("building:levels", "?"), "|", t.get("addr:housenumber", ""), t.get("addr:street", ""))

query = f'[out:json][timeout:90];way["highway"~"^(primary|secondary|tertiary|residential|unclassified|service|pedestrian|footway)$"]({BBOX});out geom tags;'
req = urllib.request.Request(req.full_url, data=urllib.parse.urlencode({"data": query}).encode(), headers={"User-Agent": "LabAtlas/1.0"})
with urllib.request.urlopen(req, timeout=120) as response:
    ROADS.write_text(json.dumps(json.load(response)), encoding="utf-8")
print("roads saved")
