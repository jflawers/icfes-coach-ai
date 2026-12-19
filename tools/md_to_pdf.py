from pathlib import Path
import re

root = Path(__file__).resolve().parents[1]
src = root / "MANUAL_INSTALACION_v3.md"
out = root / "MANUAL_INSTALACION_v3.pdf"

def clean(line):
    line = re.sub(r"^#{1,6}\s*", "", line)
    line = line.replace("**", "").replace("`", "")
    line = line.encode("cp1252", "ignore").decode("cp1252")
    return line.rstrip()

def wrap(line, width=96):
    if len(line) <= width:
        return [line] if line else [""]
    words, rows, row = line.split(), [], ""
    for word in words:
        if len(row) + len(word) + 1 > width and row:
            rows.append(row)
            row = word
        else:
            row = f"{row} {word}".strip()
    if row:
        rows.append(row)
    return rows

raw = []
for line in src.read_text(encoding="utf-8").splitlines():
    raw.extend(wrap(clean(line)))

pages, page = [], []
for line in raw:
    if len(page) >= 58:
        pages.append(page)
        page = []
    page.append(line)
if page:
    pages.append(page)

def esc(text):
    return text.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")

objects = []
def add(obj):
    objects.append(obj)
    return len(objects)

catalog_id = add(None)
pages_id = add(None)
font_id = add(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>")
page_ids = []
content_ids = []
for lines in pages:
    stream = ["BT", "/F1 10 Tf", "12 TL", "50 800 Td"]
    for line in lines:
        stream.append(f"({esc(line)}) Tj")
        stream.append("T*")
    stream.append("ET")
    data = "\n".join(stream).encode("cp1252", "ignore")
    content_ids.append(add(b"<< /Length " + str(len(data)).encode() + b" >>\nstream\n" + data + b"\nendstream"))
    page_ids.append(add(None))

for pid, cid in zip(page_ids, content_ids):
    objects[pid - 1] = (
        f"<< /Type /Page /Parent {pages_id} 0 R /MediaBox [0 0 612 842] "
        f"/Resources << /Font << /F1 {font_id} 0 R >> >> /Contents {cid} 0 R >>"
    ).encode()

objects[pages_id - 1] = (
    "<< /Type /Pages /Kids [" + " ".join(f"{pid} 0 R" for pid in page_ids) + f"] /Count {len(page_ids)} >>"
).encode()
objects[catalog_id - 1] = f"<< /Type /Catalog /Pages {pages_id} 0 R >>".encode()

pdf = bytearray(b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")
offsets = [0]
for i, obj in enumerate(objects, 1):
    offsets.append(len(pdf))
    pdf.extend(f"{i} 0 obj\n".encode())
    pdf.extend(obj if isinstance(obj, bytes) else obj.encode("cp1252", "ignore"))
    pdf.extend(b"\nendobj\n")

xref = len(pdf)
pdf.extend(f"xref\n0 {len(objects) + 1}\n".encode())
pdf.extend(b"0000000000 65535 f \n")
for offset in offsets[1:]:
    pdf.extend(f"{offset:010d} 00000 n \n".encode())
pdf.extend(
    f"trailer\n<< /Size {len(objects) + 1} /Root {catalog_id} 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode()
)
out.write_bytes(pdf)
print(f"{out.name}: {len(pages)} páginas, {len(pdf)} bytes")
