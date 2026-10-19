import io
import subprocess
import threading
import time
from pathlib import Path

from flask import Flask, jsonify, render_template, request, send_file
from PIL import Image
from send2trash import send2trash

from zero_shot_clip_classifier.clip_filter import JUNK_LABELS, KEEP_LABELS, scan_folder

app = Flask(__name__)

# Only one scan at a time, its state lives here
job = {"status": "idle"}


def new_job(folder):
    return {
        "status": "starting",
        "folder": folder,
        "stop": False,
        "total": 0,
        "done": 0,
        "results": [],
        "load_time": 0.0,
        "clip_time": 0.0,
        "model_load_time": 0,
        "device": "",
        "model": "",
        "current": "",
        "scan_start": None,
        "scan_end": None,
        "error": "",
    }


def run_scan(folder, junk_labels, keep_labels):
    try:
        scan_folder(folder, job, junk_labels, keep_labels)
    except Exception as e:
        job["status"] = "error"
        job["error"] = str(e)
        print("Scan failed:", e)


@app.route("/")
def home():
    return render_template("index.html")


@app.route("/api/scan", methods=["POST"])
def start_scan():
    global job
    folder = request.json["folder"].strip().strip('"')
    junk_labels = request.json.get("find") or JUNK_LABELS
    keep_labels = request.json.get("keep") or KEEP_LABELS

    if not Path(folder).is_dir():
        return jsonify({"error": f"Folder not found: {folder}"}), 400
    if job["status"] in ("starting", "loading model", "finding images", "scanning"):
        return jsonify({"error": "A scan is already running"}), 400

    job = new_job(folder)
    threading.Thread(target=run_scan, args=(folder, junk_labels, keep_labels), daemon=True).start()
    return jsonify({"ok": True})


@app.route("/api/labels")
def labels():
    # Default labels, the page uses these the first time
    return jsonify({"find": JUNK_LABELS, "keep": KEEP_LABELS})


@app.route("/api/progress")
def progress():
    # The page tells us how many results it already has, we only send the new ones
    since = int(request.args.get("since", 0))
    if job["status"] == "idle":
        return jsonify({"status": "idle"})

    if job["scan_start"]:
        end = job["scan_end"] or time.time()
        elapsed = end - job["scan_start"]
    else:
        elapsed = 0

    speed = job["done"] / elapsed if elapsed > 0 else 0
    left = (job["total"] - job["done"]) / speed if speed > 0 else 0

    return jsonify({
        "status": job["status"],
        "error": job["error"],
        "folder": job["folder"],
        "device": job["device"],
        "model": job["model"],
        "model_load_time": job["model_load_time"],
        "total": job["total"],
        "done": job["done"],
        "current": job["current"],
        "elapsed": round(elapsed, 1),
        "speed": round(speed, 1),
        "eta": round(left),
        "load_time": round(job["load_time"], 1),
        "clip_time": round(job["clip_time"], 1),
        "results": job["results"][since:],
    })


@app.route("/api/stop", methods=["POST"])
def stop():
    job["stop"] = True
    return jsonify({"ok": True})


@app.route("/thumb")
def thumb():
    img = Image.open(request.args["path"])
    img.draft("RGB", (400, 400))
    img = img.convert("RGB")
    img.thumbnail((400, 400))
    buf = io.BytesIO()
    img.save(buf, "JPEG", quality=80)
    buf.seek(0)
    return send_file(buf, mimetype="image/jpeg", max_age=3600)


@app.route("/image")
def image():
    return send_file(request.args["path"])


@app.route("/api/reveal", methods=["POST"])
def reveal():
    # Open Windows Explorer with the file selected
    path = str(Path(request.json["path"]))
    subprocess.Popen(["explorer", "/select,", path])
    return jsonify({"ok": True})


@app.route("/api/delete", methods=["POST"])
def delete():
    deleted = []
    freed = 0
    for p in request.json["files"]:
        try:
            size = Path(p).stat().st_size
            send2trash(str(Path(p)))  # goes to Recycle Bin, so you can undo
            deleted.append(p)
            freed += size
        except Exception as e:
            print("Could not delete", p, e)
    return jsonify({"deleted": deleted, "freed": freed})


def run():
    print("Open http://127.0.0.1:5000 in your browser")
    app.run(debug=False, port=5000, threaded=True)


if __name__ == "__main__":
    run()
