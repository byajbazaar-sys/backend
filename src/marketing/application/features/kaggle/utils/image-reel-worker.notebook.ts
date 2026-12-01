import { ImageReelNotebookJob } from './image-reel-notebook-job';
import { CELL_REPORTER } from './reel-worker.notebook';

const md = (source: string) => ({ cell_type: 'markdown', metadata: {}, source });
const code = (source: string) => ({ cell_type: 'code', metadata: {}, execution_count: null, outputs: [], source });

/**
 * Photos + audio → Reels, with ffmpeg on the CPU (no GPU model: a warm session keeps whatever it has loaded).
 * Each photo is shown whole on a 1080 × 1920 canvas filled with a blurred copy of itself (never cropped); a slideshow
 * cross-fades from photo to photo. The audio starts at the chosen second, is cut to the Reel's length (repeated when
 * it is shorter) and fades out at the end. H.264 / AAC 48 kHz, 30 fps, moov first — what Instagram asks of a Reel.
 * One Reel failing does not stop the others: each is reported on its own (reelDone / reelFailed).
 */
export const CELL_IMAGE_REELS = String.raw`
REEL_W, REEL_H, REEL_FPS = 1080, 1920, 30
CROSSFADE = 0.5  # seconds a slideshow photo fades into the next (shorter when photos are on screen briefly)
REELS_DIR = ("/kaggle/working" if os.path.isdir("/kaggle/working") else "/tmp") + "/image-reels/" + JOB["jobId"][:8]
FFMPEG = find_ffmpeg()


class ReelError(Exception):
    """A problem with this Reel's own inputs: shown to the jeweller as it is."""


def ff(args):
    done = subprocess.run([FFMPEG, "-hide_banner", "-loglevel", "error", "-y", *args], capture_output=True)
    if done.returncode != 0:
        raise RuntimeError("ffmpeg failed: " + done.stderr.decode(errors="replace")[-700:])


def media_info(path):
    """(duration in seconds or None, has audio, has video) from ffmpeg's own reading of the file."""
    err = subprocess.run([FFMPEG, "-hide_banner", "-i", path], capture_output=True, text=True).stderr
    m = re.search(r"Duration: (\d+):(\d+):(\d+(?:\.\d+)?)", err)
    seconds = int(m.group(1)) * 3600 + int(m.group(2)) * 60 + float(m.group(3)) if m else None
    return seconds, bool(re.search(r"Stream #\S+.*: Audio:", err)), bool(re.search(r"Stream #\S+.*: Video:", err))


def download(url, path, what):
    for attempt in range(1, 4):
        try:
            with requests.get(url, stream=True, timeout=(30, 300)) as r:
                if r.status_code in (403, 404):
                    raise ReelError(f"The {what} is no longer available")
                r.raise_for_status()
                with open(path, "wb") as f:
                    for chunk in r.iter_content(1024 * 1024):
                        f.write(chunk)
            return path
        except ReelError:
            raise
        except Exception as exc:
            print(f"download of the {what} failed (attempt {attempt}):", exc, flush=True)
            if attempt == 3:
                raise
            time.sleep(3 * attempt)


def reel_frame(src, dst):
    """The photo whole (never cropped) on a 9:16 canvas filled with a blurred, darkened copy of itself."""
    from PIL import Image, ImageEnhance, ImageFilter, ImageOps
    try:
        with Image.open(src) as im:
            im = ImageOps.exif_transpose(im).convert("RGB")
    except Exception:
        raise ReelError("One of the photos could not be read")
    w, h = im.size
    cover = max(REEL_W / w, REEL_H / h)
    bg = im.resize((max(1, round(w * cover)), max(1, round(h * cover))), Image.LANCZOS)
    left, top = (bg.width - REEL_W) // 2, (bg.height - REEL_H) // 2
    bg = bg.crop((left, top, left + REEL_W, top + REEL_H))
    bg = bg.resize((REEL_W // 8, REEL_H // 8), Image.BILINEAR).filter(ImageFilter.GaussianBlur(6))
    bg = ImageEnhance.Brightness(bg.resize((REEL_W, REEL_H), Image.BICUBIC)).enhance(0.55)
    fit = min(REEL_W / w, REEL_H / h)
    fg = im.resize((max(1, round(w * fit)), max(1, round(h * fit))), Image.LANCZOS)
    bg.paste(fg, ((REEL_W - fg.width) // 2, (REEL_H - fg.height) // 2))
    bg.save(dst, quality=95)
    return dst


def video_graph(count, seconds, fade):
    """Filter graph for the photo inputs 0..count-1: one still, or a slideshow joined with cross-fades (each input
    except the last runs fade seconds longer; photo k fades in at k * seconds) or, with fade 0, plain cuts."""
    prep = [f"[{i}:v]fps={REEL_FPS},scale={REEL_W}:{REEL_H},setsar=1,format=yuv420p,settb=AVTB[p{i}]"
            for i in range(count)]
    if count == 1:
        return ";".join(prep) + ";[p0]null[v]"
    if fade <= 0:
        return ";".join(prep) + ";" + "".join(f"[p{i}]" for i in range(count)) + f"concat=n={count}:v=1:a=0[v]"
    steps, last = [], "p0"
    for k in range(1, count):
        out = "v" if k == count - 1 else f"x{k}"
        steps.append(f"[{last}][p{k}]xfade=transition=fade:duration={fade:.3f}:offset={k * seconds:.3f}[{out}]")
        last = out
    return ";".join(prep + steps)


def make_reel(spec, number, total):
    rid = spec["reelId"]
    work = os.path.join(REELS_DIR, rid[:8])
    shutil.rmtree(work, ignore_errors=True)
    os.makedirs(work, exist_ok=True)
    share = 100.0 / total
    tick = lambda part, message: report.send("reelProgress", (number - 1 + part) * share, message, reelId=rid)
    label = f"Reel {number} of {total}" if total > 1 else "Your reel"
    tick(0.05, f"{label}: getting the photos and audio")

    audio = download(spec["audioUrl"], os.path.join(work, "audio"), "audio track")
    audio_len, has_audio, _ = media_info(audio)
    if not has_audio:
        raise ReelError("The audio track has no sound in it")
    if not audio_len:
        raise ReelError("The audio track could not be read")
    frames = []
    for i, url in enumerate(spec["photoUrls"]):
        raw = download(url, os.path.join(work, f"photo-{i}"), "photo")
        frames.append(reel_frame(raw, os.path.join(work, f"frame-{i}.jpg")))

    total_s = float(spec["durationSeconds"])
    count = len(frames)
    per = total_s if count == 1 else float(spec["secondsPerPhoto"])
    fade = 0.0 if count == 1 else min(CROSSFADE, per / 3)
    start = float(spec.get("audioStartSeconds") or 0)
    if start >= audio_len - 1:
        start = 0.0  # past the end of this file: from the beginning
    repeat = audio_len - start < total_s  # shorter than the Reel: the track plays again
    tick(0.3, f"{label}: putting it together")

    inputs = []
    for i, frame in enumerate(frames):
        length = per + (fade if i < count - 1 else 0)
        inputs += ["-loop", "1", "-framerate", str(REEL_FPS), "-t", f"{length:.3f}", "-i", frame]
    inputs += (["-stream_loop", "-1"] if repeat else []) + ["-ss", f"{start:.3f}", "-i", audio]
    out_fade = min(1.0, total_s / 3)
    audio_chain = (f"[{count}:a]atrim=0:{total_s:.3f},asetpts=PTS-STARTPTS,"
                   + (f"afade=t=in:st=0:d=0.3," if start > 0 else "")
                   + f"afade=t=out:st={total_s - out_fade:.3f}:d={out_fade:.3f},"
                   + "aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo[a]")
    out = os.path.join(work, "reel.mp4")
    encode = ["-map", "[v]", "-map", "[a]", "-c:v", "libx264", "-preset", "veryfast", "-tune", "stillimage",
              "-crf", "20", "-pix_fmt", "yuv420p", "-r", str(REEL_FPS), "-g", str(REEL_FPS * 2),
              "-c:a", "aac", "-b:a", "160k", "-ar", "48000", "-ac", "2",
              "-movflags", "+faststart", "-t", f"{total_s:.3f}", out]
    try:
        ff(inputs + ["-filter_complex", video_graph(count, per, fade) + ";" + audio_chain] + encode)
    except RuntimeError as exc:
        if fade <= 0 or "xfade" not in str(exc).lower():
            raise
        print("cross-fades are not available in this ffmpeg; using plain cuts:", exc, flush=True)
        plain = []
        for frame in frames:
            plain += ["-loop", "1", "-framerate", str(REEL_FPS), "-t", f"{per:.3f}", "-i", frame]
        plain += inputs[len(frames) * 8:]
        ff(plain + ["-filter_complex", video_graph(count, per, 0) + ";" + audio_chain] + encode)

    got, has_sound, has_picture = media_info(out)
    if not (got and has_sound and has_picture) or abs(got - total_s) > 0.75:
        raise RuntimeError(f"The finished reel came out wrong ({got} s, sound {has_sound}, picture {has_picture})")
    tick(0.85, f"{label}: saving")
    for attempt in range(1, 4):
        try:
            with open(out, "rb") as f:
                r = requests.put(spec["uploadUrl"], data=f, headers={"Content-Type": "video/mp4"}, timeout=(30, 600))
            r.raise_for_status()
            break
        except Exception as exc:
            print(f"upload failed (attempt {attempt}):", exc, flush=True)
            if attempt == 3:
                raise RuntimeError(f"Could not save the reel: {exc}")
            time.sleep(3 * attempt)
    shutil.rmtree(work, ignore_errors=True)
    return round(got, 2)


reels = JOB["reels"]
failed = []
for number, spec in enumerate(reels, start=1):
    try:
        seconds = make_reel(spec, number, len(reels))
        report.send("reelDone", number * 100.0 / len(reels), f"Reel {number} of {len(reels)} ready", force=True,
                    reelId=spec["reelId"], durationSeconds=seconds)
    except Exception as exc:
        traceback.print_exc()
        failed.append(spec["reelId"])
        message = str(exc) if isinstance(exc, ReelError) else f"{type(exc).__name__}: {exc}"
        report.send("reelFailed", number * 100.0 / len(reels), message[:240], force=True, reelId=spec["reelId"])
shutil.rmtree(REELS_DIR, ignore_errors=True)
done = len(reels) - len(failed)
report.send("done", 100, f"{done} of {len(reels)} reel(s) ready", status="completed", failedReels=failed)
`;

/** The photo-Reel notebook: the shared reporter (progress over the WebSocket, ffmpeg lookup) + the CPU render. */
export function buildImageReelNotebook(job: ImageReelNotebookJob): Record<string, unknown> {
  // Function replacement: a `$` in a title or a signed URL must not be read as a replacement pattern.
  const reporter = CELL_REPORTER.replace('__JOB_JSON__', () => JSON.stringify(JSON.stringify(job)));
  return {
    nbformat: 4,
    nbformat_minor: 5,
    metadata: {
      kernelspec: { display_name: 'Python 3', language: 'python', name: 'python3' },
      language_info: { name: 'python' },
      kaggle: { accelerator: 'nvidiaTeslaT4', isInternetEnabled: true, isGpuEnabled: true },
    },
    cells: [
      md(
        `# ByajBazaar photo reels\n\nAuto-generated for job \`${job.jobId}\` — do not edit. Marketing photos + an ` +
          `uploaded audio track made into Reels with ffmpeg (CPU only).`,
      ),
      code(reporter),
      code(CELL_IMAGE_REELS),
    ],
  };
}
