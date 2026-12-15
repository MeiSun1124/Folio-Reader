"""Generate the repository's original book glyph (.icns), using Pillow."""
from pathlib import Path
from PIL import Image, ImageDraw
import subprocess
root = Path(__file__).resolve().parents[1]
folder = root / ".work/Folio.iconset"
folder.mkdir(parents=True, exist_ok=True)
im = Image.new("RGBA", (1024, 1024))
draw = ImageDraw.Draw(im)
draw.rounded_rectangle((65, 65, 959, 959), radius=195, fill="#305849")
draw.polygon([(238,290),(336,280),(440,300),(501,340),(501,724),(437,696),(337,680),(238,689)], fill="#eee6ce")
draw.polygon([(529,340),(614,295),(697,280),(787,288),(787,685),(687,679),(598,695),(529,724)],fill="#f8f1df")
draw.line([(661,295),(661,450),(689,425),(717,439),(717,284)],fill="#ba9a64",width=13,joint="curve")
im.save(root / "resources/Folio.icns", format="ICNS")
