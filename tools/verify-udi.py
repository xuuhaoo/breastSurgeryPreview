"""Offline comparison of assets/catalog/catalog.js with NMPA downloads. See docs/catalog-sources.md."""

import argparse
from collections import Counter, defaultdict
from decimal import Decimal
import json
from pathlib import Path
import re
import unicodedata
import xml.etree.ElementTree as ET
import zipfile


CATALOG = Path(__file__).resolve().parents[1] / "assets/catalog/catalog.js"
MOTIVA = {"M": "MINI", "D": "DEMI", "F": "FULL", "C": "CORSÉ"}
CPG = {"1": 311, "7": 312, "6": 313, "8": 321, "5": 322, "2": 323, "3": 331, "9": 332, "4": 333}
REGISTRANTS = {
    "EstablishmentLabsSA": "Motiva",
    "Mentor美诺": "Mentor",
    "MentorMedicalSystemsBV美诺医疗系统有限公司": "Mentor",
}


def check(ok, message):
    if not ok:
        raise ValueError(message)


def catalog_rows(path):
    # The array literal is JSON. Do not execute downloaded or local JavaScript.
    data = path.read_text(encoding="utf-8").split("const implantCatalog = ", 1)[-1]
    groups = json.loads(data.strip().rstrip(";"), parse_float=Decimal)
    result = {}
    for group in groups:
        for row in group["sizes"]:
            code = row[0]
            check(len(row) == 7 and code not in result, f"{code} malformed or duplicate model")
            result[code] = (group, row)
    return result


def fields(element):
    return {c.tag: (c.text or "").strip() for c in element if not len(c)}


def archive_records(path):
    # The full release is > 17 GB uncompressed. Read one XML part at a time
    # and parse only devices belonging to the two registrants.
    marker = re.compile(rb"<ylqxzcrbarmc>(?:Mentor|Establishment Labs)")
    records = defaultdict(list)
    with zipfile.ZipFile(path) as archive:
        for part in archive.infolist():
            if not part.filename.lower().endswith(".xml"):
                continue
            xml = archive.read(part)
            for match in marker.finditer(xml):
                begin = xml.rfind(b"<device>", 0, match.start())
                end = xml.index(b"</device>", match.end())
                check(begin >= 0, f"{part.filename} invalid device boundary")
                item = fields(ET.fromstring(xml[begin:end + len(b"</device>")]))
                if item["flbm"] == "13-09-03":
                    records[item["ggxh"]].append(item)
    return records


def brand(item):
    company = re.sub(r"[\s.,]", "", item["ylqxzcrbarmc"])
    return REGISTRANTS.get(company)


def dimensions(group, item):
    code = item["ggxh"]
    desc = re.sub(r"\s+", "", unicodedata.normalize("NFKC", item["cpms"]))
    if group["brand"] == "Motiva":
        profile = MOTIVA[code[3]]
        match = re.search(r"容积\(cc\):(\d+);充盈度:100%;基底直径\(cm\):?([\d.]+);凸度\(cm\):([\d.]+)", desc)
        check(match and re.fullmatch(r"ERS[MDFC]-\d+Q", code) and group["name"].endswith(profile)
              and "ErgonomixTMRoundSilkSurfaceTM" + profile.replace("É", "E") + "withQid" in desc,
              f"{code} unexpected Ergonomix Qid description or profile")
        cc, base, projection = map(Decimal, match.groups())
        return "round", [cc, base * 10, base * 10, projection * 10]

    def mm(value, unit):
        return Decimal(value) * (10 if unit == "cm" else 1)

    match = re.fullmatch(
        r"[容体]积(\d+)cc,(直径|宽度)([\d.]+)([mc]m),"
        r"(?:(长度|直径)([\d.]+)([mc]m),)?凸度([\d.]+)([mc]m)", desc)
    check(match, f"{code} unrecognized Mentor dimensions")
    cc, axis, width, wu, second, height, hu, projection, pu = match.groups()
    check(axis == ("宽度" if second else "直径"), f"{code} unexpected base axes")
    if second:
        check(group["name"].endswith(f"CPG {CPG[code[-1]]}"), f"{code} unexpected CPG group")
    w = mm(width, wu)
    return ("anatomic" if second else "round"), [
        Decimal(cc), w, mm(height, hu) if second else w, mm(projection, pu)]


def verify_udi(rows, records, history):
    missing = set(rows) ^ set(records)
    check(not missing, f"Catalog and archive model sets differ: {sorted(missing)}")
    counts = Counter()
    for code, (group, row) in rows.items():
        items = records[code]
        key, di = row[5:]
        primary = [r for r in items if (r["deviceRecordKey"], r["zxxsdycpbs"]) == (key, di)]
        check(len(primary) == 1, f"{code} UDI key / DI mismatch")
        check(primary[0]["versionTime"] == max(r["versionTime"] for r in items),
              f"{code} newer UDI entry available")
        for r in items:
            check(brand(r) == group["brand"] and group["registration"] in r["zczbhhzbapzbh"].split(","),
                  f"{code} registrant or registration mismatch")

        compare = items
        if code in history:
            old, date = history[code]
            check((old["ggxh"], old["deviceRecordKey"], old["zxxsdycpbs"]) == (code, key, di)
                  and old["flbm"] == "13-09-03" and old["versionNumber"] == "3" and old["versionTime"] == date
                  and brand(old) == group["brand"] and group["registration"] in old["zczbhhzbapzbh"].split(","),
                  f"{code} wrong historical XML")
            # Only this specific revision omits dimensions. Do not silently
            # replace a future revision with the historical record.
            if code == "ERSM-105Q":
                check(primary[0]["versionNumber"] == "4" and primary[0]["versionTime"] == "2024-12-03"
                      and "容积" not in primary[0]["cpms"], f"{code} recheck the new UDI description")
                compare = [r for r in items if r is not primary[0]]
            compare = compare + [old]

        # Four 332 records call the second axis “diameter”. Require a second
        # source explicitly naming length, with all four numeric fields equal.
        if group["shape"] == "anatomic":
            check(any("长度" in r["cpms"] for r in compare), f"{code} missing explicit length")
        for r in compare:
            shape, values = dimensions(group, r)
            check(shape == group["shape"] and values == row[1:5],
                  f"{code} expected {shape} {list(map(str, values))}, catalog {group['shape']} {row[1:5]}")
        counts[group["brand"], group["shape"]] += 1
    check(counts == {("Motiva", "round"): 77, ("Mentor", "round"): 319, ("Mentor", "anatomic"): 112},
          f"Unexpected coverage: {counts}")
    print(f"UDI: {sum(map(len, records.values()))} records, {len(rows)} models matched, including both historical checks")


def verify_motiva(rows, path):
    text = path.read_text(encoding="utf-8")
    check("Q Inside® (Q)" in text and "Motiva Ergonomix® Round" in text, "Wrong Motiva matrix")
    # Catalog, A, B, two arc lengths (C) and V. C is not the implant height.
    pattern = r"(ERS[MDFC]-\d+)\s+([\d.]+)\s+([\d.]+)\s+[\d.]+\s+[\d.]+\s+(\d+)"
    matrix = {}
    for model, base, projection, volume in re.findall(pattern, text):
        key = model + "Q"
        check(key not in matrix, f"{model} duplicate Motiva row")
        matrix[key] = [Decimal(volume), Decimal(base) * 10, Decimal(projection) * 10]
    local = {code: [s[1], s[2], s[4]] for code, (g, s) in rows.items() if g["brand"] == "Motiva"}
    for code, values in local.items():
        check(matrix.get(code) == values, f"{code} Motiva catalog mismatch: {matrix.get(code)} vs {values}")
    print(f"Motiva: {len(local)} matched, {len(matrix) - len(local)} additional international models")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path, help="NMPA full XML ZIP")
    parser.add_argument("motiva_v3", type=Path, help="ERSM-105Q version 3 XML")
    parser.add_argument("mentor_v3", type=Path, help="334-1309 version 3 XML")
    parser.add_argument("--motiva", type=Path, help="Rendered English Ergonomix Round matrix text")
    args = parser.parse_args()
    try:
        catalog = catalog_rows(CATALOG)
        history = {
            "ERSM-105Q": (fields(ET.parse(args.motiva_v3).getroot()), "2023-12-20"),
            "334-1309": (fields(ET.parse(args.mentor_v3).getroot()), "2022-05-26"),
        }
        verify_udi(catalog, archive_records(args.archive), history)
        if args.motiva:
            verify_motiva(catalog, args.motiva)
    except (ValueError, KeyError, IndexError, OSError, ET.ParseError, zipfile.BadZipFile) as exc:
        parser.error(str(exc))
