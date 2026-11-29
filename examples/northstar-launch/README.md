# Northstar launch film (sample project)

A 10.2-second, three-scene launch film for **Northstar**, a fictional task-board app. It exists to show Scrubline working on a
real Hyperframes project; swap in your own brand, copy and footage.

| Scene | Time | What happens |
|---|---|---|
| `title` | 0–2.4 s | Star mark spins in, "MEET NORTHSTAR." flips in word by word on the beat |
| `features` | 2.4–7.2 s | "PLAN. SHIP. SHARE." one word per beat, then three feature cards and an insights chip |
| `outro` | 7.2–10.2 s | The star outline draws, wordmark and URL fade in |

- 100 BPM, one beat = 0.6 s. Beat map: `beats/northstar-beat.json`.
- `assets/audio/northstar-beat.mp3` is a synthesised sample track (generated with ffmpeg), free to reuse.
- `assets/icons/*.svg` are original sample icons. `assets/brand/tokens.css` holds the brand colours Scrubline's inspector picks up.
- Every animated element has a stable `id`; Scrubline builds its layers from them.

```bash
npm run check        # Hyperframes lint + runtime checks
npm run render       # bakes Scrubline edits (overrides.json) into dist/, then renders
```
