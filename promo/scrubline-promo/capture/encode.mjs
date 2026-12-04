// Re-encode the studio clips from an earlier recording (recording.json in the capture work folder), without recording again.
import fs from "node:fs";
import path from "node:path";
import * as L from "./lib.mjs";
export const CLIPS = [
  { name: "studio-build", from: "build-0", to: "build-1", duration: 4.0 },
  { name: "studio-comment", from: "comment-0", to: "comment-1", duration: 4.0 },
  { name: "studio-versions", from: "versions-0", to: "versions-1", duration: 3.0 },
  { name: "studio-transform", from: "transform-0", to: "transform-1", duration: 2.0, tail: 0.4 },
  { name: "studio-keys", from: "keys-0", to: "keys-1", duration: 2.8, tail: 0.4 },
  { name: "studio-copy", from: "copy-0", to: "copy-1", duration: 1.9, tail: 0.4 },
  { name: "studio-assets", from: "assets-0", to: "assets-1", duration: 1.8 },
];
if (import.meta.url === `file://${process.argv[1]}`) {
  const WORK = path.join(process.env.SCRUBLINE_CAPTURE_TMP || "/tmp", "scrubline-capture");
  const r = JSON.parse(fs.readFileSync(path.join(WORK, "recording.json"), "utf8"));
  L.encode(r, path.join(L.HERE, "..", "assets", "video"), CLIPS);
}
