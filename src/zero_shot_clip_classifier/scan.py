import argparse
from pathlib import Path

IMAGE_EXTENSIONS = {".jpg", ".jpeg", ".png", ".webp", ".bmp"}

parser = argparse.ArgumentParser(description="Find images in a folder and all its subfolders.")
parser.add_argument("folder", type=Path)
args = parser.parse_args()

if not args.folder.is_dir():
    raise SystemExit(f"Not a folder: {args.folder}")

images = sorted(
    p for p in args.folder.rglob("*")
    if p.is_file() and p.suffix.lower() in IMAGE_EXTENSIONS
)

for p in images[:20]:
    print(p)
print(f"\nFound {len(images)} images.")