import { useCallback, useEffect, useRef, useState } from "react";
import { ANALYSIS, FrameAnalyzer, type FrameAnalysis } from "../lib/pitch";
import { StringTracker } from "../lib/tracker";
import type {
  TunerApi,
  TunerDebug,
  TunerError,
  TunerErrorKind,
  TunerMode,
  TunerReading,
  TunerStatus,
} from "../lib/types";

interface Snapshot {
  status: TunerStatus;
  error: TunerError | null;
  reading: TunerReading | null;
  level: number;
  sampleRate: number | null;
  debug: TunerDebug | null;
}

const IDLE: Snapshot = {
  status: "idle",
  error: null,
  reading: null,
  level: 0,
  sampleRate: null,
  debug: null,
};

const MESSAGES: Record<TunerErrorKind, string> = {
  insecure:
    "The microphone only works on a secure page. Open Sonance over https:// (or localhost).",
  unsupported:
    "This browser can't capture audio. Try a recent version of Safari, Chrome or Firefox.",
  denied:
    "Microphone access is blocked. Allow the microphone for this site in your browser or system settings, then try again.",
  "no-device": "No microphone was found. Connect one and try again.",
  busy: "The microphone is being used by another app or couldn't be started. Close other apps that use it and try again.",
  unknown: "Couldn't start the microphone.",
};

const TRACK_ENDED_MESSAGE =
  "The microphone stopped. It may have been disconnected or taken over by another app. Tap start to listen again.";

/** Web Audio takes lowpass/highpass Q in dB: -3.01 dB is a linear Q of 0.707 (Butterworth, no peak). */
const BUTTERWORTH_Q_DB = 20 * Math.log10(Math.SQRT1_2);
const FRAME_INTERVAL_MS = 1000 / ANALYSIS.rateHz;
const RESUME_TIMEOUT_MS = 1500;

function tunerError(kind: TunerErrorKind, message: string = MESSAGES[kind]): TunerError {
  return { kind, message };
}

function errorFromException(e: unknown): TunerError {
  const name =
    typeof e === "object" && e !== null && "name" in e && typeof e.name === "string" ? e.name : "";
  switch (name) {
    case "NotAllowedError":
    case "PermissionDeniedError":
    case "SecurityError":
      return tunerError("denied");
    case "NotFoundError":
    case "DevicesNotFoundError":
    case "OverconstrainedError":
      return tunerError("no-device");
    case "NotReadableError":
    case "TrackStartError":
    case "AbortError":
      return tunerError("busy");
    default: {
      const detail = e instanceof Error && e.message ? ` (${e.message})` : "";
      return tunerError("unknown", `${MESSAGES.unknown}${detail} Reload the page and try again.`);
    }
  }
}

const q = (value: number, step: number) => Math.round(value / step);
const qDb = (rms: number) => Math.round(rms > 0 ? 40 * Math.log10(rms) : -999); // 0.5 dB steps

function sameReading(a: TunerReading | null, b: TunerReading | null): boolean {
  if (a === b) return true;
  if (a === null || b === null) return false;
  return (
    a.target === b.target &&
    a.inTune === b.inTune &&
    q(a.cents, 0.1) === q(b.cents, 0.1) &&
    q(a.frequency, 0.1) === q(b.frequency, 0.1)
  );
}

function sameDebug(a: TunerDebug | null, b: TunerDebug | null): boolean {
  if (a === b) return true;
  if (a === null || b === null) return false;
  return (
    a.contextState === b.contextState &&
    (a.rawFrequency === null) === (b.rawFrequency === null) &&
    q(a.rawFrequency ?? 0, 0.1) === q(b.rawFrequency ?? 0, 0.1) &&
    q(a.clarity, 0.01) === q(b.clarity, 0.01) &&
    qDb(a.rms) === qDb(b.rms) &&
    qDb(a.noiseFloor) === qDb(b.noiseFloor)
  );
}

function sameSnapshot(a: Snapshot, b: Snapshot): boolean {
  return (
    a.status === b.status &&
    a.error === b.error &&
    a.sampleRate === b.sampleRate &&
    a.level === b.level &&
    sameReading(a.reading, b.reading) &&
    sameDebug(a.debug, b.debug)
  );
}

type AudioContextCtor = typeof AudioContext;

function audioContextCtor(): AudioContextCtor | undefined {
  // Property access, not a bare identifier: Safari < 14.1 only has the prefixed one.
  const g = globalThis as typeof globalThis & { webkitAudioContext?: AudioContextCtor };
  return g.AudioContext || g.webkitAudioContext;
}

interface Session {
  ctx: AudioContext;
  stream: MediaStream | null;
  nodes: AudioNode[];
  analyser: AnalyserNode | null;
  buffer: Float32Array<ArrayBuffer> | null;
  analyzer: FrameAnalyzer | null;
  tracker: StringTracker;
  raf: number;
  lastAnalysisAt: number;
  resuming: boolean;
  wakeLock: WakeLockSentinel | null;
  wakeLockPending: boolean;
  removeListeners: (() => void)[];
}

/**
 * Owns the microphone, the Web Audio graph and the analysis loop. Kept out of
 * React so `start()` runs synchronously inside the click/tap handler (iOS only
 * lets a user-gesture-created AudioContext start) and so StrictMode's double
 * mount simply creates and disposes one engine.
 */
class MicEngine {
  private session: Session | null = null;
  private snapshot: Snapshot = IDLE;
  private mode: TunerMode = "auto";
  private disposed = false;
  private readonly onChange: (s: Snapshot) => void;
  private readonly debug: boolean;

  constructor(onChange: (s: Snapshot) => void, debug: boolean) {
    this.onChange = onChange;
    this.debug = debug;
  }

  setMode(mode: TunerMode): void {
    this.mode = mode;
  }

  start(): void {
    if (this.disposed) return;
    const { status } = this.snapshot;
    if (status === "starting" || status === "listening") return;

    if (!window.isSecureContext) return this.fail(tunerError("insecure"));
    const Ctor = audioContextCtor();
    if (!navigator.mediaDevices?.getUserMedia || !Ctor) return this.fail(tunerError("unsupported"));

    // Created synchronously, before any await, so iOS counts it as user-initiated.
    let ctx: AudioContext;
    try {
      ctx = new Ctor({ latencyHint: "interactive" });
    } catch (e) {
      return this.fail(errorFromException(e));
    }
    ctx.resume().catch(() => {});

    const session: Session = {
      ctx,
      stream: null,
      nodes: [],
      analyser: null,
      buffer: null,
      analyzer: null,
      tracker: new StringTracker(),
      raf: 0,
      lastAnalysisAt: -Infinity,
      resuming: false,
      wakeLock: null,
      wakeLockPending: false,
      removeListeners: [],
    };
    this.session = session;
    this.publish({ ...IDLE, status: "starting" });
    void this.boot(session);
  }

  stop(): void {
    this.endSession();
    this.publish(IDLE);
  }

  dispose(): void {
    this.disposed = true;
    this.endSession();
  }

  private async boot(session: Session): Promise<void> {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          // The browser defaults are tuned for calls: they gate out sustained
          // tones and filter away the low E fundamental.
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
          channelCount: 1,
        },
        video: false,
      });
      if (this.session !== session) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      session.stream = stream;
      // On iOS resume() can stay pending if the gesture expired while the
      // permission prompt was up; don't hang in "starting" -- the unlock
      // listener below resumes on the next tap and the loop treats a
      // non-running context as silence.
      await Promise.race([
        session.ctx.resume().catch(() => {}),
        new Promise((resolve) => setTimeout(resolve, RESUME_TIMEOUT_MS)),
      ]);
      if (this.session !== session) return;

      this.buildGraph(session, stream);
      this.addLifecycleListeners(session, stream);
      this.tryResume(session);
      void this.acquireWakeLock(session);

      this.publish({ ...IDLE, status: "listening", sampleRate: session.ctx.sampleRate });
      session.raf = requestAnimationFrame(this.tick(session));
    } catch (e) {
      if (this.session !== session) return;
      this.endSession();
      this.publish({ ...IDLE, status: "error", error: errorFromException(e) });
    }
  }

  private buildGraph(session: Session, stream: MediaStream): void {
    const { ctx } = session;
    const source = ctx.createMediaStreamSource(stream);

    const highpass = ctx.createBiquadFilter();
    highpass.type = "highpass";
    highpass.frequency.value = ANALYSIS.highpassHz;
    highpass.Q.value = BUTTERWORTH_Q_DB;

    const lowpass = ctx.createBiquadFilter();
    lowpass.type = "lowpass";
    lowpass.frequency.value = ANALYSIS.lowpassHz;
    lowpass.Q.value = BUTTERWORTH_Q_DB;

    const analyser = ctx.createAnalyser();
    analyser.fftSize = ANALYSIS.windowSize;
    analyser.smoothingTimeConstant = 0;

    // Silent sink: WebKit stops pulling a graph that doesn't reach the destination.
    const mute = ctx.createGain();
    mute.gain.value = 0;

    // No chaining: older Safari's connect() returns undefined.
    source.connect(highpass);
    highpass.connect(lowpass);
    lowpass.connect(analyser);
    analyser.connect(mute);
    mute.connect(ctx.destination);

    session.nodes = [source, highpass, lowpass, analyser, mute];
    session.analyser = analyser;
    session.buffer = new Float32Array(analyser.fftSize);
    session.analyzer = new FrameAnalyzer(ctx.sampleRate, analyser.fftSize);
  }

  private addLifecycleListeners(session: Session, stream: MediaStream): void {
    const { ctx } = session;
    const on = (
      target: EventTarget,
      type: string,
      handler: () => void,
      options?: AddEventListenerOptions,
    ) => {
      target.addEventListener(type, handler, options);
      session.removeListeners.push(() => target.removeEventListener(type, handler, options));
    };

    // iOS moves the context to "interrupted" (calls, Siri, other audio apps)
    // or "suspended"; try to get it running again whenever that happens.
    ctx.onstatechange = () => {
      if (ctx.state === "suspended" || ctx.state === "interrupted") this.tryResume(session);
    };
    session.removeListeners.push(() => {
      ctx.onstatechange = null;
    });

    const track = stream.getAudioTracks()[0];
    if (track) {
      on(track, "ended", () => {
        if (this.session !== session) return;
        this.endSession();
        this.publish({ ...IDLE, status: "error", error: tunerError("busy", TRACK_ENDED_MESSAGE) });
      });
    }

    on(document, "visibilitychange", () => {
      if (document.visibilityState !== "visible") return;
      this.tryResume(session);
      void this.acquireWakeLock(session);
    });

    // If the context still isn't running (e.g. resume() was refused because
    // the gesture expired while the permission prompt was up), the next tap
    // anywhere counts as a fresh gesture.
    const unlock = () => {
      if (ctx.state !== "running") this.tryResume(session);
    };
    on(document, "pointerdown", unlock, { capture: true });
    on(document, "keydown", unlock, { capture: true });
  }

  private tryResume(session: Session): void {
    if (this.session !== session || session.resuming) return;
    if (document.visibilityState !== "visible") return;
    if (session.ctx.state === "running" || session.ctx.state === "closed") return;
    session.resuming = true;
    session.ctx
      .resume()
      .catch(() => {})
      .finally(() => {
        session.resuming = false;
      });
  }

  private async acquireWakeLock(session: Session): Promise<void> {
    if (!("wakeLock" in navigator) || session.wakeLock || session.wakeLockPending) return;
    if (document.visibilityState !== "visible") return;
    session.wakeLockPending = true;
    try {
      const sentinel = await navigator.wakeLock.request("screen");
      if (this.session !== session) {
        void sentinel.release().catch(() => {});
        return;
      }
      session.wakeLock = sentinel;
      // Browsers drop the lock when the page is hidden; visibilitychange re-acquires it.
      sentinel.addEventListener("release", () => {
        if (session.wakeLock === sentinel) session.wakeLock = null;
      });
    } catch {
      // Not allowed (battery saver, iframe, unsupported): the tuner works without it.
    } finally {
      session.wakeLockPending = false;
    }
  }

  private tick(session: Session): FrameRequestCallback {
    const loop: FrameRequestCallback = (now) => {
      if (this.session !== session) return;
      session.raf = requestAnimationFrame(loop);
      const dt = now - session.lastAnalysisAt;
      // rAF runs at 60-120 Hz; analyse at ~30 Hz. The slack keeps 60 Hz
      // displays on every second frame despite timestamp jitter.
      if (dt < FRAME_INTERVAL_MS - 4) return;
      session.lastAnalysisAt = now;
      this.analyse(session, now, Math.min(dt, 250));
    };
    return loop;
  }

  private analyse(session: Session, now: number, dtMs: number): void {
    const { ctx, analyser, buffer, analyzer, tracker } = session;
    if (!analyser || !buffer || !analyzer) return;

    // A suspended/interrupted context leaves the analyser frozen on stale
    // samples; treat it as silence so the hold expires instead.
    let frame: FrameAnalysis | null = null;
    if (ctx.state === "running") {
      analyser.getFloatTimeDomainData(buffer);
      frame = analyzer.analyze(buffer, dtMs);
    }
    const reading = tracker.update(frame?.pitch ?? null, frame?.clarity ?? 0, now, this.mode);

    this.publish({
      ...this.snapshot,
      reading,
      level: frame ? q(frame.level, 0.02) * 0.02 : 0,
      debug: this.debug
        ? {
            rawFrequency: frame?.rawPitch ?? null,
            clarity: frame?.clarity ?? 0,
            rms: frame?.rms ?? 0,
            noiseFloor: frame?.noiseFloor ?? 10 ** (analyzer.noiseFloorDb / 20),
            contextState: ctx.state,
          }
        : null,
    });
  }

  private endSession(): void {
    const session = this.session;
    if (!session) return;
    this.session = null;
    cancelAnimationFrame(session.raf);
    session.removeListeners.forEach((off) => off());
    session.removeListeners = [];
    for (const node of session.nodes) {
      try {
        node.disconnect();
      } catch {
        // Already disconnected.
      }
    }
    session.stream?.getTracks().forEach((t) => t.stop());
    if (session.ctx.state !== "closed") session.ctx.close().catch(() => {});
    void session.wakeLock?.release().catch(() => {});
    session.wakeLock = null;
  }

  private fail(error: TunerError): void {
    this.publish({ ...IDLE, status: "error", error });
  }

  private publish(next: Snapshot): void {
    if (sameSnapshot(this.snapshot, next)) return;
    this.snapshot = next;
    if (!this.disposed) this.onChange(next);
  }
}

function isDebugEnabled(): boolean {
  return typeof window !== "undefined" && new URLSearchParams(window.location.search).has("debug");
}

/** Microphone guitar tuner. See TunerApi in ../lib/types for the contract. */
export function useTuner(): TunerApi {
  const [snapshot, setSnapshot] = useState<Snapshot>(IDLE);
  const [mode, setMode] = useState<TunerMode>("auto");
  const [debug] = useState(isDebugEnabled);
  const engineRef = useRef<MicEngine | null>(null);

  useEffect(() => {
    const engine = new MicEngine(setSnapshot, debug);
    engineRef.current = engine;
    return () => {
      engine.dispose();
      if (engineRef.current === engine) engineRef.current = null;
    };
  }, [debug]);

  useEffect(() => {
    engineRef.current?.setMode(mode);
  }, [mode]);

  const start = useCallback(() => engineRef.current?.start(), []);
  const stop = useCallback(() => engineRef.current?.stop(), []);

  return {
    status: snapshot.status,
    error: snapshot.error,
    reading: snapshot.reading,
    level: snapshot.level,
    mode,
    setMode,
    sampleRate: snapshot.sampleRate,
    start,
    stop,
    debug: snapshot.debug,
  };
}
