import os
from pathlib import Path
import hashlib, urllib.request

Path("models").mkdir(exist_ok=True)
for line in Path("SHA256SUMS").read_text().splitlines():
    digest, name = line.split()
    f = Path(name)
    q = f.name.startswith("q")
    if q and os.getenv("HB_LOCAL_LLM") == "0":
        continue
    repo = (
        "onnx-community/Qwen2.5-0.5B-Instruct"
        if q
        else "sentence-transformers/all-MiniLM-L6-v2"
    )
    path = (
        "tokenizer.json"
        if name.endswith("json")
        else "onnx/" + ("model_q4.onnx" if q else f.name)
    )
    if f.exists() and hashlib.file_digest(f.open("rb"), "sha256").hexdigest() == digest:
        continue
    print("Downloading", path)
    tmp = f.with_suffix(".part")
    urllib.request.urlretrieve(
        "https://huggingface.co/" + repo + "/resolve/main/" + path, tmp
    )
    if hashlib.file_digest(tmp.open("rb"), "sha256").hexdigest() != digest:
        raise ValueError("Model checksum changed: " + name)
    tmp.replace(f)
