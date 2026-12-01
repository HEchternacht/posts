// cli/ui.mjs — ui [--port 4747]: the studio (dashboard, approvals, projects, dream, feedback, gallery, assets, settings)
import { serve } from "../server/server.mjs";

export const commands = {
  ui: {
    nolog: true,
    help: "ui [--port 4747]   the studio in the browser: every project, health, approvals, dream, feedback, gallery, assets, settings",
    async run(pos, f) {
      const port = Number(f.port ?? 4747);
      await serve({ port });
      console.log(`posts studio → http://localhost:${port}   (Ctrl+C to stop)`);
      await new Promise(() => {});
    },
  },
};
