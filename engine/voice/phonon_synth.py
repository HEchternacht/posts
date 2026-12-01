"""Phonon batch synth for voice/phonon.mjs: loads the model once, writes every job's WAV.
Usage: python phonon_synth.py <job.json>
job.json = {"jobs": [{"text", "out"}], "speaker", "speed", "temperature", "seed", "quant", "model", "omni"}
Prints one JSON line per job: {"i", "duration", "secs"}.
"""
import importlib.util
import json
import os
import sys
import time

for _s in (sys.stdout, sys.stderr):
    try:
        _s.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

import ptts

cfg = json.load(open(sys.argv[1], encoding="utf-8"))

# Omni-call's pt normalizer (numbers, "17h30", "R$", and "..." which otherwise ends the clip early)
normalize = lambda t, lang: t
norm_py = os.path.join(cfg.get("omni") or "", "tts", "normalize.py")
if os.path.isfile(norm_py):
    try:
        spec = importlib.util.spec_from_file_location("omni_normalize", norm_py)
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        normalize = mod.normalize
    except Exception as e:
        print(f"phonon: Omni-call normalizer unavailable ({e}); using ptts' own", file=sys.stderr)

t0 = time.time()
lang = cfg.get("lang") or "pt"
tts = ptts.TTS(cfg.get("model") or "hf://gradium/phonon-40m-pt", lang=lang, quant=cfg.get("quant") or "q8")
print(f"phonon: model loaded in {time.time() - t0:.1f}s ({tts.device}, {tts.quant}, {tts.sample_rate} Hz)", file=sys.stderr)

voice = cfg.get("speaker") or "Davi"
if voice.lower().endswith(".safetensors"):  # a Gradium voice embedding file (e.g. cloned in Gradium studio)
    tts.add_voice("custom", voice)
    voice = "custom"

if cfg.get("clone"):  # clone from ~10 s of speech (wav) — only checkpoints with supports_voice_cloning
    if not tts.supports_voice_cloning:
        sys.exit("phonon: this checkpoint cannot clone from audio (supports_voice_cloning = False). "
                 "Use a cloned voice embedding instead: speaker: path/to/voice.safetensors")
    import wave
    import numpy as np
    with wave.open(cfg["clone"], "rb") as w:
        raw, sr, ch, sw = w.readframes(w.getnframes()), w.getframerate(), w.getnchannels(), w.getsampwidth()
    pcm = np.frombuffer(raw, dtype={2: np.int16, 4: np.int32}[sw]).astype(np.float32) / (2 ** (8 * sw - 1))
    pcm = pcm.reshape(-1, ch).mean(axis=1)
    want = tts.voice_prompt_sample_rate
    if sr != want:
        pcm = np.interp(np.linspace(0, len(pcm) - 1, int(len(pcm) * want / sr)), np.arange(len(pcm)), pcm).astype(np.float32)
    tts.clone_voice("clone", pcm)
    voice = "clone"

speed = float(cfg.get("speed") or 1)
if speed != 1:  # same mapping as Omni-call tts/phonon.py: ~0.90x .. ~1.23x is the usable range
    tts.set_conditions({"duration_delta": max(-0.5, min(0.5, -(speed - 1) * 1.7))})

kw = {k: cfg[k] for k in ("temperature", "seed") if cfg.get(k) is not None}
for i, job in enumerate(cfg["jobs"]):
    t = time.time()
    text = normalize(job["text"], "pt") if lang == "pt" else job["text"]   # other languages: ptts normalizes (lang=...)
    dur = tts.save(job["out"], text, voice=voice, **kw)
    print(json.dumps({"i": i, "duration": dur, "secs": round(time.time() - t, 2)}), flush=True)
