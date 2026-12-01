// effects.mjs — the built-in special effects (visual fx) and the sound-effects library.
//
// Visual fx — one beat key, any scene:   fx: sparks      fx: [flash, sparks]      fx: { sparks: carro_a }
//                                        fx: { kind: glow, at: prof, color: "#8ecae6", sound: false }
//   set scenes: real 3D effects at a prop / spot / cast id / [x, y] (default: where the speaker stands)
//   other scenes (slides, boards, media): a 2D overlay at center | left | right | top | bottom | [x, y] (0..1)
//   every fx plays its matching sound (SOUND below) unless sound: false.
//
// Sound effects — catalog/sfx/<id>/<v>/ (item.yaml + the sound file; the generated ones by `node posts.mjs sfx build`), or a
// project's custom/sfx/<id>/ — resolved like every catalog item (project first, pinned version):
//   sfx: boom           sfx: { file: whoosh, volume: 0.3 }       (also a research.yaml id or a file path)
//   Like the music, sound effects dip while someone is talking (SFX_DUCK dB).
import { cfg } from "../core/config.mjs";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import YAML from "yaml";
import { bin } from "./research.mjs";
import { ids, resolve, catalogDir, catalogVersions } from "../catalog/catalog.mjs";

export const sfxVolume = () => cfg("audio.sfx_volume");   // posts.config.yaml audio:
export const sfxDuck = () => cfg("audio.sfx_duck");

export const FX = {
  sparks: "hot sparks fly out and fall (a hit, a short circuit, two things colliding)",
  flash: "a bright white pop of light (a camera flash, an idea, a reveal)",
  smoke: "grey puffs that rise and fade (something burns, a poof)",
  dust: "brown dust that spreads low on the ground (a landing, a crash, brakes)",
  glow: "a soft pulsing halo of light (energy, magic, the important thing)",
  confetti: "colored paper rains down (a celebration, a right answer)",
  explosion: "a nuclear-style blast: flash, fireball, mushroom cloud, shockwave (3D: set scenes; 2D: a big flash + ring)",
};
/** the sound each visual fx plays by default */
export const SOUND = { sparks: "sparks", flash: "flash", smoke: "poof", dust: "thud", glow: "shimmer", confetti: "pop", explosion: "boom" };

// id: [description, tags, ffmpeg lavfi graph (mono 44.1 kHz), seconds]
export const SFX = {
  whoosh: ["air swish: a fast move, a transition", "move transition swish", "anoisesrc=c=pink:a=0.9,bandpass=f=900:w=1.2,volume='sin(PI*t/0.55)':eval=frame", 0.55],
  pop: ["a short bubble pop: something appears", "appear pop bubble", "sine=f=900,asetrate=44100*1,volume='exp(-t*28)':eval=frame,afade=t=out:st=0.08:d=0.04", 0.12],
  ding: ["a bright bell: correct, a fact lands", "correct bell notification", "sine=f=1318,volume='0.8*exp(-t*4)':eval=frame", 1.2],
  boom: ["a deep explosion with a long rumble", "explosion blast bomb rumble", "anoisesrc=c=brown:a=1,lowpass=f=260,volume='2.6*exp(-t*1.4)':eval=frame", 3.5],
  thud: ["a dull heavy impact", "impact hit fall landing", "sine=f=70,volume='2*exp(-t*12)':eval=frame", 0.5],
  crash: ["metal crash: a car accident", "crash car metal impact", "anoisesrc=c=white:a=1,highpass=f=600,volume='1.4*exp(-t*5)':eval=frame", 1.2],
  sparks: ["electric crackle", "spark electric crackle short-circuit", "anoisesrc=c=white:a=1,highpass=f=2500,volume='if(lt(mod(t*37,1),0.25),1,0.05)*exp(-t*2.5)':eval=frame", 1.0],
  flash: ["a camera-flash zap", "flash camera zap", "sine=f=2400,volume='exp(-t*30)':eval=frame", 0.25],
  poof: ["a soft puff of air", "puff smoke poof disappear", "anoisesrc=c=pink:a=0.8,lowpass=f=1200,volume='sin(PI*t/0.4)*exp(-t*3)':eval=frame", 0.45],
  shimmer: ["a magic sparkle shimmer", "magic sparkle glow energy", "sine=f=1760,volume='0.5*(0.5+0.5*sin(2*PI*14*t))*sin(PI*t/1.4)':eval=frame", 1.4],
  zap: ["a laser / energy zap", "laser zap energy beam", "aevalsrc='0.6*sin(2*PI*(1800-1500*t/0.3)*t)':s=44100,afade=t=out:st=0.2:d=0.1", 0.3],
  riser: ["tension rising before a reveal", "tension rise suspense build", "aevalsrc='0.4*sin(2*PI*(200+600*t/2.5)*t)*t/2.5':s=44100", 2.5],
  horn: ["a car horn honk", "car horn honk traffic", "aevalsrc='0.35*(sgn(sin(2*PI*415*t))+sgn(sin(2*PI*523*t)))':s=44100,lowpass=f=2500,afade=t=out:st=0.5:d=0.1", 0.6],
  car_pass: ["a car rushing by", "car pass traffic road drive by", "anoisesrc=c=brown:a=1,lowpass=f=700,volume='1.6*exp(-pow((t-0.9)*3,2))':eval=frame", 1.8],
  click: ["a small UI click", "click tick button", "sine=f=3000,volume='exp(-t*120)':eval=frame", 0.05],
  applause: ["a short crowd applause", "applause clap celebration crowd", "anoisesrc=c=white:a=1,bandpass=f=2000:w=1.5,volume='(0.4+0.6*abs(sin(2*PI*9*t)))*sin(PI*t/2.5)':eval=frame", 2.5],
};

/** the sound file of an sfx id (project custom first, then the pinned catalog version), or null */
export function sfxFile(id) {
  const r = resolve("sfx", String(id), { pin: true });
  if (!r) return null;
  let y = {};
  try { y = YAML.parse(fs.readFileSync(r.file, "utf8")) ?? {}; } catch {}
  const f = path.join(r.dir, String(y.file ?? "sound.wav"));
  return fs.existsSync(f) ? f : null;
}
export const sfxIds = () => ids("sfx");

/** (re)generate the built-in sounds into the catalog: catalog/sfx/<id>/1/sound.wav + item.yaml */
export function buildSfx({ force = false } = {}) {
  const ff = bin("ffmpeg");
  const made = [];
  for (const [id, [desc, tags, graph, dur]] of Object.entries(SFX)) {
    const dir = catalogVersions("sfx", id).length ? catalogDir("sfx", id, catalogVersions("sfx", id).at(-1)) : catalogDir("sfx", id, 1);
    const out = path.join(dir, "sound.wav");
    if (fs.existsSync(out) && !force) continue;
    fs.mkdirSync(dir, { recursive: true });
    const r = spawnSync(ff, ["-y", "-loglevel", "error", "-f", "lavfi", "-i", graph, "-t", String(dur), "-ac", "1", "-ar", "44100",
      "-af", "alimiter=limit=0.9,afade=t=out:st=" + Math.max(0, dur - 0.05) + ":d=0.05", out], { encoding: "utf8" });
    if (r.status !== 0) throw new Error(`sfx ${id}: ${r.stderr || r.error}`);
    // same loudness for all: mean -20 dB, peaks limited
    const m = /mean_volume: (-?[\d.]+) dB/.exec(spawnSync(ff, ["-i", out, "-af", "volumedetect", "-f", "null", "-"], { encoding: "utf8" }).stderr ?? "");
    if (m) {
      const tmp = out.replace(/\.wav$/, ".tmp.wav");
      spawnSync(ff, ["-y", "-loglevel", "error", "-i", out, "-af", `volume=${(-20 - Number(m[1])).toFixed(1)}dB,alimiter=limit=0.89`, tmp]);
      if (fs.existsSync(tmp)) fs.renameSync(tmp, out);
    }
    fs.writeFileSync(path.join(dir, "item.yaml"), YAML.stringify({ name: id, description: desc, tags: tags.split(/\s+/), file: "sound.wav", seconds: dur, generated: true, license: "generated (ffmpeg lavfi), free" }));
    made.push(id);
  }
  return made;
}
