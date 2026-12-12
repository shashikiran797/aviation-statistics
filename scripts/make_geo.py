"""Generate web/src/geo.js (coordinates of every domestic place + India outline) for the 3D route map: python scripts/make_geo.py

Sources, both public domain: OurAirports (airport coordinates) and Natural Earth 1:10m, India point-of-view edition (the boundary
as India depicts it). When DGCA adds a city, tests/test_geo.py fails: add its airport code to AIRPORT and re-run this.
"""
import csv
import io
import json
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
AIRPORTS = "https://davidmegginson.github.io/ourairports-data/airports.csv"
OUTLINE = "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/geojson/ne_10m_admin_0_countries_ind.geojson"

# dim_place.place (and dim_place.city where it differs) -> IATA code, or OurAirports ident when there is no IATA code
AIRPORT = {
    "Adampur": "AIP", "Agartala": "IXA", "Agatti Island": "AGX", "Agra": "AGR", "Ahmedabad": "AMD", "Aizawl": "AJL", "Ajmer": "KQH",
    "Aligarh": "HRH", "Ambikapur": "AHA", "Amravati": "AVR", "Amritsar": "ATQ", "Aurangabad": "IXU", "Ayodhya": "AYJ", "Azamgarh": "AZH",
    "Bagdogra": "IXB", "Bareilly": "BEK", "Bathinda": "BUP", "Belgaum": "IXG", "Bengaluru": "BLR", "Bhavnagar": "BHU", "Bhopal": "BHO",
    "Bhubaneswar": "BBI", "Bhuj": "BHJ", "Bidar": "IXX", "Bikaner": "BKB", "Bilaspur": "PAB", "Chandigarh": "IXC", "Chennai": "MAA",
    "Chitrakoot": "CWK", "Coimbatore": "CJB", "Cooch Behar": "COH", "Daman": "NMB", "Darbhanga": "DBR", "Datia": "IN-0410",
    "Dehradun": "DED", "Delhi": "DEL", "Delhi NCR (Hindon)": "HDO", "Deoghar": "DGH", "Dharamsala": "DHM", "Dibrugarh": "DIB",
    "Dimapur": "DMU", "Diu": "DIU", "Durgapur": "RDP", "Gangtok": "PYG", "Gautam Buddha Nagar": "DXN", "Gaya": "GAY",
    "Goa": "GOI", "Goa (Dabolim)": "GOI", "Goa (Mopa)": "GOX", "Goa (airport not specified)": "GOI", "Gondia": "GDB", "Gorakhpur": "GOP",
    "Guwahati": "GAU", "Gwalior": "GWL", "Hindon (Ghaziabad)": "HDO", "Hirasar (Rajkot)": "HSR", "Hisar": "HSS", "Hubli": "HBX",
    "Hyderabad": "HYD", "Imphal": "IMF", "Indore": "IDR", "Itanagar": "HGI", "Jabalpur": "JLR", "Jagdalpur": "JGB", "Jaipur": "JAI",
    "Jaisalmer": "JSA", "Jalgaon": "JLG", "Jammu": "IXJ", "Jamnagar": "JGA", "Jamshedpur": "IXW", "Jeypore": "PYB", "Jharsuguda": "JRG",
    "Jodhpur": "JDH", "Jorhat": "JRH", "Kadapa": "CDP", "Kalaburagi": "GBI", "Kandla": "IXY", "Kannur": "CNN", "Kanpur": "KNU",
    "Keshod": "IXK", "Khajuraho": "HJR", "Kishangarh": "KQH", "Kochi": "COK", "Kolhapur": "KLH", "Kolkata": "CCU", "Kozhikode": "CCJ",
    "Kullu": "KUU", "Kurnool": "KJB", "Kushinagar": "KBK", "Leh": "IXL", "Lilabari": "IXI", "Lucknow": "LKO", "Ludhiana": "LUH",
    "Madurai": "IXM", "Malvan": "SDW", "Mangaluru": "IXE", "Moradabad": "MZS", "Mumbai": "BOM", "Mundra": "VAMA", "Mysore": "MYQ",
    "Nagpur": "NAG", "Nanded": "NDC", "Nashik": "ISK", "Navi Mumbai": "NMI", "Pakyong": "PYG", "Pantnagar": "PGH", "Pasighat": "IXT",
    "Pathankot": "IXP", "Patna": "PAT", "Pithoragarh": "VIDF", "Porbandar": "PBD", "Port Blair": "IXZ", "Prayagraj": "IXD",
    "Puducherry": "PNY", "Pune": "PNQ", "Purnea": "VEPU", "Raipur": "RPR", "Rajahmundry": "RJA", "Rajkot": "RAJ", "Ranchi": "IXR",
    "Rewa": "REW", "Rourkela": "RRK", "Rupsi": "RUP", "Salem": "SXV", "Shillong": "SHL", "Shimla": "SLV", "Shirdi": "SAG",
    "Shivamogga": "RQY", "Shravasti": "VSV", "Silchar": "IXS", "Sindhudurg": "SDW", "Solapur": "SSE", "Srinagar": "SXR", "Surat": "STV",
    "Tezpur": "TEZ", "Tezu": "TEI", "Thiruvananthapuram": "TRV", "Tiruchirappalli": "TRZ", "Tirupati": "TIR", "Tuticorin": "TCR",
    "Udaipur": "UDR", "Utkela": "UKE", "Uttarlai": "VIUT", "Vadodara": "BDQ", "Varanasi": "VNS", "Vidyanagar": "VDY",
    "Vijayawada": "VGA", "Visakhapatnam": "VTZ", "Ziro": "ZER",
}


def fetch(url):
    return urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "make-geo/1.0"}), timeout=120).read().decode()


def simplify(pts, tol):
    """Douglas-Peucker on an open polyline."""
    keep, stack = {0, len(pts) - 1}, [(0, len(pts) - 1)]
    while stack:
        a, b = stack.pop()
        (x1, y1), (x2, y2) = pts[a], pts[b]
        dx, dy = x2 - x1, y2 - y1
        norm = (dx * dx + dy * dy) ** 0.5
        far, at = 0, None
        for i in range(a + 1, b):
            x, y = pts[i]
            d = abs(dy * (x - x1) - dx * (y - y1)) / norm if norm else ((x - x1) ** 2 + (y - y1) ** 2) ** 0.5
            if d > far:
                far, at = d, i
        if far > tol:
            keep.add(at)
            stack += [(a, at), (at, b)]
    return [pts[i] for i in sorted(keep)]


def main():
    rows = [r for r in csv.DictReader(io.StringIO(fetch(AIRPORTS))) if r["iso_country"] == "IN" and r["type"] != "closed"]
    by_code = {r["ident"]: r for r in rows} | {r["iata_code"]: r for r in rows if r["iata_code"]}
    missing = {p: c for p, c in AIRPORT.items() if c not in by_code}
    if missing:
        raise SystemExit(f"codes not in OurAirports: {missing}")
    places = {p: [round(float(by_code[c][k]), 3) for k in ("longitude_deg", "latitude_deg")] for p, c in sorted(AIRPORT.items())}
    # plain "Goa" in DGCA's tables may be either Goa airport: put it between them
    places["Goa (airport not specified)"] = [round((a + b) / 2, 3) for a, b in zip(places["Goa (Dabolim)"], places["Goa (Mopa)"])]
    for p, c in sorted(AIRPORT.items()):
        print(f"{p:30} {c:8} {by_code[c]['name']} ({by_code[c]['municipality']})")

    india = next(f for f in json.loads(fetch(OUTLINE))["features"] if f["properties"]["ADM0_A3"] == "IND")
    rings = []
    for (ring, *_holes) in india["geometry"]["coordinates"]:
        pts = [(p[0], p[1]) for p in ring]
        xs, ys = [p[0] for p in pts], [p[1] for p in pts]
        if max(max(xs) - min(xs), max(ys) - min(ys)) < 0.08:         # islets under ~9 km
            continue
        half = len(pts) // 2                                          # a closed ring has no chord: simplify it as two halves
        out = simplify(pts[:half + 1], 0.02) + simplify(pts[half:], 0.02)[1:-1]
        if len(out) >= 3:
            rings.append([[round(x, 2), round(y, 2)] for x, y in out])
    rings.sort(key=len, reverse=True)
    js = lambda o: json.dumps(o, ensure_ascii=False, separators=(",", ":"))
    (ROOT / "web/src/geo.js").write_text(
        "// Generated by scripts/make_geo.py, do not edit. [longitude, latitude].\n"
        "// Airport coordinates: OurAirports. Outline: Natural Earth 1:10m, India point of view. Both public domain.\n"
        "export const PLACES = {\n" + "".join(f"  {js(p)}: {js(c)},\n" for p, c in places.items()) + "};\n"
        "export const INDIA = [\n" + "".join(f"  {js(r)},\n" for r in rings) + "];\n", encoding="utf-8")
    print(len(places), "places;", len(rings), "rings,", sum(map(len, rings)), "points")


if __name__ == "__main__":
    main()
