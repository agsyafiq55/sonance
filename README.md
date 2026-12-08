# Sonance

[![CI](https://github.com/agsyafiq55/sonance/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/agsyafiq55/sonance/actions/workflows/ci.yml)
[![Deployed on Vercel](https://img.shields.io/badge/deployed%20on-vercel-000000?logo=vercel&logoColor=white)](https://sonance-tau.vercel.app)
[![License: GPL-3.0](https://img.shields.io/github/license/agsyafiq55/sonance)](./LICENSE)
[![Last commit](https://img.shields.io/github/last-commit/agsyafiq55/sonance)](https://github.com/agsyafiq55/sonance/commits/main)
<br>
[![React 19](https://img.shields.io/badge/react-19-61dafb?logo=react&logoColor=white)](https://react.dev)
[![TypeScript 5.9](https://img.shields.io/badge/typescript-5.9-3178c6?logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![Vite 7](https://img.shields.io/badge/vite-7-646cff?logo=vite&logoColor=white)](https://vite.dev)

An open-source, mobile-first **guitar tuner** for the browser. Open it on your phone, tap
start, pluck a string: Sonance listens through the phone's microphone and shows the note, how
many cents off it is and which way to turn the peg. Standard tuning, A4 = 440 Hz.

**Live:** [sonance-tau.vercel.app](https://sonance-tau.vercel.app)

<table>
  <tr>
    <td><img src="./assets/screenshots/idle-light.png" alt="Sonance at rest: waiting for you to press start" width="180"></td>
    <td><img src="./assets/screenshots/flat-light.png" alt="Low E 20 cents flat: needle left of centre, hint says flat, tune up" width="180"></td>
    <td><img src="./assets/screenshots/in-tune-light.png" alt="A string in tune: the panel inverts, ±0.0 cents, 110.00 → 110.00 hz" width="180"></td>
    <td><img src="./assets/screenshots/sharp-dark.png" alt="Dark mode, A string 20 cents sharp: needle right of centre, hint says tune down" width="180"></td>
    <td><img src="./assets/screenshots/in-tune-dark.png" alt="Dark mode, G string in tune: the panel inverts to light" width="180"></td>
  </tr>
  <tr>
    <td align="center"><sub>ready</sub></td>
    <td align="center"><sub>low e, 20¢ flat</sub></td>
    <td align="center"><sub>a, in tune</sub></td>
    <td align="center"><sub>a, 20¢ sharp (dark)</sub></td>
    <td align="center"><sub>g, in tune (dark)</sub></td>
  </tr>
</table>

<sub>Real readings from the live site: synthetic guitar plucks played into Chromium's fake microphone, at a 390 × 844 phone viewport.</sub>

## Features

- **Auto string detection** across the six strings, with octave-error handling for phone mics
  that barely hear the low E fundamental.
- **Manual string lock**: tap `[e2]` … `[e4]` to tune toward one string only.
- **In tune at a glance**: within ±5 cents the whole panel inverts and says "in tune".
- **Cents readout and gauge** (±50¢) with flat/sharp hints: `« ♭ flat · tune up`,
  `tune down · sharp ♯ »`.
- **Mic meter** that shows the phone actually hears the guitar.
- **Clear errors** for a blocked microphone, a missing or busy device, or a non-https page,
  with the steps to fix them on iPhone and Android.
- **Static and private**: a few hundred kilobytes of HTML, CSS and JS. Audio is analysed on the
  device and never leaves it.

| String | Note | Frequency |
| ------ | ---- | --------- |
| 6th    | E2   | 82.41 Hz  |
| 5th    | A2   | 110.00 Hz |
| 4th    | D3   | 146.83 Hz |
| 3rd    | G3   | 196.00 Hz |
| 2nd    | B3   | 246.94 Hz |
| 1st    | E4   | 329.63 Hz |

## Tips for phones

- Hold the phone close to the guitar, near the sound hole or the 12th fret, mic towards the
  strings.
- Tune in a quiet room, and pluck one string at a time, then let it ring.
- If the low E jumps around or reads as another string, lock it with `[e2]`.
- iPhone: if nothing happens after allowing the microphone, tap the screen once.

How the detection works, with all the numbers: [HOW_IT_WORKS.md](./HOW_IT_WORKS.md).

## Development

Requires Node.js 22.12+ (see `.nvmrc`).

```bash
npm install
npm run dev              # http://localhost:5173
npm run dev -- --host    # also on your local network
```

Browsers only give the microphone to secure pages: `localhost` counts, but
`http://192.168.x.x:5173` on a phone does not. To try a change on a real phone, push a branch
and open its Vercel preview URL (https).

Add `?demo` to the URL for a fake tuner that needs no microphone (handy for UI work and
screenshots), or `?debug` for an overlay with the engine's raw numbers (detector Hz, clarity,
RMS, noise floor, AudioContext state, sample rate).

| Command | Description |
| ------- | ----------- |
| `npm run dev` | Dev server with HMR |
| `npm run build` | Type-check and build for production (`dist/`) |
| `npm run preview` | Serve the production build |
| `npm run lint` | ESLint |
| `npm test` | Unit and pipeline tests (Vitest) |
| `npm run fixtures` | Render the e2e audio fixtures to `tests/fixtures/*.wav` |
| `npm run test:e2e` | End-to-end tests (Playwright, Chromium) |

## Testing

```bash
npm test                              # Vitest: pitch, tracker, full pipeline on synthetic plucks
npx playwright install chromium       # once
npm run fixtures                      # once; also done automatically when missing
npm run test:e2e
```

The **unit tests** run the real analysis code (`src/lib/`) on synthesised plucks at 44.1 and
48 kHz: in-tune and detuned strings, weak fundamentals, noise, silence and the hold.

The **e2e tests** build the app, serve it with `vite preview` and drive it in Chromium at phone
sizes (Pixel 7, and an iPhone 14 viewport). Chromium plays a WAV fixture as a fake microphone,
so the whole pipeline runs: getUserMedia, Web Audio, pitch detection and the UI. They check each
string reads in tune, a low E at −20¢ reads flat, an A at +20¢ reads sharp, a weak-fundamental
low E in auto and locked mode, stop releasing the microphone, the error panels, `?demo`, no
sideways scrolling at 360 px, and WCAG 2 AA (axe) in light and dark. Screenshots land in
`test-results/screenshots/`. Only Chromium can feed a file to the microphone, so Safari and
Firefox are tested by hand.

## Deployment

Sonance is a static site on [Vercel](https://vercel.com), through the GitHub integration:
pushes to `main` deploy to production, and every pull request gets a preview URL.
`vercel.json` sets the build (`npm run build` → `dist/`), long-lived caching for the hashed
files in `/assets/`, and a `Permissions-Policy: microphone=(self)` header.

CI (GitHub Actions) runs lint, type check, unit tests, build and the e2e suite on every pull
request.

## Project structure

```
src/
  main.tsx                 Entry point
  App.tsx                  Layout, ?demo switch, screen-reader announcements
  components/              Header, tuner panel, cents gauge, string tabs, mic meter,
                           start button, error panel, status bar, debug overlay
  hooks/
    use-tuner.ts           Microphone, AudioContext, filters, analysis loop, errors
    use-demo-tuner.ts      Fake tuner for ?demo
  lib/
    pitch.ts               Level, adaptive noise gate, McLeod pitch detection (pitchy)
    tracker.ts             String matching, smoothing, hold, in-tune hysteresis
    types.ts               Tuning table and the TunerApi contract
  test/                    Signal synthesis, fixture specs, pipeline runner (for tests)
  styles/                  Fonts and global styles
scripts/gen-fixtures.ts    Renders the e2e WAV fixtures
tests/e2e/                 Playwright tests
```

## Contributing

1. Fork the repository and create a branch: `git checkout -b feat/your-feature`
2. Make your change, keeping it focused on one thing
3. Run `npm run lint && npm run build && npm test && npm run test:e2e`
4. Open a pull request

## License

General Public License (GPL)
