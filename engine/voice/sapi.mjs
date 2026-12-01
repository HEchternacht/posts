// voice "sapi" — Windows built-in text-to-speech (offline, free, robotic). Proves the audio path end to end.
//   voice: sapi                                                   # voice picked from `language:` (en, pt, ...)
//   voice: {provider: sapi, name: "Microsoft Zira Desktop", rate: 1}   # rate -10..10
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { wavDuration } from "./index.mjs";

export default {
  name: "sapi",
  ext: "wav",
  async synth(jobs, cfg) {
    const jobFile = path.join(os.tmpdir(), `posts-sapi-${process.pid}.json`);
    fs.writeFileSync(jobFile, JSON.stringify(jobs), "utf8");
    const lang = String(cfg.language ?? "en").slice(0, 2).replace(/[^a-z]/gi, "");
    const name = String(cfg.name ?? "").replace(/'/g, "");
    const ps = [
      "$ErrorActionPreference = 'Stop'",
      "Add-Type -AssemblyName System.Speech",
      "$s = New-Object System.Speech.Synthesis.SpeechSynthesizer",
      name
        ? `$s.SelectVoice('${name}')`
        : `$v = $s.GetInstalledVoices() | ? { $_.VoiceInfo.Culture.TwoLetterISOLanguageName -eq '${lang}' } | select -First 1; if ($v) { $s.SelectVoice($v.VoiceInfo.Name) }`,
      `$s.Rate = ${Math.round(Number(cfg.rate ?? 0))}`,
      `foreach ($j in (Get-Content -Raw -Encoding UTF8 '${jobFile.replace(/'/g, "''")}' | ConvertFrom-Json)) { $s.SetOutputToWaveFile($j.out); $s.Speak($j.text) }`,
      "$s.SetOutputToNull()",
    ].join("\n");
    const r = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", ps], { encoding: "utf8" });
    fs.rmSync(jobFile, { force: true });
    if (r.status !== 0) throw new Error(`sapi failed: ${r.stderr || r.stdout}`);
    return jobs.map((j) => ({ duration: wavDuration(j.out) }));
  },
};
