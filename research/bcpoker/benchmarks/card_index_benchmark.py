"""Mide si las plantillas de una captura de BCPoker sirven para leer otra.

Uso: python card_index_benchmark.py [--cache DIR]
Descarga las imágenes a una caché temporal, comprueba su sha256 y escribe results.json.
"""
import argparse, hashlib, json, pathlib, tempfile, time, urllib.request
import cv2
import numpy as np

HERE = pathlib.Path(__file__).parent
GLYPH = (24, 32)
RANK_BOX = (0.0, 0.03, 0.46, 0.29)  # x0, y0, x1, y1 relativos a la carta
SUIT_BOX = (0.06, 0.29, 0.40, 0.49)


def load(entry, cache):
    path = cache / entry["id"]
    if not path.exists():
        req = urllib.request.Request(entry["image_url"], headers={"User-Agent": "Mozilla/5.0"})
        path.write_bytes(urllib.request.urlopen(req, timeout=30).read())
    raw = path.read_bytes()
    if hashlib.sha256(raw).hexdigest() != entry["sha256"]:
        raise SystemExit(f"{entry['id']}: la imagen publicada ha cambiado; revisar anotaciones")
    return cv2.imdecode(np.frombuffer(raw, np.uint8), cv2.IMREAD_COLOR)


def normalise(mask):
    """Recorta la tinta y la centra en una rejilla fija, media cero y norma uno."""
    ys, xs = np.nonzero(mask)
    if len(xs) < 8:
        return None
    crop = mask[ys.min():ys.max() + 1, xs.min():xs.max() + 1]
    ch, cw = crop.shape
    s = min(GLYPH[0] / cw, GLYPH[1] / ch)
    r = cv2.resize(crop, (max(1, round(cw * s)), max(1, round(ch * s))), interpolation=cv2.INTER_AREA)
    out = np.zeros((GLYPH[1], GLYPH[0]), np.float32)
    oy, ox = (GLYPH[1] - r.shape[0]) // 2, (GLYPH[0] - r.shape[1]) // 2
    out[oy:oy + r.shape[0], ox:ox + r.shape[1]] = r / 255
    out -= out.mean()
    return out / (np.linalg.norm(out) + 1e-6)


def binarise(roi):
    """El canal verde separa tanto el rojo como el negro del blanco."""
    roi = cv2.resize(roi, None, fx=4, fy=4, interpolation=cv2.INTER_CUBIC)
    return cv2.threshold(roi, 0, 255, cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU)[1]


def split_fixed(card):
    """Cajas fijas para rango y palo (alternativa de comparación)."""
    h, w = card.shape[:2]
    out = []
    for x0, y0, x1, y1 in (RANK_BOX, SUIT_BOX):
        out.append(normalise(binarise(card[int(y0 * h):int(y1 * h), int(x0 * w):int(x1 * w), 1])))
    return tuple(out)


def split_blobs(card):
    """El rango es la tinta superior del índice; el palo, la primera mancha por debajo."""
    h, w = card.shape[:2]
    ink = binarise(card[:int(0.60 * h), :int(0.50 * w), 1])
    n, lab, st, _ = cv2.connectedComponentsWithStats(ink)
    H, W = ink.shape
    blobs = []
    for i in range(1, n):
        x, y, bw, bh, a = st[i]
        corner = y == 0 and x == 0
        if a < 0.006 * H * W or corner or y == 0 and bh < 0.1 * H:
            continue
        if x + bw >= W and x > 0.35 * W:  # pinta grande o figura
            continue
        blobs.append((y, y + bh, i))
    blobs.sort()
    if not blobs:
        return None, None
    top = blobs[0]
    rank = [b for b in blobs if b[0] < (top[0] + top[1]) / 2]
    end = max(b[1] for b in rank)
    below = [b for b in blobs if b not in rank and b[0] >= end - 2]
    pick = lambda bs: normalise(np.isin(lab, [b[2] for b in bs]).astype(np.uint8) * 255)
    return pick(rank), pick(below[:1]) if below else None


def is_red(card):
    h, w = card.shape[:2]
    roi = card[int(.03 * h):int(.49 * h), :int(.42 * w)].reshape(-1, 3).astype(int)
    ink = roi[roi[:, 1] < 110]
    return bool(len(ink) > 0 and np.median(ink[:, 2] - ink[:, 1]) > 50)


def degrade(card, height, quality=60):
    s = height / card.shape[0]
    small = cv2.resize(card, (max(4, round(card.shape[1] * s)), height), interpolation=cv2.INTER_AREA)
    ok, buf = cv2.imencode(".jpg", small, [cv2.IMWRITE_JPEG_QUALITY, quality])
    return cv2.imdecode(buf, cv2.IMREAD_COLOR)


def features(cards, split=split_blobs):
    out = []
    for c in cards:
        rank, suit = split(c["px"])
        out.append(dict(c, rank=rank, suit=suit, red=is_red(c["px"])))
    return out


def best(g, templates):
    scored = sorted(((float((g * t).sum()), l) for l, t in templates), reverse=True)
    top = scored[0]
    rival = next((s for s, l in scored if l != top[1]), -1.0)
    return top[1], top[0], top[0] - rival


def evaluate(queries, bank, same_face):
    """Plantillas siempre de otra captura. Solo cuentan rangos presentes en el banco."""
    r = dict(rank_ok=0, rank_n=0, suit_ok=0, suit_n=0, color_ok=0, color_n=0, errors=[])
    for q in queries:
        pool = [t for t in bank if t["src"] != q["src"] and (t["face"] == q["face"]) == same_face]
        rank, suit = q["label"][:-1], q["label"][-1]
        r["color_n"] += 1
        r["color_ok"] += int(q["red"] == (suit in "dh"))
        if q["red"] != (suit in "dh"):
            r["errors"].append(f"{q['src']} {q['label']}: color")
        ranks = [(t["label"][:-1], t["rank"]) for t in pool if t["rank"] is not None]
        if rank in {l for l, _ in ranks}:
            got = best(q["rank"], ranks) if q["rank"] is not None else (None, 0, 0)
            r["rank_n"] += 1
            r["rank_ok"] += got[0] == rank
            if got[0] != rank:
                r["errors"].append(f"{q['src']} {q['label']}: rango {got[0]} (ncc {got[1]:.2f}, margen {got[2]:.2f})")
        suits = [(t["label"][-1], t["suit"]) for t in pool if t["suit"] is not None and (t["label"][-1] in "dh") == q["red"]]
        if suit in {l for l, _ in suits}:
            got = best(q["suit"], suits) if q["suit"] is not None else (None, 0, 0)
            r["suit_n"] += 1
            r["suit_ok"] += got[0] == suit
            if got[0] != suit:
                r["errors"].append(f"{q['src']} {q['label']}: palo {got[0]} (ncc {got[1]:.2f}, margen {got[2]:.2f})")
    return r


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--cache", type=pathlib.Path)
    cache = ap.parse_args().cache or pathlib.Path(tempfile.mkdtemp())
    cache.mkdir(parents=True, exist_ok=True)
    data = json.loads((HERE.parent / "evidence/card_annotations.json").read_text())
    cards = []
    for e in data["images"]:
        im = load(e, cache)
        for c in e["cards"]:
            x, y, w, h = c["rect"]
            cards.append(dict(src=e["id"], face=e["typeface"], label=c["label"], px=im[y:y + h, x:x + w]))
    bank = features(cards)
    out = {"cards": len(cards), "images": len(data["images"]),
           "missing_glyphs": [f"{c['src']} {c['label']}" for c in bank if c["rank"] is None or c["suit"] is None],
           "native": {
               name: {"same_typeface": evaluate(b, b, True), "other_typeface": evaluate(b, b, False)}
               for name, b in (("blobs", bank), ("fixed_boxes", features(cards, split_fixed)))},
           "degraded_same_card": {}}
    # Cota superior: la plantilla procede de la misma carta, solo cambia la resolución.
    for px in (48, 40, 32, 24, 20, 16):
        qs = features([dict(c, px=degrade(c["px"], px)) for c in cards if c["px"].shape[0] >= px])
        ok = sum(q["rank"] is not None and best(q["rank"], [(t["label"][:-1], t["rank"]) for t in bank if t["face"] == q["face"] and t["rank"] is not None])[0] == q["label"][:-1] for q in qs)
        so = sum(q["suit"] is not None and best(q["suit"], [(t["label"][-1], t["suit"]) for t in bank if t["face"] == q["face"] and t["suit"] is not None and (t["label"][-1] in "dh") == q["red"]] or [("", q["suit"])])[0] == q["label"][-1] for q in qs)
        out["degraded_same_card"][f"{px}px"] = {"n": len(qs), "rank_ok": ok, "suit_ok": so}
    t = time.perf_counter()
    for _ in range(50):
        features(cards[:7])
    out["python_ms_per_7_cards_this_machine"] = round((time.perf_counter() - t) * 20, 2)
    (HERE / "results.json").write_text(json.dumps(out, ensure_ascii=False, indent=1) + "\n")
    print(json.dumps(out, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
