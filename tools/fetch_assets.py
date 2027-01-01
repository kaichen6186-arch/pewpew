#!/usr/bin/env python3
"""Fetch and optimize open-licensed (CC0 / CC BY 4.0) assets from GitHub.

Sources:
  - 00dust81-hub/complete-3d-combat-pack -> Sint3D realistic weapon PBR GLBs (CC BY 4.0)
  - petroulacl/fps-asset-kit -> ambientCG PBR textures, Free Firearm Sound Library,
    Fantozzi's footsteps (all CC0)
  - bstrauss23/quaternius-models -> Quaternius animated humans (CC0)
  - Touhid-HZ/shooter-asset-library -> Quaternius/Kenney props (CC0)

Run: python3 tools/fetch_assets.py
"""
import json, os, struct, subprocess, tempfile, urllib.parse, urllib.request, wave
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1] / "public" / "assets"
TMP = Path("/tmp/pewpew_assets")
TMP.mkdir(parents=True, exist_ok=True)
CACHE = {}

WEAPON_REPO = "00dust81-hub/complete-3d-combat-pack"
WEAPON_DIR = "V1_Combat_Pack/02_Realistic_Weapons_Grenades_GLB"
KIT_REPO = "petroulacl/fps-asset-kit"
QUAT_REPO = "bstrauss23/quaternius-models"

WEAPONS = [
    "service-pistol", "suppressed-pistol", "hand-cannon", "compact-submachine-gun",
    "drum-submachine-gun", "tactical-carbine", "classic-assault-rifle", "bullpup-rifle",
    "compact-rifle", "battle-rifle", "marksman-rifle", "bolt-action-sniper",
    "pump-shotgun", "drum-shotgun", "bullpup-shotgun", "box-fed-machine-gun",
    "rotary-gun", "grenade-launcher", "combat-knife", "frag-grenade",
]

TEXTURE_SETS = [
    "Concrete047A", "Concrete048", "Concrete034", "Asphalt025C", "Bricks102",
    "Plaster001", "Plaster002", "Metal049A", "Metal055A", "Wood092",
    "Ground037", "Rock058",
]

GUN_SOUNDS = {
    "pistol": "1911/A_34P.wav",
    "suppressed": "Walther PPQ/X_31P.wav",
    "rifle": "AR-15/D_32P.wav",
    "ak": "AK-47/C_28P.wav",
    "sniper": "Mosin Nagant/M_21P.wav",
    "shotgun": "Mossberg/N_26P.wav",
    "smg": "Carl Gustav M45/G_20P.wav",
    "smg2": "PPSh/P_22P.wav",
    "revolver": "Smith & Wesson 642/V_27P.wav",
    "marksman": "Savage 10 .300 Blackout/T_27P.wav",
    "lmg": "Marlin 336/I_22P.wav",
}


def raw_get(repo, path):
    key = (repo, path)
    if key in CACHE:
        return CACHE[key]
    url = f"https://api.github.com/repos/{repo}/contents/{urllib.parse.quote(path)}"
    req = urllib.request.Request(url, headers={"User-Agent": "pewpew-asset-fetcher", "Accept": "application/vnd.github.raw"})
    with urllib.request.urlopen(req, timeout=120) as r:
        data = r.read()
    CACHE[key] = data
    return data


def tree(repo):
    if repo in CACHE:
        return CACHE[repo]
    meta = json.loads(raw_json(f"https://api.github.com/repos/{repo}"))
    branch = meta["default_branch"]
    data = json.loads(raw_json(f"https://api.github.com/repos/{repo}/git/trees/{branch}?recursive=1"))
    CACHE[repo] = [x["path"] for x in data["tree"] if x["type"] == "blob"]
    return CACHE[repo]


def raw_json(url):
    req = urllib.request.Request(url, headers={"User-Agent": "pewpew-asset-fetcher"})
    return urllib.request.urlopen(req, timeout=60).read()


def save(rel, data):
    p = ROOT / rel
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_bytes(data)
    print(f"  {rel}: {len(data)//1024} KB", flush=True)
    return p


def img_recompress(raw, max_size=1024, quality=78):
    with tempfile.NamedTemporaryFile(suffix=".jpg", delete=False) as f:
        f.write(raw)
        src = f.name
    dst = src + ".jpg"
    try:
        r = subprocess.run(["convert", src, "-resize", f"{max_size}x{max_size}>", "-quality", str(quality), dst],
                           capture_output=True, text=True)
        if r.returncode == 0 and os.path.exists(dst) and os.path.getsize(dst) > 0:
            return Path(dst).read_bytes()
        print("  [imgwarn]", r.stderr.strip()[:160], flush=True)
        return raw
    finally:
        for p in (src, dst):
            if os.path.exists(p):
                os.remove(p)


def optimize_glb(data, tex_size=1024, quality=78):
    """Downscale embedded JPEG textures inside a binary glTF 2.0 file."""
    magic, ver, length = struct.unpack_from("<4sII", data, 0)
    assert magic == b"glTF" and ver == 2
    clen, ctype = struct.unpack_from("<I4s", data, 12)
    j = json.loads(data[20:20 + clen])
    bin_off = 20 + clen + 8
    blob = data[bin_off:]
    replacements = {}
    for img in j.get("images", []):
        if "bufferView" not in img:
            continue
        idx = img["bufferView"]
        bv = j["bufferViews"][idx]
        s, L = bv.get("byteOffset", 0), bv["byteLength"]
        if img.get("mimeType") not in ("image/jpeg", "image/png"):
            continue
        old = blob[s:s + L]
        new = img_recompress(old, tex_size, quality)
        if len(new) < len(old):
            replacements[idx] = new
    # Rebuild the BIN chunk in order with compacted, aligned bufferViews.
    views = sorted(enumerate(j["bufferViews"]), key=lambda kv: kv[1].get("byteOffset", 0))
    compact = bytearray()
    for idx, bv in views:
        s, L = bv.get("byteOffset", 0), bv["byteLength"]
        while len(compact) % 4:
            compact.append(0)
        bv["byteOffset"] = len(compact)
        payload = replacements.get(idx, blob[s:s + L])
        bv["byteLength"] = len(payload)
        compact.extend(payload)
    for buf in j.get("buffers", []):
        buf["byteLength"] = len(compact)
    blob = compact
    new_json = json.dumps(j, separators=(",", ":")).encode("utf8")
    new_json += b" " * ((4 - len(new_json) % 4) % 4)
    new_blob = bytes(blob)
    total = 12 + 8 + len(new_json) + 8 + len(new_blob)
    return (struct.pack("<4sII", b"glTF", 2, total)
            + struct.pack("<I4s", len(new_json), b"JSON") + new_json
            + struct.pack("<I4s", len(new_blob), b"BIN\x00") + new_blob)


def trim_wav(data, max_seconds=1.15, rate=22050):
    """Trim firearm recording and downsample to compact mono 16-bit WAV."""
    import io
    with wave.open(io.BytesIO(data), "rb") as w:
        ch, sw, fr, n = w.getnchannels(), w.getsampwidth(), w.getframerate(), w.getnframes()
        frames = w.readframes(n)
    import array
    if sw == 3:
        vals = [int.from_bytes(frames[i:i + 3], "little", signed=True) for i in range(0, len(frames), 3)]
        arr = array.array("i", vals)
    elif sw == 2:
        arr = array.array("h")
        arr.frombytes(frames)
    elif sw == 1:
        arr = array.array("h", [(x - 128) * 256 for x in frames])
    else:
        return None
    if ch > 1:
        mono = array.array("i", [((arr[i] + arr[i + 1]) // 2) for i in range(0, len(arr), ch)])
    else:
        mono = arr
    peak = max(abs(x) for x in mono) or 1
    if sw == 3:
        shift = 8  # 24-bit -> 16-bit
    elif sw == 2:
        shift = 0
    else:
        shift = 0
    start = 0
    step = max(1, fr // 200)
    for i in range(0, len(mono), step):
        if any(abs(x) > peak * 0.04 for x in mono[i:i + step]):
            start = max(0, i - int(fr * 0.008))
            break
    take = min(len(mono) - start, int(fr * max_seconds))
    src_rate = fr
    out_n = int(take * rate / src_rate)
    out = array.array("h", (max(-32768, min(32767, (mono[start + int(k * src_rate / rate)] >> shift))) for k in range(out_n)))
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(out.tobytes())
    return buf.getvalue()


def main():
    print("== Weapons (Sint3D, CC BY 4.0) ==", flush=True)
    for name in WEAPONS:
        out = ROOT / "weapons" / f"{name}.glb"
        if out.exists() and out.stat().st_size > 10000:
            print(f"  [skip] {name}")
            continue
        data = raw_get(WEAPON_REPO, f"{WEAPON_DIR}/{name}.glb")
        save(f"weapons/{name}.glb", optimize_glb(data, 1024, 78))

    print("== Animated humans (Quaternius, CC0) ==", flush=True)
    for name in ["Male_LongSleeve", "Male_Casual", "Female_Casual"]:
        out = ROOT / "characters" / f"{name}.glb"
        if out.exists():
            print(f"  [skip] {name}")
            continue
        save(f"characters/{name}.glb", raw_get(QUAT_REPO, f"characters/animated-men/{name}.glb"
             if name.startswith("Male") else f"characters/animated-women/{name}.glb"))

    print("== PBR textures (ambientCG, CC0) ==", flush=True)
    for name in TEXTURE_SETS:
        for suffix, size, q in [("_Color.jpg", 1024, 78), ("_NormalGL.jpg", 1024, 80),
                                 ("_Roughness.jpg", 512, 75), ("_AmbientOcclusion.jpg", 512, 75)]:
            rel = f"textures/{name}/{name}{suffix}"
            out = ROOT / rel
            if out.exists():
                continue
            src = f"textures/{name}/{name}_2K-JPG{suffix}"
            try:
                data = raw_get(KIT_REPO, src)
                save(rel, img_recompress(data, size, q))
            except Exception as e:
                print(f"  [missing] {src}: {e}", flush=True)

    print("== Firearm SFX (Free Firearm Sound Library, CC0) ==", flush=True)
    for name, src in GUN_SOUNDS.items():
        rel = f"audio/guns/{name}.wav"
        out = ROOT / rel
        if out.exists():
            continue
        try:
            data = trim_wav(raw_get(KIT_REPO, f"sfx/firearm_sfx/Prepared SFX Library/{src}"))
            if data:
                save(rel, data)
        except Exception as e:
            print(f"  [missing] {src}: {e}", flush=True)

    print("== Footsteps (Fantozzi, CC0) ==", flush=True)
    paths = tree(KIT_REPO)
    step_files = [p for p in paths if p.startswith("sfx/footsteps/Fantozzi-footsteps/ogg/") and p.endswith(".ogg")]
    for src in step_files:
        rel = "audio/steps/" + src.split("/")[-1]
        out = ROOT / rel
        if out.exists():
            continue
        try:
            save(rel, raw_get(KIT_REPO, src))
        except Exception as e:
            print(f"  [missing] {src}: {e}", flush=True)

    print("== Done ==", flush=True)


if __name__ == "__main__":
    main()
