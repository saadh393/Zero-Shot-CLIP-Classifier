# Zero-Shot CLIP Classifier

![Python](https://img.shields.io/badge/python-3.13-3776AB?logo=python&logoColor=white)
![PyTorch](https://img.shields.io/badge/PyTorch-2.x-EE4C2C?logo=pytorch&logoColor=white)
![Hugging Face](https://img.shields.io/badge/%F0%9F%A4%97%20Transformers-CLIP%20ViT--B%2F32-FFD21E)
![Flask](https://img.shields.io/badge/Flask-3-000000?logo=flask&logoColor=white)
![Runs locally](https://img.shields.io/badge/runs-offline-22c55e)

A local web app that uses OpenAI's CLIP model to find screenshots, scanned documents, receipts and slides hiding in a photo collection, so you can review them and clear them out.

I built it to learn how CLIP works and to clean up my own drives. It doesn't use a trained classifier or a labelled dataset. The categories are plain English sentences, and you can change them from the page.

![Scan settings and live progress](docs/images/scan-progress.png)

## The problem

My phone backups and old folders had thousands of images, and a good share of them weren't photos: chat screenshots, pictures of whiteboards and handwritten notes, lecture slides, receipts. Going through them by hand would take days.

The usual way to automate this is to train an image classifier. That means collecting and labelling thousands of examples for every category, training a model, and doing it all again when you want a new category like "bank statement". That's a lot of work for a one-off cleanup, and the categories are personal anyway: what counts as junk in my folders might not be junk in yours.

CLIP removes the training step.

## What CLIP is

CLIP (Contrastive Language-Image Pre-training) was released by OpenAI in 2021 ([paper](https://arxiv.org/abs/2103.00020)). It has two parts:

- an image encoder (a Vision Transformer in the model used here) that turns an image into a vector of 512 numbers
- a text encoder that turns a sentence into a vector of the same size

The two were trained together on 400 million image and caption pairs from the internet. In each training batch, CLIP sees N images and their N captions and learns to make the matching pairs similar and all the other combinations dissimilar. After enough of that, an image and a sentence that describes it end up pointing in roughly the same direction.

```mermaid
flowchart LR
    I[Image] --> IE[Image encoder<br/>ViT-B/32]
    T1["'a receipt'"] --> TE[Text encoder]
    T2["'a selfie'"] --> TE
    T3["'a presentation slide'"] --> TE
    IE --> S((Shared<br/>512-d space))
    TE --> S
    S --> R[Closest sentence<br/>= best description]
```

So you can describe the categories you care about in words and ask CLIP which description fits each image best. Nobody trained it on "whatsapp chat screenshot" as a class, but it has seen enough screenshots and captions to know what one looks like. This is called zero-shot classification.

## How this project uses it

There are two lists of labels, both editable in the UI:

- **Find these**: "a screenshot of a phone screen", "a receipt", "a presentation slide", "a page of text", and so on
- **Never touch**: "a photo of people", "a selfie", "a family photo", "a photo of nature", and so on

For every image:

1. The image encoder turns it into a vector. The label vectors are computed once at the start of the scan.
2. Cosine similarity between the image and every label is scaled by CLIP's learned temperature (about 100) and passed through softmax, which gives one probability per label.
3. The probabilities of all the "find" labels are added up. That's the junk score shown on each card.
4. The image is shown for review only if the junk score is above the strictness slider and the single best match is a "find" label.

```mermaid
flowchart LR
    A[Folder] --> B[Read images<br/>8 threads]
    B --> C[CLIP image encoder<br/>batches of 32]
    L[Labels] --> D[CLIP text encoder<br/>once per scan]
    C --> E[Similarity + softmax]
    D --> E
    E --> F{Top match is a 'find' label<br/>and score >= strictness?}
    F -- yes --> G[Review grid]
    F -- no --> H[Left alone]
```

Rule 4 came from a real mistake. In the first version some photos of my friends and family were flagged, because the score only looked at how much an image resembled the junk labels. Once the "never touch" labels gave CLIP a better answer to pick, and the top match had to be a "find" label, those photos stopped showing up.

Some scores from testing:

| Image | Best match | Junk score |
|---|---|---|
| WhatsApp chat screenshot | a whatsapp chat screenshot | 0.99 |
| Page of printed text | a page of text | 0.98 |
| Abstract blue wallpaper, before adding keep labels | a screenshot of a phone screen | 0.87 |
| Same wallpaper, after adding "abstract art" and "a colorful wallpaper" | a colorful wallpaper | 0.29 |
| Lake at sunset | a sunset | 0.05 |

The wallpaper row is the most useful lesson here. With zero-shot classification, the label list effectively is the model. If none of the labels describes an image well, CLIP still has to pick one, and it picks the nearest wrong one.

## Performance on my machine

Everything runs on the CPU. My laptop has a GTX 1050 Ti, but its driver is too old for the CUDA 12.6 build of PyTorch, so it isn't used yet.

- CPU: Intel Core i7-8750H (6 cores, 12 threads)
- RAM: 24 GB
- Storage: both folders sit on a 1 TB laptop hard drive (not an SSD)
- Model: `openai/clip-vit-base-patch32`

| | Phone backup | Mixed "Others" folder |
|---|---|---|
| Images scanned | 2,329 | 2,846 |
| Total time | 5m 28s | 4m 28s |
| Speed | 7.1 images/s | 10.6 images/s |
| Time per image | 141 ms | 94 ms |
| Reading images / CLIP | 60% / 40% | 37% / 63% |
| Flagged | 55 (202 MB) | 580 (1.40 GB) |
| Average file | 3.8 MB, 8.8 MP | 2.5 MB, 7.5 MP |

![Phone backup run](docs/images/phone-backup-run.png)

The two runs look quite different, but CLIP itself costs about the same in both: 40% of 141 ms and 63% of 94 ms are both close to 57 ms per image. The difference is in reading the files. Phone photos are larger, and pulling 3.8 MB per image off a spinning laptop drive took about 85 ms, against about 35 ms for the smaller files in the other folder. On the phone backup, the hard drive was the bottleneck, not the model.

The flagged counts make sense too. A phone camera folder is mostly real photos (2% flagged), while the "Others" folder was where years of notes and slides had piled up (20% flagged).

What keeps it reasonably fast on a CPU:

- Label text is encoded once per scan, so each batch only runs the image encoder.
- Images go through the model in batches of 32 under `torch.no_grad()`.
- Files are opened with 8 threads, so disk reads overlap.
- Pillow's JPEG `draft()` mode decodes a reduced-size image directly. CLIP only needs 224x224, so decoding a full 12 MP photo would be wasted work.
- The model stays in memory between scans. Loading it took 2 to 5 seconds on my runs, and later scans skip that step.

The next easy wins would be running on the GPU (after a driver update) and keeping photos on the SSD.

## Features

- Scans a folder and every subfolder for `.jpg`, `.png`, `.webp` and `.bmp` files
- Live progress bar, images per second, time left, a speed chart and the reading vs CLIP time split
- Editable "find" and "never touch" label lists, saved in the browser
- Strictness slider and category filters that update the grid instantly, without rescanning
- Full-size image viewer with arrow keys to move and Space to keep or delete
- "Show in Explorer" for any image
- Deletes go to the Recycle Bin, so mistakes can be undone

![Results grid](docs/images/results.png)

## Getting started

You need [uv](https://docs.astral.sh/uv/). It installs Python 3.13 for you if you don't have it.

```bash
git clone <this repo>
cd zero-shot-clip-classifier
uv sync
uv run zero-shot-clip-classifier
```

Open http://127.0.0.1:5000, paste a folder path and press Scan.

The first run downloads the CLIP model from Hugging Face (about 600 MB). After that it works offline. On Windows and Linux, uv installs the CUDA 12.6 build of PyTorch. With an NVIDIA GPU and a recent driver, the badge in the top right shows which GPU is in use. To check:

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
├── scan.py             # my first script: just lists the images in a folder
└── check_gpu.py        # checks whether PyTorch can see the GPU
```

The scan runs in a background thread. The page asks for progress every 0.7 seconds and only receives results it hasn't seen yet, so the grid fills in while the scan is still running.

## Limitations

- CLIP judges the whole image. A screenshot that contains a small face, like a profile picture in a chat, can still be flagged.
- CLIP can tell that a person is in a photo, not who it is. That would need a face recognition model.
- One scan at a time, and results live in memory, so restarting the server clears them.
- ViT-B/32 is the smallest CLIP model. Larger ones such as `openai/clip-vit-large-patch14` are more accurate and a lot slower. You can change `MODEL_NAME` in `clip_filter.py`.

## Built with

- [CLIP](https://github.com/openai/CLIP) by OpenAI, loaded through [Hugging Face Transformers](https://huggingface.co/openai/clip-vit-base-patch32)
- [PyTorch](https://pytorch.org/)
- [Flask](https://flask.palletsprojects.com/)
- [Pillow](https://python-pillow.org/)
- [Send2Trash](https://github.com/arsenetar/send2trash)

Radford et al., [Learning Transferable Visual Models From Natural Language Supervision](https://arxiv.org/abs/2103.00020), 2021.
