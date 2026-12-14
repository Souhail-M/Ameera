"""S1 drill (plan Q16): which OCR engine works on this box? Renders a French test image, OCRs it.

Run inside the worker container:  docker exec $(docker ps -q --filter label=ameera.service=worker) python drills/ocr_drill.py
Exit 0 + prints the engine to keep. PDF path is covered by the worker itself (pymupdf, then OCR in S2).
"""
import resource
import sys
import tempfile
import time

import pymupdf

TEXT = "Facture numéro 2026 : réseau électrique, coût élevé"

# Render the test image with pymupdf (already a dependency) -> no Pillow/font juggling.
doc = pymupdf.open()
page = doc.new_page(width=700, height=120)
page.insert_text((20, 70), TEXT, fontsize=24)
img = tempfile.NamedTemporaryFile(suffix=".png", delete=False).name
page.get_pixmap(dpi=150).save(img)

engine, got, t0 = None, "", time.time()
try:
    from paddleocr import PaddleOCR

    res = PaddleOCR(lang="fr").predict(img)
    got, engine = " ".join(t for r in res for t in r["rec_texts"]), "paddleocr PP-OCRv6"
except ImportError:
    from rapidocr import RapidOCR

    out = RapidOCR()(img)
    got, engine = " ".join(out.txts or []), "rapidocr"
secs = time.time() - t0

words = [w for w in ["Facture", "2026", "réseau", "électrique", "coût"] if w.lower() in got.lower()]
peak_mb = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024
print(f"engine={engine} temps={secs:.1f}s pic RSS={peak_mb:.0f} Mo mots trouvés={len(words)}/5")
print(f"texte lu: {got!r}")
sys.exit(0 if len(words) >= 4 else 1)
