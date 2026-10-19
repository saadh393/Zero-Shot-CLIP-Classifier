# Zero-Shot CLIP Classifier

![Python](https://img.shields.io/badge/python-3.13-3776AB?logo=python&logoColor=white)
![PyTorch](https://img.shields.io/badge/PyTorch-2.x-EE4C2C?logo=pytorch&logoColor=white)
![Hugging Face](https://img.shields.io/badge/%F0%9F%A4%97%20Transformers-CLIP-FFD21E)
![Flask](https://img.shields.io/badge/Flask-3-000000?logo=flask&logoColor=white)
![Runs locally](https://img.shields.io/badge/runs-offline-22c55e)

My photo folders had years of screenshots, photographed notes, lecture slides and receipts mixed in with real photos. I wanted to clear them out without going through thousands of files by hand, and I also wanted an excuse to learn how OpenAI's CLIP model works.

This is the result: a small local web app. You point it at a folder, and it uses CLIP to sort every image into "a real photo" or "probably a screenshot / document / slide". Then it shows you the second group so you can check them and send the ones you don't want to the Recycle Bin.

No training, no labelled dataset, nothing uploaded anywhere. The categories are plain English sentences you can edit in the UI.

![Scan settings and live progress](docs/images/scan-progress.png)

## What it does

- Scans a folder and all its subfolders for `.jpg`, `.png`, `.webp` and `.bmp` files
- Scores each image against a list of things to find ("a receipt", "a presentation slide", "a whatsapp chat screenshot", ...)
- Lets you add your own categories, or turn the default ones off, from the page
- Has a "never touch" list (people, selfies, family photos, nature...) that always wins: if an image looks most like one of those, it is never flagged
- Shows live progress, speed in images per second, time left, and how much disk space you could free
- Splits the time into "reading images from disk" and "running CLIP", so you can see where the bottleneck is
- Lets you review results in a grid with a strictness slider, filter by category, open any image full size and step through with the arrow keys
- Deletes by moving files to the Recycle Bin, so mistakes can be undone

![Results grid](docs/images/results.png)

On my laptop (CPU only, no GPU) it went through 2,846 images in about 4.5 minutes, around 10 images per second, and flagged 580 of them, about 1.4 GB in total. Most of them were photos of slides and handwritten notes.

## How it works

CLIP was trained by OpenAI on 400 million image and caption pairs from the internet. It learned to map an image and a sentence into the same 512-number vector space, where an image and a caption that describes it end up close together.

That means you can classify images without training a model for your categories. You write the categories as sentences, and for each image you ask CLIP which sentence fits best. This is called zero-shot classification.

```mermaid
flowchart LR
    A[Labels you choose<br/>'a receipt', 'a selfie', ...] --> B[CLIP text encoder]
    B --> C[(Label vectors<br/>computed once per scan)]

    D[Image files<br/>read with 8 threads] --> E[CLIP image encoder<br/>batches of 32]
    E --> F[Image vectors]

    C --> G[Cosine similarity<br/>+ softmax]
    F --> G
    G --> H{Best match is a<br/>'find' label and<br/>junk score >= strictness?}
    H -- yes --> I[Shown for review]
    H -- no --> J[Left alone]
```

For each image:

1. CLIP turns the image into a vector.
2. It's compared with the vector of every label using cosine similarity.
3. Softmax turns those similarities into probabilities that add up to 1.
4. The probabilities of all the "find" labels are added up. That sum is the junk score you see on each card.
5. The image is shown only if the junk score is above the strictness slider and its single best match is a "find" label.

The last rule came from a real problem. In the first version, some photos of my friends and family were flagged, because the junk score only looked at how much an image resembled the junk labels. Adding "keep" labels like "a group photo of friends" gave CLIP a better answer to pick, and requiring the top match to be a "find" label stopped those photos from showing up.

### Things I learned along the way

- The label list matters as much as the model. Abstract Windows wallpapers scored 0.87 as "a screenshot of a phone screen" until I added "abstract art" and "a colorful wallpaper" as keep labels. After that they scored below 0.3, and real screenshots stayed above 0.97.
- CLIP works better with captions than with single words, because it was trained on captions. Typing `people` becomes `a photo of people` behind the scenes.
- Text vectors only need to be computed once per scan. Only the images go through the model for each batch.
- On CPU, about two thirds of the time is the model and one third is decoding JPEGs. Pillow's `draft()` mode lets the JPEG decoder skip straight to a smaller size, since CLIP only needs 224x224 anyway.
- CLIP can tell whether a person is in a photo, but it can't tell who that person is. That would need a face recognition model.

## Getting started

You need [uv](https://docs.astral.sh/uv/) and Python 3.13 (uv can install Python for you).

```bash
git clone <this repo>
cd zero-shot-clip-classifier
uv sync
uv run zero-shot-clip-classifier
```

Then open http://127.0.0.1:5000, paste a folder path and press Scan.

The first run downloads the CLIP model from Hugging Face (about 600 MB). After that everything runs offline.

On Windows and Linux, uv installs the CUDA 12.6 build of PyTorch. If you have an NVIDIA GPU with a recent driver, the badge in the top right says which GPU is in use; otherwise it falls back to the CPU. You can check with:

```bash
uv run python src/zero_shot_clip_classifier/check_gpu.py
```

## Project layout

```
src/zero_shot_clip_classifier/
├── clip_filter.py      # loads CLIP, encodes labels, scores images in batches
├── app.py              # Flask routes: start/stop scan, progress, thumbnails, delete
├── templates/
│   └── index.html
├── static/
│   ├── app.js          # polling, live stats, grid, filters, image viewer
│   └── style.css
├── scan.py             # my first script: just lists images in a folder
└── check_gpu.py        # checks whether PyTorch can see the GPU
```

The scan runs in a background thread. The page asks the server for progress every 0.7 seconds and only receives results it hasn't seen yet, so the grid fills in while the scan is still running.

## Limitations

- Only one scan can run at a time.
- Results are kept in memory, so restarting the server clears them.
- Very small faces in a screenshot (a profile picture in a chat, for example) won't protect that screenshot. CLIP looks at the whole image.
- The default model is `openai/clip-vit-base-patch32`, the smallest one. Larger CLIP models are more accurate but slower. You can change `MODEL_NAME` in `clip_filter.py`.

## Built with

- [CLIP](https://github.com/openai/CLIP) by OpenAI, through [Hugging Face Transformers](https://huggingface.co/openai/clip-vit-base-patch32)
- [PyTorch](https://pytorch.org/)
- [Flask](https://flask.palletsprojects.com/)
- [Pillow](https://python-pillow.org/)
- [Send2Trash](https://github.com/arsenetar/send2trash) for moving files to the Recycle Bin
