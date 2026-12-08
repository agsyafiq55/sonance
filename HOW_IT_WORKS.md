# How Sonance detects pitch

Sonance turns a phone microphone into a guitar tuner. This page follows the sound from the
microphone to the number on screen, with the actual values from the code. The engine lives in
three files:

| File | What it does |
| ---- | ------------ |
| `src/hooks/use-tuner.ts` | Microphone, `AudioContext`, filter graph, analysis loop, errors. |
| `src/lib/pitch.ts` | Per-frame analysis: level, adaptive noise gate, McLeod pitch detection. |
| `src/lib/tracker.ts` | Frame pitches to a stable reading: string choice, smoothing, hold, in-tune. |

`pitch.ts` and `tracker.ts` are pure TypeScript (no DOM, no Web Audio), so the Vitest suite runs
the same code on synthetic plucks that the browser runs on the microphone.

```
mic ─ getUserMedia (no AEC/NS/AGC) ─ highpass 60 Hz ─ lowpass 1200 Hz ─ AnalyserNode (4096)
                                                                            │  ~30 times a second
          reading ◀─ in-tune ◀─ median + EMA ◀─ string match ◀─ MPM pitch ◀─ noise gate
```

## 1. The microphone

`getUserMedia` is asked for one mono channel with the browser's voice processing switched off:

```ts
audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 }
```

Those three filters are built for calls. Noise suppression treats a sustained note as noise and
fades it out, automatic gain control pumps the level while the string decays, and the processing
chain cuts the low end where the low E fundamental (82.41 Hz) lives. A tuner wants the raw signal.

## 2. The AudioContext, and iOS

iOS Safari only lets an `AudioContext` run if it was created during a user gesture. So
`start()` runs synchronously inside the tap handler: it checks `window.isSecureContext`, creates
the context (`new AudioContext({ latencyHint: "interactive" })`, or `webkitAudioContext` on old
Safari) and calls `resume()` before anything is awaited. Only then does it ask for the
microphone. The engine is a plain class outside React for the same reason: no effect or state
update sits between the tap and the context.

After the permission prompt, `resume()` is awaited again, but raced against a 1.5 s timeout: if
the gesture expired while the prompt was up, iOS can leave the promise pending, and the tuner
should not hang on "starting". It then recovers in several ways:

- **Next tap.** Capture-phase `pointerdown` and `keydown` listeners call `resume()` if the
  context is not running, since any tap is a fresh gesture.
- **State changes.** iOS moves the context to `interrupted` (calls, Siri, other audio apps) or
  `suspended`; `onstatechange` tries to resume it.
- **Returning to the tab.** `visibilitychange` resumes the context and re-acquires the screen
  wake lock, which keeps the phone from sleeping while you tune and which browsers drop when the
  page is hidden.
- **Frozen input.** A context that is not `running` leaves the analyser holding stale samples, so
  the loop treats those frames as silence and the displayed reading expires normally.
- **Lost microphone.** If the track ends (unplugged, taken by another app), the session closes
  and the error panel says so.

Two more WebKit details: the graph ends in a muted `GainNode` connected to the destination,
because WebKit stops pulling a graph that reaches no output, and nodes are connected one call at
a time because older Safari's `connect()` returns `undefined`.

Stopping disconnects every node, stops the microphone tracks (the browser's recording
indicator goes off), closes the context and releases the wake lock.

## 3. The filter chain

```
source → highpass 60 Hz → lowpass 1200 Hz → AnalyserNode (fftSize 4096, no smoothing)
```

Both filters are Butterworth (Q = 0.707; Web Audio takes this Q in dB, so −3.01). The highpass
removes handling rumble and wind below the low E; the lowpass removes hiss and the high
partials that make the waveform harder to read, while keeping every open string's fundamental
(at most 329.63 Hz) and the low harmonics that a phone mic picks up best.

The analysis window is 4096 samples: about 85 ms at 48 kHz (93 ms at 44.1 kHz), about seven
periods of E2. That is enough for a stable low-E estimate without a sluggish display.

## 4. The analysis loop

A `requestAnimationFrame` loop reads the analyser roughly 30 times a second: frames arriving
sooner than 33.3 ms − 4 ms after the last analysis are skipped, so a 60 Hz display analyses on
every second frame despite timestamp jitter. Each analysis copies the latest 4096 samples with
`getFloatTimeDomainData` and passes them through `FrameAnalyzer.analyze` and then
`StringTracker.update`. The UI only re-renders when something visible changes (cents and Hz to
0.1, the meter to 2 % steps).

## 5. Level and the adaptive noise gate

Each frame's RMS is converted to dBFS. The mic meter maps −60 dBFS to empty and −10 dBFS to
full, linear in dB.

Pitch detection only runs when the frame passes a noise gate whose threshold follows the room:

| Parameter | Value |
| --------- | ----- |
| Starting noise floor | −60 dBFS |
| Floor limits | −75 dBFS (digital silence can't open the gate) to −35 dBFS (a loud room can't deafen it) |
| Gate opens at | floor + 9 dB |
| Gate closes at | floor + 5 dB (hysteresis, so a decaying note isn't chopped) |
| Floor falls | 25 % of the gap per frame, toward any quieter frame |
| Floor rises | at most 3 dB/s on frames without a confident pitch |
| Floor rises while a pitch is present | at most 0.25 dB/s |

The floor drops fast and climbs slowly. Minutes of playing barely move it, but a constant tonal
hum such as a fridge is eventually learned and gated out.

## 6. McLeod pitch method

Pitch comes from [pitchy](https://github.com/ianprime0509/pitchy), an implementation of the
McLeod Pitch Method (MPM; McLeod & Wyvill, *A Smarter Way to Find Pitch*, 2005).

MPM computes the **normalised square difference function** (NSDF) of the window: for each lag τ,
how similar the signal is to itself shifted by τ, scaled to −1…1. A periodic signal gives peaks
at its period and multiples of it. MPM finds the "key maxima" (the highest peak between each
pair of zero crossings), takes the first one that reaches k = 0.9 of the highest (the paper's
value, which favours the true period over its multiples), and refines its position with
parabolic interpolation for sub-sample accuracy. The frequency is `sampleRate / τ`.

The height of the chosen NSDF peak is the **clarity**: 1.0 for a perfectly periodic window,
lower for noise or a mixture of notes. A frame's pitch is accepted only if:

- the gate is open,
- clarity ≥ 0.9, and
- the frequency is between 70 and 700 Hz.

pitchy's own volume threshold is set to 0, since gating is done above.

Compared with the earlier YIN detector, MPM is more robust on low strings, where a phone mic
captures far more 2nd harmonic than fundamental. The detector can still jump an octave on a weak
fundamental, which the next stage handles.

## 7. Which string?

### Manual mode (`[e2]` … `[e4]`)

The target is the chosen string. The raw pitch is moved by whole octaves until it is within
±600 cents of that string (`foldToString`), so a detector octave error still reads correctly.
This is the escape hatch for anything auto mode gets wrong, for example a very weak low E.

### Auto mode

`resolveAutoString` tries, in order:

1. **Octave guard.** If a string is already locked and the pitch is within ±50 cents of twice
   (or half) the lock's current frequency, it is an octave jump on the same string: keep the
   lock and fold the pitch.
2. **Direct match.** If the pitch is within 150 cents of a string, take it as it is. No string
   is closer than 200 cents to an octave of another one (2 × E2 = 164.8 Hz is 200 cents above
   D3; 2 × A2 = 220 Hz is 200 below B3; 2 × D3 = 293.7 Hz is 200 below E4), so an in-tune or
   moderately detuned D3 or E4 is never mistaken for an octave error.
3. **Octave fallback.** Otherwise try f/2 first (MPM's usual mistake is reporting the 2nd
   harmonic), then 2f; use the string either one lands within 50 cents of. This turns 164.8 Hz
   into E2, 220 Hz into A2 and 293.7 Hz into D3 even with no prior lock.
4. **Nearest string**, unless it is more than 400 cents away, in which case the frame is
   ignored.

Then hysteresis: when a string is locked and a frame points to a different one, the frame still
counts for the lock unless the new string is more than 50 cents closer. The first lock needs 2
consecutive agreeing frames; switching away from a lock needs 4. On a switch, smoothing restarts
from the frames that confirmed it.

## 8. Smoothing

The frequencies attributed to the target string go through two stages:

1. **Median of the last 5** (about 170 ms), which removes single-frame outliers.
2. **Exponential moving average** of the median's cents, α = 0.3 per frame (the first value is
   taken as is).

If more than 250 ms pass without an accepted frame, smoothing restarts, because the next pluck
may follow a peg turn and should not be averaged with the old pitch. The displayed frequency is
the smoothed cents converted back to Hz.

## 9. Hold

When frames stop producing a pitch (the note decays below the gate or clarity drops), the last
reading stays on screen for 1.5 s. After that it clears, and the string lock is forgotten so the
next pluck is judged from scratch. Changing the mode resets everything.

## 10. In tune

A reading is **in tune** when |cents| ≤ 5, and stays in tune until |cents| > 7. The 2-cent band
stops the inverted panel from flickering when a string sits right at the edge. The flag is reset
with smoothing.

On screen, cents have one decimal and a real minus sign (`−12.3`, `+4.0`, `±0.0`). The gauge
spans ±50 cents; beyond that the needle pins to the end. Screen readers hear only the string and
in-tune changes through a polite live region, not every number.

## Known limits

- **Standard tuning only**, A4 = 440 Hz.
- **One string at a time.** A strummed chord has no single period, so clarity stays below 0.9
  and nothing is shown.
- **Range 70 to 700 Hz.** Fine for the open strings and the first frets; not for drop tunings
  below D2.
- **Badly detuned strings in auto mode.** A string more than about 150 cents off whose octave
  happens to land on another string (for example E4 a semitone and a half flat against a D3
  octave error) can be attributed to the wrong string. Lock the string manually.
- **Weak fundamentals.** With a very weak fundamental, MPM can be pulled a couple of cents sharp
  by the slightly inharmonic upper partials of a real (stiff) string, most of all in the first
  frames of a pluck, before those partials decay. The synthetic weak-fundamental fixture reads
  up to +2.8 cents at the attack and settles near +0.5 cents in the browser e2e tests.
- **Noise.** In a loud room the gate's floor climbs (to at most −35 dBFS) and quiet, decayed
  notes drop out sooner.
- **Browser coverage.** The e2e tests run the real pipeline in Chromium with a fake microphone.
  iOS Safari's gesture and interruption handling is written for, but only tested by hand.
