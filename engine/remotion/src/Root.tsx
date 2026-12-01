import React from "react";
import { Composition, type CalculateMetadataFunction } from "remotion";
import { Post } from "./Post";
import { Sheet, sheetMetadata } from "./Sheet";
import type { PostProps, SheetProps, Timeline } from "./types";

// Props come from the posts CLI (build/timeline.json). The empty default only keeps Studio from crashing.
const empty: Timeline = {
  title: "", fps: 30, width: 1080, height: 1920, format: "portrait", frames: 30, theme: {}, scenes: [],
  audio: [], sfx: [], music: null, subtitles: { style: "none", cues: [] },
};

const postMetadata: CalculateMetadataFunction<PostProps> = ({ props }) => ({
  durationInFrames: Math.max(1, props.timeline.frames), fps: props.timeline.fps, width: props.timeline.width, height: props.timeline.height,
});

export const RemotionRoot: React.FC = () => (
  <>
    <Composition id="Post" component={Post} durationInFrames={30} fps={30} width={1080} height={1920}
      defaultProps={{ timeline: empty } satisfies PostProps} calculateMetadata={postMetadata} />
    <Composition id="Sheet" component={Sheet} durationInFrames={1} fps={30} width={1620} height={544}
      defaultProps={{ timeline: empty, tiles: [] } satisfies SheetProps} calculateMetadata={sheetMetadata} />
  </>
);
