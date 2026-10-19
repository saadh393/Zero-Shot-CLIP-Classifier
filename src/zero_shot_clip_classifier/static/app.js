// All results we got from the server so far
let results = [];
let cards = {};          // path -> card element, so we don't rebuild images every time
let activeLabel = null;  // category chip filter
let speedHistory = [];
let polling = null;
let lastStatus = "";

// Big image viewer
let viewerList = [];
let viewerIndex = 0;

const $ = (id) => document.getElementById(id);

function formatSize(bytes) {
    if (bytes > 1e9) return (bytes / 1e9).toFixed(2) + " GB";
    if (bytes > 1e6) return (bytes / 1e6).toFixed(1) + " MB";
    return Math.round(bytes / 1e3) + " KB";
}

function formatTime(sec) {
    if (sec < 60) return Math.round(sec) + "s";
    return Math.floor(sec / 60) + "m " + Math.round(sec % 60) + "s";
}

function scoreColor(score) {
    if (score >= 0.85) return "#ef4444";
    if (score >= 0.7) return "#f97316";
    return "#eab308";
}

function showToast(text) {
    $("toast").textContent = text;
    $("toast").classList.add("show");
    setTimeout(() => $("toast").classList.remove("show"), 3000);
}

// ---------- Recent folders (saved in the browser) ----------

function loadRecent() {
    const recent = JSON.parse(localStorage.getItem("recentFolders") || "[]");
    $("recentFolders").innerHTML = recent.map(f => `<option value="${f}">`).join("");
    if (recent.length && !$("folder").value) $("folder").value = recent[0];
}

function saveRecent(folder) {
    let recent = JSON.parse(localStorage.getItem("recentFolders") || "[]");
    recent = [folder, ...recent.filter(f => f !== folder)].slice(0, 8);
    localStorage.setItem("recentFolders", JSON.stringify(recent));
    loadRecent();
}

// ---------- Find / keep badges (saved in the browser) ----------

// findLabels: [{ text: "a receipt", on: true }, ...]   keepLabels: ["a selfie", ...]
let findLabels = [];
let keepLabels = [];

async function loadLabels() {
    const saved = JSON.parse(localStorage.getItem("labels") || "null");
    if (saved) {
        findLabels = saved.find;
        keepLabels = saved.keep;
    } else {
        await resetLabels();
    }
    renderBadges();
}

async function resetLabels() {
    const res = await fetch("/api/labels");
    const defaults = await res.json();
    findLabels = defaults.find.map(text => ({ text, on: true }));
    keepLabels = defaults.keep;
    saveLabels();
}

function saveLabels() {
    localStorage.setItem("labels", JSON.stringify({ find: findLabels, keep: keepLabels }));
    renderBadges();
}

function makeBadge(text, className, onClick, onRemove) {
    const tag = document.createElement("span");
    tag.className = "tag " + className;
    tag.textContent = text;
    if (onClick) tag.onclick = onClick;

    const x = document.createElement("span");
    x.className = "x";
    x.textContent = "×";
    x.title = "Remove";
    x.onclick = (e) => {
        e.stopPropagation();
        onRemove();
    };
    tag.appendChild(x);
    return tag;
}

function renderBadges() {
    $("findBadges").innerHTML = "";
    findLabels.forEach((label, i) => {
        $("findBadges").appendChild(makeBadge(
            label.text,
            "find" + (label.on ? " on" : ""),
            () => { label.on = !label.on; saveLabels(); },
            () => { findLabels.splice(i, 1); saveLabels(); },
        ));
    });

    $("keepBadges").innerHTML = "";
    keepLabels.forEach((text, i) => {
        $("keepBadges").appendChild(makeBadge(
            text, "keep", null,
            () => { keepLabels.splice(i, 1); saveLabels(); },
        ));
    });
}

function addLabel(inputId) {
    const text = $(inputId).value.trim();
    if (!text) return;
    if (inputId === "findInput") findLabels.push({ text, on: true });
    else keepLabels.push(text);
    $(inputId).value = "";
    saveLabels();
}

// ---------- Scanning ----------

async function startScan() {
    const folder = $("folder").value.trim();
    $("error").textContent = "";
    if (!folder) {
        $("error").textContent = "Please enter a folder path";
        return;
    }

    const find = findLabels.filter(l => l.on).map(l => l.text);
    if (find.length === 0) {
        $("error").textContent = "Turn on at least one thing to find";
        return;
    }

    const res = await fetch("/api/scan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ folder, find, keep: keepLabels }),
    });
    const data = await res.json();
    if (data.error) {
        $("error").textContent = data.error;
        return;
    }

    saveRecent(folder);
    results = [];
    cards = {};
    activeLabel = null;
    speedHistory = [];
    $("grid").innerHTML = "";
    $("progressPanel").style.display = "block";
    $("resultsArea").style.display = "block";
    $("scanBtn").disabled = true;
    $("stopBtn").style.display = "inline-block";

    clearInterval(polling);
    polling = setInterval(poll, 700);
}

async function stopScan() {
    await fetch("/api/stop", { method: "POST" });
}

async function poll() {
    const res = await fetch("/api/progress?since=" + results.length);
    const p = await res.json();
    if (p.status === "idle") return;

    const newOnes = p.results;
    results.push(...newOnes);
    updateProgress(p);

    const finished = ["finished", "stopped", "error"].includes(p.status);
    if (finished) {
        clearInterval(polling);
        $("scanBtn").disabled = false;
        $("stopBtn").style.display = "none";
        renderAll();  // final render, sorted
        if (p.status === "finished") showToast(`Done! Scanned ${p.total} images in ${formatTime(p.elapsed)}`);
        if (p.status === "error") $("error").textContent = "Scan failed: " + p.error;
    } else if (newOnes.length) {
        addNewCards(newOnes);  // while scanning just add to the end, it's faster
    }
    lastStatus = p.status;
}

function updateProgress(p) {
    const percent = p.total ? Math.round((p.done / p.total) * 100) : 0;

    let status = p.status;
    if (status === "loading model") status = "Loading CLIP model...";
    if (status === "finding images") status = "Looking for images in all sub folders...";
    if (status === "scanning") status = `Scanning ${p.done.toLocaleString()} / ${p.total.toLocaleString()} images`;
    if (status === "finished") status = `Finished: ${p.total.toLocaleString()} images scanned`;
    if (status === "stopped") status = `Stopped after ${p.done.toLocaleString()} images`;

    $("statusText").textContent = status;
    $("percentText").textContent = percent + "%";
    $("progressFill").style.width = percent + "%";
    $("currentText").textContent = p.status === "scanning" ? "In: " + p.current : p.folder;

    $("deviceBadge").textContent = p.device ? "Running on " + p.device : "loading...";
    $("deviceBadge").classList.toggle("on", p.device && p.device !== "CPU");

    $("sDone").textContent = p.done.toLocaleString();
    $("sSpeed").textContent = p.speed;
    $("sMs").textContent = p.speed ? Math.round(1000 / p.speed) : "-";
    if (p.status === "scanning") {
        $("sTime").textContent = formatTime(p.eta);
        $("sTimeLabel").textContent = "time left (" + formatTime(p.elapsed) + " elapsed)";
    } else {
        $("sTime").textContent = formatTime(p.elapsed);
        $("sTimeLabel").textContent = "total time";
    }

    // speed chart
    if (p.status === "scanning" && p.speed > 0) {
        speedHistory.push(p.speed);
        drawSpark();
    }

    // time split: reading images vs running CLIP
    const total = p.load_time + p.clip_time;
    if (total > 0) {
        const loadPct = Math.round((p.load_time / total) * 100);
        $("splitLoad").style.width = loadPct + "%";
        $("splitClip").style.width = 100 - loadPct + "%";
        $("loadPct").textContent = loadPct + "%";
        $("clipPct").textContent = 100 - loadPct + "%";
    }
    if (p.model) {
        $("modelInfo").textContent = `Model: ${p.model} · loaded in ${p.model_load_time}s · batch size 32`;
    }

    updateSummary();
}

function drawSpark() {
    const max = Math.max(...speedHistory) * 1.1;
    const n = speedHistory.length;
    const points = speedHistory.map((s, i) => {
        const x = n === 1 ? 0 : (i / (n - 1)) * 300;
        const y = 60 - (s / max) * 56;
        return x.toFixed(1) + "," + y.toFixed(1);
    });
    $("sparkLine").setAttribute("points", points.join(" "));
}

// ---------- Filtering & showing images ----------

function threshold() {
    return parseFloat($("threshold").value);
}

function isJunk(r) {
    // If the best match is a "Never touch" label (like a family photo), we never show it
    return r.score >= threshold() && r.is_junk_label;
}

function visibleResults() {
    let list = results.filter(r => isJunk(r) && !r.deleted);
    if (activeLabel) list = list.filter(r => r.label === activeLabel);

    const sortBy = $("sortBy").value;
    if (sortBy === "score") list.sort((a, b) => b.score - a.score);
    if (sortBy === "size") list.sort((a, b) => b.size - a.size);
    if (sortBy === "name") list.sort((a, b) => a.name.localeCompare(b.name));
    return list;
}

function makeCard(r) {
    const card = document.createElement("div");
    card.className = "card";
    card.innerHTML = `
        <img loading="lazy" src="/thumb?path=${encodeURIComponent(r.path)}">
        <input type="checkbox" class="check" checked title="Delete this image">
        <span class="badge" style="background:${scoreColor(r.score)}">${Math.round(r.score * 100)}%</span>
        <div class="info">
            <div class="label">${r.label}</div>
            <div class="meta"><span title="${r.path}">${r.name}</span><span>${formatSize(r.size)}</span></div>
        </div>`;
    card.querySelector("img").onclick = () => openViewer(r);
    card.querySelector(".check").onchange = (e) => {
        r.keep = !e.target.checked;
        updateCard(r);
        updateSummary();
    };
    return card;
}

function getCard(r) {
    if (!cards[r.path]) cards[r.path] = makeCard(r);
    return cards[r.path];
}

function updateCard(r) {
    const card = getCard(r);
    card.classList.toggle("keep", !!r.keep);
    card.querySelector(".check").checked = !r.keep;
}

function addNewCards(newOnes) {
    for (const r of newOnes) {
        if (isJunk(r) && (!activeLabel || r.label === activeLabel)) {
            $("grid").appendChild(getCard(r));
        }
    }
    $("emptyText").style.display = "none";
}

function renderAll() {
    $("thresholdText").textContent = threshold().toFixed(2);
    const list = visibleResults();
    const grid = $("grid");
    grid.innerHTML = "";
    for (const r of list) {
        updateCard(r);
        grid.appendChild(getCard(r));
    }
    $("emptyText").style.display = list.length || lastStatus === "scanning" ? "none" : "block";
    updateSummary();
}

function renderChips() {
    const counts = {};
    for (const r of results) {
        if (isJunk(r) && !r.deleted) counts[r.label] = (counts[r.label] || 0) + 1;
    }
    const labels = Object.keys(counts).sort((a, b) => counts[b] - counts[a]);
    const total = labels.reduce((sum, l) => sum + counts[l], 0);

    let html = `<span class="chip ${activeLabel ? "" : "active"}" data-label="">All<b>${total}</b></span>`;
    for (const l of labels) {
        html += `<span class="chip ${activeLabel === l ? "active" : ""}" data-label="${l}">${l}<b>${counts[l]}</b></span>`;
    }
    $("chips").innerHTML = html;
    $("chips").querySelectorAll(".chip").forEach(chip => {
        chip.onclick = () => {
            activeLabel = chip.dataset.label || null;
            renderAll();
        };
    });
}

function selectedResults() {
    return visibleResults().filter(r => !r.keep);
}

function updateSummary() {
    const junk = results.filter(r => isJunk(r) && !r.deleted);
    $("sJunk").textContent = junk.length.toLocaleString();
    $("sSize").textContent = formatSize(junk.reduce((sum, r) => sum + r.size, 0));

    const selected = selectedResults();
    const size = selected.reduce((sum, r) => sum + r.size, 0);
    $("deleteBtn").textContent = `Delete selected (${selected.length} · ${formatSize(size)})`;
    $("deleteBtn").disabled = selected.length === 0;
    renderChips();
}

function setAll(value) {
    for (const r of visibleResults()) {
        r.keep = !value;
        updateCard(r);
    }
    updateSummary();
}

async function deleteSelected() {
    const selected = selectedResults();
    const size = formatSize(selected.reduce((sum, r) => sum + r.size, 0));
    if (!confirm(`Move ${selected.length} images (${size}) to the Recycle Bin?`)) return;

    const res = await fetch("/api/delete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ files: selected.map(r => r.path) }),
    });
    const data = await res.json();

    const deleted = new Set(data.deleted);
    for (const r of results) {
        if (deleted.has(r.path)) r.deleted = true;
    }
    renderAll();
    showToast(`Moved ${data.deleted.length} images to the Recycle Bin, freed ${formatSize(data.freed)}`);
}

function reveal(path) {
    fetch("/api/reveal", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path }),
    });
}

// ---------- Big image viewer ----------

function openViewer(r) {
    viewerList = visibleResults();
    viewerIndex = viewerList.indexOf(r);
    showViewer();
    $("lightbox").classList.add("open");
}

function showViewer() {
    const r = viewerList[viewerIndex];
    $("lbImg").src = "/image?path=" + encodeURIComponent(r.path);
    $("lbLabel").textContent = r.label;
    $("lbScore").textContent = Math.round(r.score * 100) + "%";
    $("lbSize").textContent = formatSize(r.size);
    $("lbPath").textContent = r.path;
    $("lbToggle").textContent = r.keep ? "Keeping it - click to delete" : "Will delete - click to keep";
    $("lbToggle").className = r.keep ? "btn" : "btn danger";
}

function closeViewer() {
    $("lightbox").classList.remove("open");
}

function moveViewer(step) {
    viewerIndex = (viewerIndex + step + viewerList.length) % viewerList.length;
    showViewer();
}

function toggleCurrent() {
    const r = viewerList[viewerIndex];
    r.keep = !r.keep;
    updateCard(r);
    updateSummary();
    showViewer();
}

document.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && document.activeElement === $("folder")) startScan();
    if (e.key === "Enter" && document.activeElement === $("findInput")) addLabel("findInput");
    if (e.key === "Enter" && document.activeElement === $("keepInput")) addLabel("keepInput");
    if (!$("lightbox").classList.contains("open")) return;
    if (e.key === "Escape") closeViewer();
    if (e.key === "ArrowLeft") moveViewer(-1);
    if (e.key === "ArrowRight") moveViewer(1);
    if (e.key === " ") {
        e.preventDefault();
        toggleCurrent();
    }
});

loadRecent();
loadLabels();
