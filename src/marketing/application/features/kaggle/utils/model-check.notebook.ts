/**
 * Python shared by every notebook that downloads, caches or loads model files: tells a whole model file from a
 * broken one (cut short by a dropped download or copy, an empty placeholder, a dataset file Kaggle mangled), so a
 * broken file is deleted and downloaded again instead of being trusted for being "big enough".
 *
 * Cheap: it reads the file's header (a few MB at most) and its last byte — never the whole file.
 */
export const MODEL_CHECK_PY = String.raw`
import os as _bb_os, json as _bb_json

_BB_TRUSTED = set()


def _bb_trusted():
    """Files downloaded whole in this session (their size matched the server's): only their size is checked again, so
    an unusual but valid file can never send a job into a download loop. Kept in WORKER in a warm session."""
    worker = globals().get("WORKER")
    return worker.setdefault("trusted_models", set()) if isinstance(worker, dict) else _BB_TRUSTED


def model_file_problem(path, expected_size=None, name=None):
    """None when the model file looks whole; otherwise what is wrong with it (missing, empty, wrong size, a broken
    safetensors / GGUF / PyTorch / JSON header, or shorter than its own header says). name: the file name that decides
    the format, when path is a download in progress (<file>.part)."""
    try:
        if not _bb_os.path.exists(path):  # also a symlink whose target is gone
            return "missing"
        size = _bb_os.path.getsize(path)
        if size == 0:
            return "empty"
        if expected_size and int(expected_size) > 0 and size != int(expected_size):
            return f"{size} bytes instead of {int(expected_size)}"
        if (_bb_os.path.realpath(path), size) in _bb_trusted():
            return None
        name = (name or path).lower()
        with open(path, "rb") as f:
            head = f.read(8)
            if name.endswith(".safetensors"):
                if len(head) < 8:
                    return "safetensors header cut short"
                length = int.from_bytes(head, "little")
                if length < 2 or length > 100_000_000 or 8 + length > size:
                    return "broken safetensors header"
                header = _bb_json.loads(f.read(length))
                end = max((v["data_offsets"][1] for k, v in header.items()
                           if k != "__metadata__" and isinstance(v, dict) and "data_offsets" in v), default=0)
                if 8 + length + end > size:
                    return "safetensors data cut short"
            elif name.endswith(".gguf"):
                if head[:4] != b"GGUF":
                    return "not a GGUF file"
            elif name.endswith((".pt", ".pth", ".ckpt")):
                if head[:2] != b"PK" and head[:1] != b"\x80":
                    return "not a PyTorch checkpoint"
            elif name.endswith(".json"):
                f.seek(0)
                _bb_json.loads(f.read())
            if size > 1:
                f.seek(size - 1)
                if len(f.read(1)) != 1:
                    return "cut short"
        return None
    except Exception as exc:
        return f"unreadable ({type(exc).__name__}: {exc})"[:200]


def download_problem(part, total, name):
    """A finished download: whole when it has the size the server announced (then trusted from now on); without a
    size, the file's own header decides."""
    if total:
        size = _bb_os.path.getsize(part)
        return None if size == int(total) else f"{size} bytes instead of {int(total)}"
    return model_file_problem(part, name=name)


def trust_model_file(path):
    try:
        _bb_trusted().add((_bb_os.path.realpath(path), _bb_os.path.getsize(path)))
    except OSError:
        pass


def drop_model_file(path):
    """Removes a broken model file (or the link to it) so it is downloaded again. A link into the read-only Kaggle
    dataset is only unlinked — the dataset itself is never touched."""
    for p in (path, path + ".part", path + ".staging"):
        try:
            if _bb_os.path.islink(p) or _bb_os.path.isfile(p):
                _bb_os.remove(p)
        except OSError as exc:
            print(f"could not remove {p}: {exc}", flush=True)
`;

/**
 * Python: a whole ComfyUI checkout. The notebooks used to clone ComfyUI only when its folder was missing — but the
 * folder also holds the models (and the links into the model cache), so a clone that failed half-way left a folder
 * without ComfyUI and every job after it failed ("ComfyUI exited"). Now a missing or half-cloned checkout, or one a
 * repair asks to replace, is cloned again beside it and swapped in; the models stay where they are.
 */
export const COMFY_CHECKOUT_PY = String.raw`
import os as _bb_os, shutil as _bb_shutil, subprocess as _bb_sp, time as _bb_time

COMFY_REPO = "https://github.com/comfyanonymous/ComfyUI.git"


def _bb_merge_into(src, dst):
    """Moves everything in src into dst (renames, same disk); dst's entries of the same name are replaced."""
    for name in _bb_os.listdir(src):
        s, d = _bb_os.path.join(src, name), _bb_os.path.join(dst, name)
        if (_bb_os.path.isdir(s) and not _bb_os.path.islink(s) and _bb_os.path.isdir(d)
                and not _bb_os.path.islink(d)):
            _bb_merge_into(s, d)
            continue
        if _bb_os.path.lexists(d):
            if _bb_os.path.isdir(d) and not _bb_os.path.islink(d):
                _bb_shutil.rmtree(d, ignore_errors=True)
            else:
                _bb_os.remove(d)
        _bb_os.replace(s, d)


def comfy_checkout(comfy_dir, fresh=False):
    """Makes sure comfy_dir holds a whole ComfyUI checkout. Returns True when it was cloned (again) — custom nodes
    then have to be installed again. fresh=True: replace even a whole-looking checkout (self-repair)."""
    whole = (_bb_os.path.isfile(_bb_os.path.join(comfy_dir, "main.py"))
             and _bb_os.path.isdir(_bb_os.path.join(comfy_dir, "comfy")))
    if whole and not fresh:
        return False
    tmp, last = comfy_dir + ".fresh", None
    for attempt in range(1, 4):
        _bb_shutil.rmtree(tmp, ignore_errors=True)
        r = _bb_sp.run(["git", "clone", "--depth", "1", COMFY_REPO, tmp], capture_output=True, text=True)
        if r.returncode == 0 and _bb_os.path.isfile(_bb_os.path.join(tmp, "main.py")):
            break
        last = (r.stderr or r.stdout or "").strip()[-300:]
        print(f"ComfyUI download attempt {attempt} failed: {last}", flush=True)
        _bb_time.sleep(5 * attempt)
    else:
        _bb_shutil.rmtree(tmp, ignore_errors=True)
        if whole:  # a repair could not get a fresh copy: keep the one that is there
            print("Keeping the current ComfyUI checkout (no fresh copy could be downloaded)", flush=True)
            return False
        raise RuntimeError(f"Could not download ComfyUI: {last}")
    models = _bb_os.path.join(comfy_dir, "models")
    if _bb_os.path.isdir(models):
        _bb_merge_into(models, _bb_os.path.join(tmp, "models"))
    old = comfy_dir + ".old"
    _bb_shutil.rmtree(old, ignore_errors=True)
    if _bb_os.path.lexists(comfy_dir):
        _bb_os.replace(comfy_dir, old)
    _bb_os.replace(tmp, comfy_dir)
    _bb_shutil.rmtree(old, ignore_errors=True)
    print("ComfyUI " + ("replaced with a fresh copy" if whole else "downloaded"), flush=True)
    return True
`;
