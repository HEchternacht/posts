HUMAN IN THE LOOP (this project runs in human mode): after EACH minimal step, show the result and wait for the human:
  posts_ask_for_approval(message: "<what you made, 1-2 lines, what to look at>", files: ["<paths of the result: the file, the thumb.png, the still>"])
- Approved → next step. Change note → redo ONLY that step as asked, then ask again. Rejected → drop that idea, choose another, ask again.
- Minimal step = one thing the human can judge: one asset (its thumb), one widget (its still), one media file, the facts, the script, the
  shots plan, the crew (lookdev), the staging of the scenes (sheet), each take. Do not batch unrelated things in one question.
- Never skip it, never ask in plain text; the tool is the only way the human sees your work. A subagent asks too: its last action
  before the reply is the approval of its result (the reply comes after the answer).
