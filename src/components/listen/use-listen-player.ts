import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { XpResult } from "@/lib/types";
import { storageGet, storageSet } from "@/lib/storage";
import {
  HeardTracker,
  REPORT_EVERY_MS,
  SKIP_MS,
  SPEEDS,
  chapterStarts,
  countableEnd,
  listenStorageKeys,
  locate,
  pickResume,
  readStoredListen,
  sourceTotalMs,
  sourceVersion,
  type AudioSource,
  type Speed,
} from "@/lib/listen";

const RATE_KEY = "listen:rate";
/** The shown position goes to React state at most this often (the scrubber needs no more). */
const RENDER_EVERY_MS = 100;

/**
 * Local copy of position and heard time, tied to this exact audio (`?v=` changes on
 * regeneration). `synced`: the server acknowledged this position.
 */
type LocalState = { v: string; pos: number; heard: unknown; synced?: boolean };

/** The progress response, as far as the player reads it (lessons add `summaryRead`). */
export interface ListenReport {
  listenMs: number;
  award: XpResult | null;
  summaryRead?: boolean;
}

export function readLocalListen(source: AudioSource): LocalState | null {
  try {
    const s = JSON.parse(readStoredListen(storageGet, source.key) ?? "null") as LocalState | null;
    return s && s.v === sourceVersion(source) && typeof s.pos === "number" ? s : null;
  } catch {
    return null;
  }
}

/** Where the player would resume (server position unless a newer local one exists). For the lesson tile too. */
export function resumePosition(source: AudioSource) {
  return pickResume(source.resumeMs, readLocalListen(source), sourceTotalMs(source));
}

function readRate(): Speed {
  const r = Number(storageGet(RATE_KEY));
  return (SPEEDS as readonly number[]).includes(r) ? (r as Speed) : 1;
}

export interface ListenMeta {
  title: string;
  artist: string;
  album: string;
}

/**
 * Plays an audio source (a luisterles or a weekly episode; memoize `source`): its chapters
 * back-to-back on ONE <audio> element, with one timeline across chapters for the scrubber
 * and skips. One element on purpose: a phone with the screen off (or another app in front)
 * only lets the element that was already playing go on. Starting a second one there is
 * refused or held back until the app is opened again, which stopped playback at a chapter
 * end and later played two chapters at once. So a chapter end swaps `src` on the same
 * element, right inside the `ended` handler. A second, never-played element only
 * downloads the next chapter ahead (browser cache), so the swap is near-instant.
 *
 * - Resume: the server's `listenMs`, or the local copy when the server never got it.
 * - Progress: `POST source.progressUrl` every ~12 s while playing, on pause,
 *   chapter end and when leaving, with `heardMs` = media time actually played (replays
 *   count once). The response's `award` (once) goes to `onAward`.
 * - Media Session: lock-screen / headphone play, pause, seek and prev/next chapter.
 */
export function useListenPlayer(
  source: AudioSource,
  {
    meta,
    onAward,
    onProgress,
    awarded = false,
    onEnded,
  }: {
    meta: ListenMeta;
    onAward?: (award: XpResult, progress: ListenReport) => void;
    /** Every acknowledged report (e.g. to refresh a cached resume position). */
    onProgress?: (progress: ListenReport) => void;
    /** The award was already paid: never fire `onAward`. */
    awarded?: boolean;
    /** The last chapter finished playing. */
    onEnded?: () => void;
  },
) {
  const chapters = useMemo(() => source.chapters.map((c) => ({ ...c, url: source.chapterUrl(c.n) })), [source]);
  const count = chapters.length;
  const durations = useMemo(() => chapters.map((c) => c.durationMs), [chapters]);
  const starts = useMemo(() => chapterStarts(durations), [durations]);
  const total = useMemo(() => sourceTotalMs(source), [source]);
  const version = sourceVersion(source);

  // Initial values only: the player is keyed by version, so these are read once.
  const chaptersRef = useRef(chapters);
  chaptersRef.current = chapters;
  const [init] = useState(() => {
    const local = readLocalListen(source);
    const at = pickResume(source.resumeMs, local, total);
    return { local, at, first: locate(durations, at) };
  });

  const [index, setIndex] = useState(init.first.index);
  const [position, setPosition] = useState(init.at);
  const [playing, setPlaying] = useState(false);
  const [buffering, setBuffering] = useState(false);
  const [failed, setFailed] = useState(false);
  const [rate, setRateState] = useState<Speed>(readRate);

  // Mutable playback state that event handlers read without re-subscribing.
  const r = useRef({
    el: null as HTMLAudioElement | null,
    /** Only downloads the next chapter ahead; never plays. */
    warm: null as HTMLAudioElement | null,
    warmed: -1,
    index: init.first.index,
    /** Where the current chapter should start once its metadata is in (iOS may ignore an early seek). */
    pendingSeek: null as number | null,
    lastMedia: init.first.offsetMs,
    lastWall: 0,
    lastRender: 0,
    rate: readRate() as number,
    lastSent: { pos: -1, heard: -1 },
    tracker: new HeardTracker(durations, init.local?.heard),
    awardSeen: awarded,
    /** Played or sought at least once: only then is a position worth reporting. */
    touched: false,
  });
  const s = r.current;
  const onAwardRef = useRef(onAward);
  onAwardRef.current = onAward;
  const onProgressRef = useRef(onProgress);
  onProgressRef.current = onProgress;
  const onEndedRef = useRef(onEnded);
  onEndedRef.current = onEnded;
  const sourceRef = useRef(source);
  sourceRef.current = source;

  const absolute = useCallback(() => (starts[s.index] ?? 0) + (s.el ? s.el.currentTime * 1000 : 0), [s, starts]);

  const saveLocal = useCallback(
    (pos: number, synced = false) =>
      storageSet(listenStorageKeys(sourceRef.current.key)[0]!, JSON.stringify({ v: version, pos: Math.round(pos), heard: s.tracker.toJSON(), synced } satisfies LocalState)),
    [version, s],
  );

  /** Report the position and heard time (skipped when nothing changed). `leaving` uses keepalive. */
  const report = useCallback(
    (leaving = false) => {
      if (!s.touched) return;
      const pos = Math.round(Math.min(total, absolute()));
      const heard = Math.min(total, s.tracker.heardMs());
      if (pos === s.lastSent.pos && heard === s.lastSent.heard) return;
      saveLocal(pos);
      s.lastSent = { pos, heard };
      void fetch(sourceRef.current.progressUrl, {
        method: "POST",
        credentials: "include",
        keepalive: leaving,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ positionMs: pos, heardMs: heard }),
      })
        .then(async (res) => {
          if (!res.ok) throw new Error(String(res.status));
          const body = (await res.json()) as ListenReport;
          // Acknowledged: the server position is current again (unless a newer report went out).
          if (s.lastSent.pos === pos) saveLocal(pos, true);
          onProgressRef.current?.(body);
          if (body.award && !s.awardSeen) {
            s.awardSeen = true;
            onAwardRef.current?.(body.award, body);
          }
        })
        .catch(() => {
          // Offline or leaving: the next report (or the unsynced local copy) catches up.
          s.lastSent = { pos: -1, heard: -1 };
        });
    },
    [absolute, s, saveLocal, total],
  );

  /** Restart heard counting from the element's current time (after any jump or seek). */
  const resetTick = useCallback(
    (mediaMs: number) => {
      s.lastMedia = mediaMs;
      s.lastWall = performance.now();
    },
    [s],
  );

  /** Advance the heard tracker and (throttled) the shown position from the element. */
  const tick = useCallback(
    (force = false) => {
      const el = s.el;
      if (!el) return;
      const now = el.currentTime * 1000;
      const wall = performance.now();
      if (el.seeking || s.pendingSeek !== null) {
        resetTick(now);
      } else {
        if (!el.paused || el.ended) s.tracker.add(s.index, s.lastMedia, countableEnd(s.lastMedia, now, wall - s.lastWall, s.rate));
        s.lastMedia = now;
        s.lastWall = wall;
      }
      if (force || wall - s.lastRender >= RENDER_EVERY_MS) {
        s.lastRender = wall;
        setPosition((starts[s.index] ?? 0) + (s.pendingSeek ?? now));
      }
    },
    [resetTick, s, starts],
  );

  /** Start (or keep) the element playing. A play cut short by a chapter swap (AbortError) is not a failure. */
  const startPlayback = useCallback(
    (el: HTMLAudioElement) => {
      void el.play().catch((e: unknown) => {
        if (e instanceof DOMException && e.name === "AbortError") return;
        setPlaying(false);
        if (!(e instanceof DOMException && e.name === "NotAllowedError")) setFailed(true);
      });
    },
    [],
  );

  /** Download the chapter after the current one into the browser cache (once the current one is in). */
  const warmNext = useCallback(() => {
    const next = s.index + 1;
    if (!s.touched || !s.warm || next >= count || s.warmed === next) return;
    s.warmed = next;
    s.warm.src = chapters[next]!.url;
  }, [chapters, count, s]);

  /** Put chapter `i` in the element at `offsetMs` (playback state is the caller's). */
  const loadChapter = useCallback(
    (i: number, offsetMs: number) => {
      const el = s.el!;
      s.index = i;
      setIndex(i);
      el.preload = "auto";
      // A new src resets playbackRate to defaultPlaybackRate.
      el.defaultPlaybackRate = s.rate;
      el.src = chapters[i]!.url;
      el.playbackRate = s.rate;
      // Before metadata this is the "default playback start position"; loadedmetadata makes sure.
      el.currentTime = offsetMs / 1000;
      s.pendingSeek = offsetMs > 0 ? offsetMs : null;
      resetTick(offsetMs);
    },
    [chapters, resetTick, s],
  );

  /** Switch to chapter `i` at `offsetMs`; plays when `resume`. */
  const jump = useCallback(
    (i: number, offsetMs: number, resume: boolean) => {
      const el = s.el;
      if (!el) return;
      if (i !== s.index) loadChapter(i, offsetMs);
      else {
        el.currentTime = offsetMs / 1000;
        resetTick(offsetMs);
      }
      s.lastRender = performance.now();
      setPosition((starts[i] ?? 0) + offsetMs);
      if (resume) startPlayback(el);
    },
    [loadChapter, resetTick, s, startPlayback, starts],
  );

  const seekTo = useCallback(
    (ms: number) => {
      const el = s.el;
      if (!el) return;
      const { index: i, offsetMs } = locate(durations, Math.max(0, Math.min(total, ms)));
      s.touched = true;
      // While paused the position is reported on the next play/pause or when leaving.
      jump(i, offsetMs, !el.paused);
    },
    [durations, jump, s, total],
  );

  const play = useCallback(() => {
    const el = s.el;
    if (!el) return;
    setFailed(false);
    s.touched = true;
    if (el.error) {
      // After a load error: reload the chapter where it was.
      loadChapter(s.index, s.lastMedia);
    } else if (s.index === count - 1 && el.ended) {
      // Finished: start over.
      jump(0, 0, false);
    }
    resetTick(s.pendingSeek ?? el.currentTime * 1000);
    startPlayback(el);
    warmNext();
  }, [count, jump, loadChapter, resetTick, s, startPlayback, warmNext]);

  const pause = useCallback(() => s.el?.pause(), [s]);
  const toggle = useCallback(() => (s.el?.paused ? play() : pause()), [pause, play, s]);
  const skip = useCallback((delta: number) => seekTo(absolute() + delta), [absolute, seekTo]);
  const goChapter = useCallback((i: number) => seekTo(starts[Math.max(0, Math.min(count - 1, i))] ?? 0), [count, seekTo, starts]);
  const setRate = useCallback(
    (v: Speed) => {
      s.rate = v;
      if (s.el) {
        s.el.defaultPlaybackRate = v;
        s.el.playbackRate = v;
      }
      setRateState(v);
      storageSet(RATE_KEY, String(v));
    },
    [s],
  );

  const tickRef = useRef(tick);
  tickRef.current = tick;
  const reportRef = useRef(report);
  reportRef.current = report;
  const loadRef = useRef(loadChapter);
  loadRef.current = loadChapter;
  const startRef = useRef(startPlayback);
  startRef.current = startPlayback;
  const warmRef = useRef(warmNext);
  warmRef.current = warmNext;
  const resetTickRef = useRef(resetTick);
  resetTickRef.current = resetTick;

  // Build the element once per audio version (the player is keyed by it).
  useEffect(() => {
    const el = new Audio();
    const warm = new Audio();
    warm.preload = "auto";
    warm.muted = true;
    s.el = el;
    s.warm = warm;
    s.warmed = -1;
    loadRef.current(init.first.index, init.first.offsetMs);

    const on = <K extends keyof HTMLMediaElementEventMap>(type: K, fn: () => void) => {
      el.addEventListener(type, fn);
      return () => el.removeEventListener(type, fn);
    };
    const offs = [
      on("play", () => setPlaying(true)),
      on("playing", () => setBuffering(false)),
      on("waiting", () => setBuffering(true)),
      on("timeupdate", () => tickRef.current()),
      on("loadedmetadata", () => {
        const want = s.pendingSeek;
        s.pendingSeek = null;
        if (want !== null && Math.abs(el.currentTime * 1000 - want) > 250) el.currentTime = want / 1000;
        resetTickRef.current(el.currentTime * 1000);
      }),
      // The current chapter is in: fetch the next one ahead.
      on("canplaythrough", () => warmRef.current()),
      // A native seek (e.g. a browser control) is not playback: restart counting after it.
      on("seeked", () => resetTickRef.current(el.currentTime * 1000)),
      on("pause", () => {
        // A chapter that ends also fires "pause"; "ended" takes over from there.
        if (el.ended) return;
        setPlaying(false);
        tickRef.current(true);
        reportRef.current();
      }),
      on("ended", () => {
        tickRef.current(true);
        const next = s.index + 1;
        if (next < count) {
          reportRef.current();
          // Same element, synchronously in "ended": the only way a phone keeps going in the background.
          loadRef.current(next, 0);
          setPosition(starts[next] ?? 0);
          startRef.current(el);
        } else {
          setPlaying(false);
          setPosition(total);
          reportRef.current();
          onEndedRef.current?.();
        }
      }),
      on("error", () => {
        setPlaying(false);
        setBuffering(false);
        setFailed(true);
      }),
    ];
    return () => {
      // Leaving the view: last report before the element goes.
      if (s.touched) {
        tickRef.current(true);
        reportRef.current(true);
      }
      offs.forEach((off) => off());
      for (const a of [el, warm]) {
        a.pause();
        a.removeAttribute("src");
        a.load();
      }
      s.el = null;
      s.warm = null;
    };
    // Rebuilt only for new audio (the player is keyed by version anyway); a refetch with the
    // same urls must not restart playback.
  }, [version, init, s, total, count, starts]);

  // Smooth scrubber while visible (timeupdate alone is ~4 Hz; it keeps going when hidden).
  useEffect(() => {
    if (!playing) return;
    let id = requestAnimationFrame(function loop() {
      tick();
      id = requestAnimationFrame(loop);
    });
    return () => cancelAnimationFrame(id);
  }, [playing, tick]);

  // Throttled progress while playing, and once more when leaving the page or the view.
  useEffect(() => {
    if (!playing) return;
    const id = setInterval(() => report(), REPORT_EVERY_MS);
    return () => clearInterval(id);
  }, [playing, report]);
  useEffect(() => {
    const leave = () => report(true);
    const onVis = () => document.visibilityState === "hidden" && report(true);
    window.addEventListener("pagehide", leave);
    document.addEventListener("visibilitychange", onVis);
    return () => {
      window.removeEventListener("pagehide", leave);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [report]);

  // Media Session: metadata once, handlers bound to the latest controls.
  useEffect(() => {
    if (!("mediaSession" in navigator)) return;
    const ms = navigator.mediaSession;
    ms.metadata = new MediaMetadata({
      title: meta.title,
      artist: meta.artist,
      album: meta.album,
      artwork: [
        { src: "/brand/icon-192.png", sizes: "192x192", type: "image/png" },
        { src: "/brand/icon-512.png", sizes: "512x512", type: "image/png" },
      ],
    });
    return () => {
      ms.metadata = null;
      ms.playbackState = "none";
    };
  }, [meta.title, meta.artist, meta.album]);
  useEffect(() => {
    if (!("mediaSession" in navigator)) return;
    const ms = navigator.mediaSession;
    const handlers: [MediaSessionAction, MediaSessionActionHandler | null][] = [
      ["play", () => play()],
      ["pause", () => pause()],
      ["seekbackward", (d) => skip(-(d.seekOffset ? d.seekOffset * 1000 : SKIP_MS))],
      ["seekforward", (d) => skip(d.seekOffset ? d.seekOffset * 1000 : SKIP_MS)],
      ["seekto", (d) => d.seekTime !== undefined && seekTo(d.seekTime * 1000)],
      // No previous on the first chapter and no next on the last: the OS hides those buttons.
      ["previoustrack", index > 0 ? () => goChapter(absolute() - (starts[s.index] ?? 0) > 3000 ? s.index : s.index - 1) : null],
      ["nexttrack", index < count - 1 ? () => goChapter(s.index + 1) : null],
    ];
    for (const [action, fn] of handlers) {
      try {
        ms.setActionHandler(action, fn);
      } catch {
        // Unsupported action in this browser.
      }
    }
    return () => {
      for (const [action] of handlers) {
        try {
          ms.setActionHandler(action, null);
        } catch {
          // ignore
        }
      }
    };
  }, [absolute, count, goChapter, index, pause, play, s, seekTo, skip, starts]);
  useEffect(() => {
    if (!("mediaSession" in navigator)) return;
    navigator.mediaSession.playbackState = playing ? "playing" : "paused";
  }, [playing]);
  // Lock-screen position: on every state change and once a second at most while playing.
  const posSecond = Math.floor(position / 1000);
  useEffect(() => {
    if (!("mediaSession" in navigator) || !navigator.mediaSession.setPositionState || total <= 0) return;
    try {
      navigator.mediaSession.setPositionState({ duration: total / 1000, position: Math.min(total, absolute()) / 1000, playbackRate: rate });
    } catch {
      // Some browsers reject while metadata is loading.
    }
  }, [absolute, posSecond, rate, total, index, playing]);

  const controls = useMemo(() => ({ toggle, play, pause, skip, seekTo, goChapter, setRate }), [toggle, play, pause, skip, seekTo, goChapter, setRate]);

  return { chapters, starts, total, index, position, playing, buffering, failed, rate, controls };
}

export type ListenPlayer = ReturnType<typeof useListenPlayer>;
export type ListenControls = ListenPlayer["controls"];
