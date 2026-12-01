// cli/agents.mjs — answer, approvals, prompt.
import { list, answer } from "../agents/approvals.mjs";
import { rolePrompt, sizes, ROLES } from "../agents/prompt.mjs";

export const commands = {
  answer: {
    projectArg: true,
    help: `answer <p> <id> ok | "reject: why" | "<change note>"   answer a human-mode approval from a terminal`,
    run(pos) {
      const [p, id, ...t] = pos;
      if (!id) throw new Error(commands.answer.help);
      const a = answer(p, id, t.join(" "), "cli");
      console.log(`${a.id}: ${a.status}${a.note ? ` — ${a.note}` : ""}`);
    },
  },
  approvals: {
    projectArg: true,
    help: "approvals <p> [--all]   pending human-mode questions (all with --all)",
    run(pos, f) {
      const l = list(pos[0], { status: f.all ? null : "pending" });
      console.log(l.length ? l.map((a) => `${a.id} [${a.who}] ${a.status}${a.note ? ` (${a.note})` : ""}: ${a.message}${a.files?.length ? `\n    ${a.files.join("\n    ")}` : ""}`).join("\n") : "nothing pending");
    },
  },
  prompt: {
    projectArg: true,
    help: `prompt <p> <role>|--sizes   print the exact prompt an agent gets (roles: ${ROLES.join(", ")})`,
    run(pos, f) {
      if (f.sizes) return console.log(Object.entries(sizes(pos[0])).map(([r, n]) => `${r.padEnd(11)} ${String(n).padStart(6)} chars ~${Math.round(n / 4)} tokens`).join("\n"));
      console.log(rolePrompt(pos[1] ?? "director", pos[0]));
    },
  },
};
