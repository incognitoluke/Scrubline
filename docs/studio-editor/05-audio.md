# 05 · Audio

Status: steps 1–2 built (see §11) · Part of [Studio editor](README.md) · Phase 1 (preview fix) and 4

## 1. Why

| Today | Problem |
|---|---|
| The music's start is moved with *−1 beat / +1 beat* buttons; `offset` is clamped at 0 | Can't drag it, can't start the song later into the track (head trim), can't line a drop up with a cut by eye |
| Scene sounds (`<audio data-start>` in a scene) can't be moved or trimmed in the studio | Every timing fix to a sound effect or voice-over is a comment to Claude |
| Fades are two number fields; the fade shapes on the lane are display-only | No fade handles, no curve choice |
| No volume keyframes; the gain line shows only when selected and can't be dragged | No dips, swells or ducking |
| Scene sounds preview through `el.volume`, clamped to 0–1, with no fades (`applyGain`) | A +3 dB boost or a fade-in on a sound effect renders but isn't heard in the studio |
| Waveform: 600 mono peaks for the whole file, normalised | Unreadable when zoomed in; quiet files look loud |
| No meters, no audio while scrubbing, no split | — |

## 2. Decisions

1. **Every sound is a clip.** The music and every scene sound get the same clip behaviour: move, trim head and tail,
   fade handles, gain line with keys, split. The music remains the clock (beats, snapping).
2. **The studio plays sound through Web Audio**, one `MediaElementSource → GainNode` chain per lane plus a master bus, so
   what you hear follows the same gain, fades and keys the render applies.
3. **Volume keys are rendered by the bake**, not by Hyperframes: the bake writes a processed copy of the sound with the
   envelope applied (ffmpeg), next to the baked project, and points the `<audio>` at it. Hyperframes keeps reading the
   attributes it already supports (`data-start`, `data-duration`, `data-media-start`, `data-volume`, `data-fade-in`,
   `data-fade-out`).
4. **Ducking generates visible keys.** *Duck under voice-over* writes volume keys on the music around voice-over clips;
   they're ordinary keys the person can move. No hidden side-chain.

## 3. Anatomy (a lane)

```
 Music · northstar-beat.mp3   M S  🔒   −3.0 dB  ⋯
 ┃╱▁▂▃▅▇▅▃▂▁▂▃▅▇▅▃▂▁▂▃▅▇▅▃▂▁▂▃▅▇▅▃▂▁▂▃▅▇▅▃▂▁▂▃▅▇▅▃▂▁▂▃▅▇▅▃▂▁▂╲┃
 ┃    ◆━━━━━━━━━━━◆╲___________╱◆━━━━━━━━━━━━━━━━━━━━━━━━━━━━┃   ← gain line with volume keys (dB)
 ↑ head trim   ↑ fade-in handle (drag the corner)          fade-out handle ↑   tail trim ↑
```

- Waveform: drawn from multi-resolution peaks (per 10 ms, decoded once and cached per file as today in
  `sessionStorage`, moved to IndexedDB for size); absolute scale (not normalised), with a dB-scaled option in ⋯; stereo
  files draw two halves.
- Gain line: always visible on the selected lane, faint on others. Drag the line up/down to change the clip's gain;
  ⌘-click on it adds a key; drag keys; right-click a key for Linear / Hold / Ease.
- Fade handles: small squares at the clip's top corners; drag inward. Right-click: curve *Linear*, *Equal power*
  (default for music), *Logarithmic*.
- Lane height adjustable (drag the lane's bottom edge); waveform scales with it.

## 4. Gestures

| Gesture | Result |
|---|---|
| Drag the clip | Move (snaps to beats, cuts, markers, playhead; ⌘ inverts) |
| Drag an end | Trim head / tail; head trim moves the source in-point (`data-media-start`) |
| Alt-drag the clip | Duplicate the clip on the same lane (a second segment of the same file) |
| ⌘B | Split at the playhead into two clips |
| Delete | Remove the selected clip (a removed music clip is muted, not deleted from the file) |
| Double-click | Select the lane and open its properties |
| Drag a sound from Assets onto the timeline | Insert a new sound ([07]) |

The music lane still has *Snap the music to the cut* in ⋯: moves the nearest beat to the playhead.

## 5. Properties (right panel, sound selected)

| Section | Rows |
|---|---|
| Clip | Start, Source in, Length (timecode); *Speed* not offered for sound in v1 |
| Level | Volume (dB, keyframable ◆), Mute in the film, Pan (−100–100, keyframable; v2) |
| Fades | In, Out (seconds), Curve |
| Ducking (music only) | *Duck under voice-over* ☐ · amount (−6/−12/−18 dB) · ramp (0.25 s) · which lanes count as voice (defaults to `vo-*` and lanes marked Voice) |
| Beat map (music only) | BPM, first beat, *Tap tempo*, *Detect*; shows whether it came from the project's `beats/` file or a studio edit |

Meters: a stereo peak meter in the transport bar (master) and a thin one on each lane header while playing; a red
clip light that latches until clicked.

## 6. Data (`overrides.json`, `audio` bucket, by lane key as today)

```json
"audio": {
  "assets/audio/music.mp3": {
    "gainDb": -3, "muted": false,
    "clips": [
      { "at": 0.0, "from": 4.0, "dur": 6.2, "fadeIn": 0.5, "fadeOut": 0.8, "curve": "equal" },
      { "at": 7.0, "from": 22.0, "dur": 4.3, "fadeIn": 0.2, "fadeOut": 0.8 }
    ],
    "volume": [{ "t": 2.4, "v": 0 }, { "t": 2.6, "v": -12, "ease": "linear" }, { "t": 4.1, "v": -12 }, { "t": 4.3, "v": 0 }],
    "duck": { "amount": -12, "ramp": 0.25 },
    "grid": { "bpm": 100, "first": 0.12 }
  },
  "features:sfx-whoosh": { "clips": [{ "at": 1.1, "from": 0, "dur": 0.9 }], "gainDb": 2 }
}
```

- `clips` replaces `offset`/`fadeIn`/`fadeOut` when present; a missing `clips` means one clip, the file's own timing
  (old files keep working; the studio writes `clips` only once a clip is moved, trimmed or split).
- `at` is film seconds for the music, scene seconds for scene sounds (as `data-start` is in each file).
- `volume` keys are film/scene seconds, values in dB relative to `gainDb`.
- `duck` is the setting; the keys it generates are written into `volume` with `"src": "duck"` so a re-run replaces only
  those.
- `grid` affects snapping and beat stepping only; it never reaches the render.
- Merge: the `audio` bucket merges field by field per lane (extend `mergeProps` to it); `clips` and `volume` arrays merge
  as a whole.

## 7. Bake and render (`tools/overrides.py`, `tools/export.mjs`)

1. **Clips**: each clip becomes its own `<audio>` tag (the first keeps the original id; the others get `<id>--c2`, …)
   with `data-start = at`, `data-media-start = from`, `data-duration = dur`, `data-fade-in/out`. Today's `_audio()` sets
   attributes on one tag; it grows a clip loop. The music's cut at the film's end (`_scenes` → `music()`) applies to the
   last clip.
2. **Volume keys, ducking, curves other than linear**: the bake renders a processed copy into the baked tree
   (`dist/assets/audio/.scrubline/<hash>.m4a`) with ffmpeg: `volume=eval=frame:volume='<piecewise expression>'`
   (`afade=curve=qsin` for equal-power fades), and points the clip at it. The hash covers the source file and the
   envelope, so exports cache. ffmpeg is already required by the export (`missingTools`) and present in the GitHub
   workflow; the bake fails with a readable message if it's missing and keys exist.
3. Nothing is written to the repository: the processed copy lives only in the bake output.

## 8. Studio playback

- `ensureAudioGraph` builds a chain per lane: `MediaElementSource → clip gain (gainDb + keys + fades, scheduled with
  setValueAtTime / linearRampToValueAtTime on play, recomputed on seek) → lane mute/solo gain → master gain (studio
  volume) → AnalyserNode → destination`. Element `volume` stays at 1. This fixes the scene-sound preview mismatch and
  lifts the 0–1 clamp.
- Clips play their own element windows; a split clip uses two `<audio>` elements on the same file.
- Scrub audio: while dragging the playhead, play 80 ms grains at the scrub position (toggle in ⋯; off by default).
- Playback speed ([02] §4) sets `playbackRate` with `preservesPitch`.

## 9. Claude / MCP

- `scrubline_overrides` returns the new shape; `scrubline_set_override kind: "audio"` accepts `clips`, `volume`, `duck`,
  `grid`.
- `scrubline_project` lists every sound with its clips, as the studio shows them.
- *Make permanent*: Claude edits the `<audio>` tags (one per clip) and, for volume keys, either keeps a short
  `overrides.json` entry (the only way the render applies an envelope) or bakes a processed asset if the person asks.
  The server's `instructions` say so.

## 10. Edge states

| State | Shows |
|---|---|
| File can't be decoded | Lane message with Retry (as today), clip still movable from its known duration |
| Music shorter than the film | Lane ends; a hatched area after it; *Loop the music* in ⋯ (adds clips) |
| Clip moved before 0 or past the film | Clamped; head trim instead |
| No ffmpeg at export, keys present | Export stops at *bake* with: *Volume keyframes need ffmpeg to render* + install hint |
| Hosted studio | Same UI; the envelope is applied by the workflow's bake |

## 11. Build order

1. Web Audio chain per lane; fades and gain heard correctly; meters. (**Phase 1**: fixes the mismatch.)
2. Move and trim clips (music and scene sounds); `clips` data; bake `_audio` clip loop.
3. Fade handles and curves; gain line and volume keys; bake envelope via ffmpeg.
4. Split, duplicate, delete; ducking; beat grid edit; scrub audio; multi-resolution waveform.

### Built (steps 1–2, and the gain line from step 3)

- **Playback** (`public/app.js`, audio section): `ensureAudioGraph` makes a master gain (studio volume) with a stereo
  analyser; `laneNode` gives each lane's element `MediaElementSource → clip gain → lane gain (M / S) → analyser → master`,
  made once per element. `applyGain` sets the clip gain to the tag's `data-volume` × `gainDb` × the clip's fades
  (`laneLevel`), ramped 0.1 s ahead while playing; elements stay at volume 1 (clamped `el.volume` only without Web Audio).
  `syncAudio` (from `seek`) plays, pauses and places every lane, music included, from its clips; `loop` takes the clock
  from the music's current clip. Peak meters: `#scrubline-meter` in the transport (two channels, a red light that latches
  at 0 dBFS until clicked) and a thin one under each lane's label while playing (`drawMeters`).
- **Clips**: `laneClips` (overrides `clips`, else the tag's timing with the old `offset` and fades), `filmClips` (film
  time, cut at the file's end and the lane's end), `setClips` (writes `clips`, drops `offset`/`fadeIn`/`fadeOut`). On the
  timeline each clip is its own block: drag to move (snaps to the playhead, film ends, cuts and, for scene sounds, beats;
  Alt/⌘ free), its ends trim head (moves `from`) and tail, the squares on its top corners drag the fades, and the dashed
  gain line drags the lane's `gainDb` (2 px a dB). The panel has a Clip section (Start, Source in, Length); fades and
  ±1 beat edit the clips once they exist. `applyBeats` maps the beat map through the music's clips.
- **Bake** (`tools/overrides.py` `_audio`): one `<audio>` per clip (`<id>--c2`, …) with `data-start`, `data-media-start`,
  `data-duration`, `data-fade-in/out`; the music cut in `_scenes` shortens the clip that crosses the film's end and drops
  later clips. Muted now writes `data-volume="0"` (it wrote an empty value).
- **Broker** validates `clips` (`at`, `from`, `dur`, `fadeIn`, `fadeOut`, `curve`); **MCP** `kind: "audio"` documents and
  checks `clips`; **merge**: `audio` merges field by field per lane (`mergeProps`), `clips` as a whole.
- Not yet: fade curves other than linear, volume keys and the ffmpeg envelope, split/duplicate/delete, ducking, beat-grid
  edits, scrub audio, multi-resolution waveforms, lane height. A lane plays its clips on one element (it's re-placed when
  the next clip starts), not one element per clip.

## 12. Tests

- `test:canvas`: drag the music, trim its head; expect `clips[0].from`; split with ⌘B; add a volume key.
- `test:render` (audio): render the sample with a split, a −12 dB dip and an equal-power fade; compare the rendered
  audio's RMS per 50 ms window with the studio's expected envelope (tolerance 0.5 dB); two renders identical.
- A studio check that a scene sound at +3 dB plays at gain 1.41 on its GainNode, not 1.0 on `el.volume`.
- `test:github`: two people edit gain and fades of the same lane → both kept.
