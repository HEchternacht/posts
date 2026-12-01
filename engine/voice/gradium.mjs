// voice "gradium" — Gradium TTS cloud API (same voices as the local phonon model, no GPU/CPU load, needs a key).
//   voice: {provider: gradium, speaker: Tainá}     speaker: a catalog voice name (any language: video/cli/voice/voices.json,
//                                                   https://studio.gradium.ai) or a Gradium voice_id (your cloned voices)
//     model_name   "default" (production) or e.g. "gradium-tts-beta-202611"
// Env: GRADIUM_API_KEY (in posts/.env), GRADIUM_API (default https://api.gradium.ai/api; eu./us. for data residency).
// No language parameter: the voice decides the language — the translated versions map voices per language (langs.mjs).
import fs from "node:fs";
import { wavDuration } from "./index.mjs";
import { findVoice, voicesOf } from "../stage/langs.mjs";
import { cfg as conf } from "../core/config.mjs";

const API = () => process.env.GRADIUM_API ?? conf("tts.gradium_api");

// the API streams WAV: RIFF/data sizes may be 0 or 0xFFFFFFFF — set the real ones
function fixWav(buf) {
  let off = 12;
  while (off + 8 <= buf.length) {
    const id = buf.toString("ascii", off, off + 4);
    if (id === "data") { buf.writeUInt32LE(buf.length - off - 8, off + 4); break; }
    off += 8 + buf.readUInt32LE(off + 4);
  }
  buf.writeUInt32LE(buf.length - 8, 4);
  return buf;
}
const PARALLEL = conf("tts.gradium_parallel");

function voiceId(speaker, lang) {
  if (!speaker) return voicesOf(lang)[0]?.id;
  if (/\.safetensors$/i.test(speaker) || !findVoice(speaker) && !/^[\w-]{16}$/.test(speaker))
    throw new Error(`gradium: "${speaker}" is not a Gradium voice. Custom .safetensors voices only work locally (provider: phonon); for the API clone the voice in https://studio.gradium.ai and use its voice_id`);
  return findVoice(speaker)?.id ?? speaker;
}

export default {
  name: "gradium",
  ext: "wav",
  async synth(jobs, cfg) {
    const key = process.env.GRADIUM_API_KEY;
    if (!key) throw new Error("gradium: set GRADIUM_API_KEY (posts/.env: GRADIUM_API_KEY=gsk_...)");
    const voice_id = voiceId(cfg.speaker, String(cfg.language ?? "pt").slice(0, 2));
    const one = async (j) => {
      for (let attempt = 1; ; attempt++) {
        const r = await fetch(`${API()}/speech/tts`, {
          method: "POST",
          headers: { "x-api-key": key, "Content-Type": "application/json" },
          body: JSON.stringify({ text: j.text, voice_id, output_format: "wav", only_audio: true, model_name: cfg.model_name ?? conf("tts.gradium_model") }),
        });
        if (r.ok) { fs.writeFileSync(j.out, fixWav(Buffer.from(await r.arrayBuffer()))); return { duration: wavDuration(j.out) }; }
        const msg = `gradium ${r.status}: ${(await r.text()).slice(0, 300)}`;
        if (attempt >= 3 || r.status < 500 && r.status !== 429) throw new Error(msg);
        await new Promise((ok) => setTimeout(ok, 1500 * attempt));
      }
    };
    const out = new Array(jobs.length);
    for (let i = 0; i < jobs.length; i += PARALLEL)
      (await Promise.all(jobs.slice(i, i + PARALLEL).map(one))).forEach((r, k) => (out[i + k] = r));
    return out;
  },
};
