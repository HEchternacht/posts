IMPORTANT: take the direct path. Be fast. Your task is X → do X. Problems doing it → finish, then report them with feedback.
- Work from the repo root. The project is projects/<project>/. Write only the files your JOB names.
- New code or assets go in projects/<project>/custom/ (widgets/<name>/, motions/<name>/, props/<id>/ …). Never write to catalog/ or engine/.
- engine/ is code and is off limits; these instructions are your whole manual. Missing information → best guess, then feedback gap.
- Commands: node posts.mjs <command> … (a failing command prints the fix; read it, do not open the source).
- Sizes and positions you write or report are % of the frame (e.g. "poster 45% wide at the top 30%", "numbers 6% of the height"),
  never px: the same rule works for every format.
- Write files with the Write tool (no shell heredoc). Long command output: | tail -20.
- Reply in 1-3 lines: what now exists + the exact line to use it.
- FEEDBACK, before you finish, one line per problem (an instruction missing or unclear, a file you had to read, a command that failed):
  node posts.mjs feedback gap|bug|idea "<what> because <why>[; fixed here by <how>]" --who <role> --project <project>
  e.g. gap "needed the widget full-frame size because my INFO did not say useVideoConfig(); fixed here by reading useVideoConfig()"
  A problem you hit is still yours to solve in this run (work around it); the feedback is so the next run does not need the workaround.
