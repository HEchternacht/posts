// enhance.mjs — step 0 (new video): the AI expands what the human already wrote (theme + instructions) into a fuller brief,
// keeping every idea, number and constraint they gave. CLI `posts enhance "…"`, UI button "enhance" on New video.
import { run as claudeRun } from "../agents/claude.mjs";
import { cfg } from "../core/config.mjs";

export function enhancePrompt(d) {
  const ctx = [["language", d.lang], ["length (s)", d.seconds], ["format", d.format], ["style", d.style], ["tone", d.tone], ["audience", d.audience]]
    .filter(([, v]) => String(v ?? "").trim()).map(([k, v]) => `${k}: ${v}`).join(" · ");
  return `You help a person write the brief for a short video made by AI agents (3D low-poly actors, real photos and clips, animated
charts, voices, subtitles, sound effects). Expand the brief below into a fuller one the director can follow.

RULES:
- Keep EVERY idea, constraint, name, number and joke the person wrote, exactly (counts of actors / props / scenes, length, the
  punchline word for word). Never contradict or drop any of it.
- Add only what helps: the angle / premise, characters (who, look, voice feel), places, the beats in order (a hook in the first
  3 s, the ending), visual moments (photos, charts, props), sounds, tone notes.
- No invented facts or statistics: write "to research: <what>" instead.
- Write in the brief's own language${d.lang ? ` (${d.lang})` : ""}. Plain text, short labeled lines, at most ~180 words.
- Reply with the brief only: no intro, no comments, no markdown headings.
${ctx ? `\nVIDEO: ${ctx}\n` : ""}
BRIEF:
${String(d.theme).trim()}`;
}

/** → the expanded brief (text). Throws with the full error when the AI call fails. */
export async function enhance(d, { log = () => {} } = {}) {
  if (!String(d?.theme ?? "").trim()) throw new Error("enhance: write the theme first (what the video is about): enhance expands what is already there");
  const r = await claudeRun({ project: null, task: "enhance", role: "director", model: cfg("ai.model"), effort: "low", prompt: enhancePrompt(d), tools: ["Read"], hooks: false, view: "ui", log });
  const text = String(r.result ?? "").trim();
  if (!text) throw new Error("enhance: the AI returned nothing — try again");
  return text;
}
