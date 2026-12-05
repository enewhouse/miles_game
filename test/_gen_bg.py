#!/usr/bin/env python3
"""Generate a stylized garden arena background via ComfyUI and save it locally."""
import json
import sys
import time
import urllib.request

COMFY = "http://10.160.0.174:8001"

def post(url, payload):
    req = urllib.request.Request(url, data=json.dumps(payload).encode(), headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.load(r)

def get(url):
    with urllib.request.urlopen(url, timeout=30) as r:
        return json.load(r)

prompt = {
    "1": {"class_type": "CheckpointLoaderSimple", "inputs": {"ckpt_name": "Juggernaut-XL_v9_RunDiffusionPhoto_v2.safetensors"}},
    "2": {"class_type": "CLIPTextEncode", "inputs": {"text": "flat 2D cartoon video game background, sunny backyard garden arena, bright green mowed lawn with subtle mowing stripes, low rounded hedges border at the very top and bottom edges, soft blue sky with fluffy white clouds in the top fifth, big warm sun glow in the upper right, a few floating cucumber slices in the air, vibrant saturated colors, clean vector illustration style, smooth gradients, no characters, no people, no text, wide landscape composition, game art, high quality", "clip": ["1", 1]}},
    "3": {"class_type": "CLIPTextEncode", "inputs": {"text": "photorealistic, photo, 3d render, blurry, dark, gloomy, text, watermark, logo, people, person, character, face, cluttered, busy, ugly, deformed", "clip": ["1", 1]}},
    "4": {"class_type": "EmptyLatentImage", "inputs": {"width": 1216, "height": 832, "batch_size": 1}},
    "5": {"class_type": "KSampler", "inputs": {"seed": int(sys.argv[1]) if len(sys.argv) > 1 else 42, "steps": 28, "cfg": 6.5, "sampler_name": "dpmpp_2m", "scheduler": "karras", "denoise": 1.0, "model": ["1", 0], "positive": ["2", 0], "negative": ["3", 0], "latent_image": ["4", 0]}},
    "6": {"class_type": "VAEDecode", "inputs": {"samples": ["5", 0], "vae": ["1", 2]}},
    "7": {"class_type": "SaveImage", "inputs": {"filename_prefix": "pickle_bg", "images": ["6", 0]}},
}

resp = post(COMFY + "/prompt", {"prompt": prompt})
pid = resp["prompt_id"]
print("prompt_id:", pid, flush=True)

out = None
for _ in range(240):
    time.sleep(5)
    try:
        hist = get(COMFY + "/history/" + pid)
    except Exception:
        continue
    if pid in hist:
        h = hist[pid]
        if h.get("status", {}).get("completed"):
            for node_id, node_out in h.get("outputs", {}).items():
                for img in node_out.get("images", []):
                    out = img
            break
        if h.get("status", {}).get("status_str") == "error":
            print("ERROR", json.dumps(h)[:500])
            sys.exit(1)

if not out:
    print("TIMEOUT")
    sys.exit(1)

url = COMFY + "/view?filename=" + out["filename"] + "&subfolder=" + out.get("subfolder", "") + "&type=" + out.get("type", "output")
dest = sys.argv[2] if len(sys.argv) > 2 else "assets_bg.png"
urllib.request.urlretrieve(url, dest)
print("saved", dest)