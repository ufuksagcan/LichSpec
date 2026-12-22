#!/usr/bin/env python3
"""
Build web/data/gaia_dr4.json: every Gaia DR4 table that can be looked up by source_id,
with its row count and description, read from the Gaia Archive's own table metadata.

    python tools/build_gaia_dr4_index.py

The star card uses it to offer all of DR4 for one star; the measurements themselves are
never copied, the card asks the archive for them when a table is opened.
"""
import json
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

import requests

URL = "https://gea.esac.esa.int/tap-server/tap/tables"
ESA = "{http://esa.int/xml/EsaTapPlus}"
OUT = Path(__file__).resolve().parent.parent / "web/data/gaia_dr4.json"


def main():
    r = requests.get(URL, timeout=180)
    r.raise_for_status()
    tables, total, other = [], 0, []
    for t in ET.fromstring(r.content).iter("table"):
        name = t.findtext("name") or ""
        if not name.startswith("gaiadr4."):
            continue
        total += 1
        cols = [c.findtext("name") for c in t.findall("column")]
        name = name.split(".", 1)[1]
        if "source_id" not in cols:
            other.append(name)
            continue
        desc = " ".join((t.findtext("description") or "").split())
        tables.append([name, int(t.get(ESA + "size") or 0), len(cols), desc[:200]])
    if not tables:
        sys.exit("no gaiadr4 tables in the archive metadata")
    tables.sort()
    OUT.write_text(json.dumps({
        "meta": {"source": URL, "tables_total": total, "without_source_id": sorted(other),
                 "cols": ["name", "rows", "columns", "description"]},
        "tables": tables}, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    print(f"{len(tables)} of {total} tables by source_id -> {OUT}")


if __name__ == "__main__":
    main()
