// TEMPLATE for a TTS provider. Copy to <name>.mjs, implement synth(), then in the script:  voice: <name>
// or  voice: {provider: <name>, voice_id: "...", model: "..."}   (every key is passed to synth as cfg, plus language).
//
// Contract: synth(jobs, cfg) gets [{text, out}] — write an audio file to each `out` (absolute path, extension = `ext`)
// and return [{duration, words?}] in the same order.
//   duration  seconds, MUST match the audio: the whole video (beats, pointing, mouth, subtitles) is timed from it.
//   words     optional [{text, start, end}] seconds — perfect karaoke subtitles; without it words are spread by length.
// Results are cached per line in build/audio/<hash>.json, so only new/changed lines are synthesized again.
// `text` is the spoken text: the say line with the script's `pronounce:` dictionary applied.
//
// Sketch for an HTTP TTS that returns audio + word timestamps:
//   const res = await fetch("https://api.example.com/tts", { method: "POST",
//     headers: { Authorization: `Bearer ${process.env.MY_TTS_KEY}`, "Content-Type": "application/json" },
//     body: JSON.stringify({ text, voice: cfg.voice_id }) });
//   const { audio_base64, words } = await res.json();
//   fs.writeFileSync(out, Buffer.from(audio_base64, "base64"));
//   results.push({ duration: words.at(-1).end + 0.15, words });
import fs from "node:fs";

export default {
  name: "template",
  ext: "mp3",
  async synth(jobs, cfg) {
    const results = [];
    for (const { text, out } of jobs) {
      throw new Error(`implement me: write audio for "${text}" to ${out}`);
    }
    return results;
  },
};
