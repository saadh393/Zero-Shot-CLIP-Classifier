import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import torch
from PIL import Image
from transformers import CLIPModel, CLIPProcessor

IMAGE_EXTENSIONS = {".jpg", ".jpeg", ".png", ".webp", ".bmp"}

MODEL_NAME = "openai/clip-vit-base-patch32"

# Default things we want to find (and maybe delete). The user can change these in the web page.
JUNK_LABELS = [
    "a screenshot of a phone screen",
    "a screenshot of a computer screen",
    "a scanned document",
    "a photo of a paper document",
    "a receipt",
    "a presentation slide",
    "a page of text",
    "a meme with text",
    "a chart or a graph",
    "a whatsapp chat screenshot",
]

# Default things we always want to keep (negative keywords)
KEEP_LABELS = [
    "a photo of people",
    "a photo of a person",
    "a selfie",
    "a group photo of friends",
    "a family photo",
    "a photo of a child",
    "people at a party or wedding",
    "a photo of nature",
    "a photo of a city",
    "a photo of food",
    "a photo of an animal",
    "a photo of a room",
    "a photo of an object",
    "a landscape photo",
    "a sunset",
    "abstract art",
    "a colorful wallpaper",
]

device = "cuda" if torch.cuda.is_available() else "cpu"
model = None
processor = None


def device_name():
    if device == "cuda":
        return torch.cuda.get_device_name(0)
    return "CPU"


def load_model():
    global model, processor
    if model is not None:
        return 0

    start = time.time()
    model = CLIPModel.from_pretrained(MODEL_NAME).to(device)
    model.eval()
    processor = CLIPProcessor.from_pretrained(MODEL_NAME)
    return time.time() - start


def make_prompt(text):
    # CLIP was trained on captions, so "a photo of people" works better than just "people"
    text = text.strip().lower()
    if text.startswith(("a ", "an ", "the ")):
        return text
    return "a photo of " + text


def encode_labels(labels):
    # Turn every label into a CLIP vector (an "embedding") once per scan
    text_inputs = processor(text=labels, return_tensors="pt", padding=True).to(device)
    with torch.no_grad():
        features = model.get_text_features(**text_inputs).pooler_output
    return features / features.norm(dim=-1, keepdim=True)


def find_images(folder):
    images = []
    for p in Path(folder).rglob("*"):
        if p.is_file() and p.suffix.lower() in IMAGE_EXTENSIONS:
            images.append(p)
    return sorted(images)


def open_image(path):
    try:
        img = Image.open(path)
        img.draft("RGB", (448, 448))  # JPEG trick: decode a smaller version, much faster
        return img.convert("RGB")
    except Exception:
        print("Could not open", path)
        return None


def check_batch(paths, pool, text_features, labels, junk_count):
    """Returns (results, seconds spent loading images, seconds spent in CLIP)"""
    t0 = time.time()
    pics = list(pool.map(open_image, paths))  # open images using several threads
    good = [(p, img) for p, img in zip(paths, pics) if img is not None]
    if not good:
        return [], time.time() - t0, 0
    t1 = time.time()

    inputs = processor(images=[img for _, img in good], return_tensors="pt").to(device)
    with torch.no_grad():
        image_features = model.get_image_features(**inputs).pooler_output
    image_features = image_features / image_features.norm(dim=-1, keepdim=True)

    # Cosine similarity between every image and every label, then softmax -> probabilities
    similarity = model.logit_scale.exp() * image_features @ text_features.T
    probs = similarity.softmax(dim=1).cpu()
    t2 = time.time()

    results = []
    for i, (p, _) in enumerate(good):
        junk_score = probs[i][:junk_count].sum().item()
        best = probs[i].argmax().item()
        results.append({
            "path": str(p),
            "name": p.name,
            "score": round(junk_score, 3),
            "label": labels[best],
            "is_junk_label": best < junk_count,  # False = the best match was a "keep" label
            "size": p.stat().st_size,
        })
    return results, t1 - t0, t2 - t1


def scan_folder(folder, job, junk_labels, keep_labels, batch_size=32):
    """Scans the folder and writes progress into the `job` dict so the web page can show it"""
    job["status"] = "loading model"
    job["device"] = device_name()
    job["model"] = MODEL_NAME
    job["model_load_time"] = round(load_model(), 2)

    # Junk labels first, then keep labels. We remember the original words to show in the UI.
    labels = junk_labels + keep_labels
    text_features = encode_labels([make_prompt(l) for l in labels])

    job["status"] = "finding images"
    images = find_images(folder)
    job["total"] = len(images)

    job["status"] = "scanning"
    job["scan_start"] = time.time()
    pool = ThreadPoolExecutor(max_workers=8)

    for start in range(0, len(images), batch_size):
        if job["stop"]:
            job["status"] = "stopped"
            break

        batch = images[start : start + batch_size]
        job["current"] = str(batch[0].parent)

        results, load_time, clip_time = check_batch(batch, pool, text_features, labels, len(junk_labels))
        job["results"].extend(results)
        job["load_time"] += load_time
        job["clip_time"] += clip_time
        job["done"] += len(batch)

    pool.shutdown()
    job["scan_end"] = time.time()
    if job["status"] != "stopped":
        job["status"] = "finished"
