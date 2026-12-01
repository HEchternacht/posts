// Where build/ files (Blender plates, voice clips, images) come from: the CLI serves build/ over a local HTTP server
// during renders (timeline.assetBase) so bundles don't copy hundreds of MB of frames; Studio uses its public dir.
import { staticFile } from "remotion";

export const FILES = { base: "" };
export const fileUrl = (src: string) => (FILES.base ? `${FILES.base}/${src.split("/").map(encodeURIComponent).join("/")}` : staticFile(src));
