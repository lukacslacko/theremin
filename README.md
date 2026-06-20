# 🎶 Virtual Theremin

**Play the air.** A browser-based [theremin](https://en.wikipedia.org/wiki/Theremin) you play with your hands in front of a webcam — no contact, just gesture, exactly like the real instrument it imitates.

👉 **Live page:** https://lukacslacko.github.io/theremin/

The theremin (invented by Lev Termen in 1920) is the rare instrument played without being touched: the performer moves their hands near two antennas, one for pitch and one for volume. This project recreates that experience virtually — your webcam watches your hands, and the page turns their motion into sound.

## How it works

- **Camera** — `getUserMedia` shows a mirrored, selfie-style view of you.
- **Hand tracking** — [MediaPipe Hands](https://developers.google.com/mediapipe) (loaded from a CDN, runs in your browser) finds up to two hands per frame.
- **Sound** — the [Web Audio API](https://developer.mozilla.org/docs/Web/API/Web_Audio_API) synthesizes a continuous tone with smoothed pitch/volume, an optional vibrato, and a gentle low-pass filter for warmth.
- **Overlay** — a glowing virtual theremin (a vertical pitch antenna + a horizontal volume loop) is drawn over the live video on a `<canvas>`.

### The mapping

| Hand | Antenna | Gesture | Effect |
|------|---------|---------|--------|
| Rightmost on screen | Vertical pitch antenna (right) | Move toward / away | Higher / lower pitch (A2–A6, exponential = musical) |
| Leftmost on screen | Horizontal volume loop (left) | Raise / lower | Louder / softer |

Lift both hands out of frame for silence. With one hand, you play pitch at a fixed comfortable volume.

## Privacy

Everything runs **client-side**. Your video never leaves your device — there is no server, no upload, no analytics. The only network requests are to a public CDN for the MediaPipe library and hand-tracking model.

## Running locally

The camera requires a secure context (`https://` **or** `localhost`). Serve the folder over http rather than opening `index.html` from disk:

```sh
# any static server works, e.g.:
python3 -m http.server 8000
# then open http://localhost:8000
```

## Tech

Plain HTML/CSS/JS — no build step, no framework, no bundler. That's deliberate: GitHub Pages serves these files directly.

- `index.html` — markup and controls
- `style.css` — the synth-wave look
- `app.js` — camera, hand tracking, audio graph, and overlay rendering

## License

[MIT](LICENSE) © 2026 lukacslacko
