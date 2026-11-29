// Test helper: give a copy of the sample project a second format, as the README describes under "More formats": a
// first-level folder with its own root index.html (here 9:16, 1080×1920) and its own compositions/. Its index.html
// refers to the shared assets one level up (the studio resolves those against the format's folder); the scenes' asset paths resolve against the project's root, as in the 16:9 format.
import fs from "node:fs";
import path from "node:path";

export function addVertical(project) {
  const v = path.join(project, "vertical");
  fs.mkdirSync(v, { recursive: true });
  const index = fs.readFileSync(path.join(project, "index.html"), "utf8")
    .replace(/(src|href)="assets\//g, '$1="../assets/')                 // the head's scripts and styles, and the audio
    .replace(/data-width="1920"/g, 'data-width="1080"').replace(/data-height="1080"/g, 'data-height="1920"');
  if (!/data-height="1920"/.test(index)) throw new Error("addVertical: the sample's index.html changed shape");
  fs.writeFileSync(path.join(v, "index.html"), index);
  fs.cpSync(path.join(project, "compositions"), path.join(v, "compositions"), { recursive: true });
  return v;
}
