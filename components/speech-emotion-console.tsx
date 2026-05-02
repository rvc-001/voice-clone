"use client";

import { useEffect, useMemo, useRef, useState, useTransition, type ChangeEvent } from "react";
import {
  EMOTION_TONE,
  MAX_DURATION_SECONDS,
  MIN_DURATION_SECONDS,
  type AnalysisResponse,
  type AppPhase,
  type HistoryEntry,
} from "@/lib/emotion";

const HISTORY_KEY = "emotion-console-history";
const MAX_HISTORY = 6;
const SAMPLE_COUNT = 96;
const MAX_REQUEST_LOGS = 8;
const UI_BUILD_MARKER = "frontend-debug-live";

type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

type SubmissionNotice = {
  kind: "info" | "success" | "error";
  title: string;
  message: string;
};

type RequestLogEntry = {
  id: string;
  level: "info" | "success" | "error";
  message: string;
  timestamp: string;
};

const phaseCopy: Record<AppPhase, string> = {
  idle: "Awaiting a validated speech sample.",
  recording: "Recording in progress. Maintain a steady voice for best results.",
  recorded: "Clip captured. Review the waveform or submit for analysis.",
  uploading: "Uploading audio to the analysis adapter.",
  analyzing: "Comparing CNN and wav2vec inference outputs.",
  result: "Analysis complete. Review confidence and model agreement.",
  error: "Intervention required before analysis can continue.",
};

export function SpeechEmotionConsole() {
  const [phase, setPhase] = useState<AppPhase>("idle");
  const [duration, setDuration] = useState(0);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [audioBlob, setAudioBlob] = useState<Blob | null>(null);
  const [waveform, setWaveform] = useState<number[]>([]);
  const [analysis, setAnalysis] = useState<AnalysisResponse | null>(null);
  const [history, setHistory] = useState<HistoryEntry[]>(() => {
    if (typeof window === "undefined") {
      return [];
    }

    try {
      const stored = window.localStorage.getItem(HISTORY_KEY);
      return stored ? (JSON.parse(stored) as HistoryEntry[]) : [];
    } catch (storageError) {
      console.error("Failed to restore history", storageError);
      return [];
    }
  });
  const [error, setError] = useState<string | null>(null);
  const [submissionNotice, setSubmissionNotice] =
    useState<SubmissionNotice | null>(null);
  const [requestLog, setRequestLog] = useState<RequestLogEntry[]>([]);
  const [installPrompt, setInstallPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [isStandalone, setIsStandalone] = useState(false);
  const [isPending, startTransition] = useTransition();

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const rafRef = useRef<number | null>(null);
  const timeoutRef = useRef<number | null>(null);
  const noticeTimeoutRef = useRef<number | null>(null);
  const startedAtRef = useRef<number | null>(null);
  const waveformRef = useRef<number[]>([]);

  useEffect(() => {
    const handleBeforeInstallPrompt = (event: Event) => {
      event.preventDefault();
      setInstallPrompt(event as BeforeInstallPromptEvent);
    };

    const mediaQuery = window.matchMedia("(display-mode: standalone)");
    const syncStandalone = () => setIsStandalone(mediaQuery.matches);

    syncStandalone();
    window.addEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
    mediaQuery.addEventListener("change", syncStandalone);

    return () => {
      window.removeEventListener(
        "beforeinstallprompt",
        handleBeforeInstallPrompt,
      );
      mediaQuery.removeEventListener("change", syncStandalone);
    };
  }, []);

  useEffect(() => {
    return () => {
      cleanupRecorder();
      if (audioUrl) {
        URL.revokeObjectURL(audioUrl);
      }
    };
  }, [audioUrl]);

  useEffect(() => {
    if (noticeTimeoutRef.current) {
      window.clearTimeout(noticeTimeoutRef.current);
      noticeTimeoutRef.current = null;
    }

    if (!submissionNotice || submissionNotice.kind === "info") {
      return;
    }

    noticeTimeoutRef.current = window.setTimeout(() => {
      setSubmissionNotice(null);
      noticeTimeoutRef.current = null;
    }, 5000);

    return () => {
      if (noticeTimeoutRef.current) {
        window.clearTimeout(noticeTimeoutRef.current);
        noticeTimeoutRef.current = null;
      }
    };
  }, [submissionNotice]);

  const canAnalyze =
    !!audioBlob &&
    duration >= MIN_DURATION_SECONDS &&
    duration <= MAX_DURATION_SECONDS &&
    phase !== "uploading" &&
    phase !== "analyzing" &&
    phase !== "recording";

  const emotionTone = analysis ? EMOTION_TONE[analysis.final.emotion] : null;
  const confidencePercent = analysis
    ? Math.round(analysis.final.confidence * 100)
    : 0;
  const waveformPath = useMemo(
    () => buildWavePath(waveform.length ? waveform : [0.08]),
    [waveform],
  );

  function appendRequestLog(
    level: RequestLogEntry["level"],
    message: string,
  ) {
    setRequestLog((currentLog) => [
      {
        id: crypto.randomUUID(),
        level,
        message,
        timestamp: new Date().toLocaleTimeString(),
      },
      ...currentLog,
    ].slice(0, MAX_REQUEST_LOGS));
  }

  function showNotice(notice: SubmissionNotice | null) {
    setSubmissionNotice(notice);
  }

  async function handleInstall() {
    if (!installPrompt) {
      return;
    }

    await installPrompt.prompt();
    await installPrompt.userChoice;
    setInstallPrompt(null);
  }

  async function startRecording() {
    try {
      cleanupRecorder();
      setError(null);
      setAnalysis(null);
      setDuration(0);
      setWaveform([]);
      setPhase("recording");

      if (audioUrl) {
        URL.revokeObjectURL(audioUrl);
        setAudioUrl(null);
      }

      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          channelCount: 1,
        },
      });

      const mimeType = getSupportedMimeType();
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);

      streamRef.current = stream;
      recorderRef.current = recorder;
      chunksRef.current = [];
      waveformRef.current = [];
      startedAtRef.current = performance.now();

      const audioContext = new AudioContext();
      const source = audioContext.createMediaStreamSource(stream);
      const analyser = audioContext.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      audioContextRef.current = audioContext;
      analyserRef.current = analyser;

      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) {
          chunksRef.current.push(event.data);
        }
      };

      recorder.onstop = () => {
        finalizeRecording();
      };

      recorder.start(250);
      captureWaveform();
      timeoutRef.current = window.setTimeout(() => {
        stopRecording();
      }, MAX_DURATION_SECONDS * 1000);
    } catch (recordError) {
      console.error("Recording failed", recordError);
      cleanupRecorder();
      setPhase("error");
      setError(
        "Microphone access was not granted. Please allow recording permission and try again.",
      );
    }
  }

  function stopRecording() {
    if (timeoutRef.current) {
      window.clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }

    const recorder = recorderRef.current;
    if (!recorder) {
      return;
    }

    if (recorder.state !== "inactive") {
      recorder.stop();
    }
  }

  function finalizeRecording() {
    const elapsedMs =
      startedAtRef.current === null
        ? 0
        : Math.max(performance.now() - startedAtRef.current, 0);
    const clipDuration = Number((elapsedMs / 1000).toFixed(1));
    const mimeType =
      chunksRef.current[0]?.type ||
      recorderRef.current?.mimeType ||
      "audio/webm";
    const blob = new Blob(chunksRef.current, { type: mimeType });

    cleanupRecorder(false);
    setAudioBlob(blob);
    setDuration(clipDuration);
    setWaveform(normalizeWaveform(waveformRef.current));

    if (audioUrl) {
      URL.revokeObjectURL(audioUrl);
    }

    const nextUrl = URL.createObjectURL(blob);
    setAudioUrl(nextUrl);

    if (clipDuration < MIN_DURATION_SECONDS) {
      setPhase("error");
      setError(
        `Recording too short. Please capture at least ${MIN_DURATION_SECONDS} seconds of speech.`,
      );
      return;
    }

    setPhase("recorded");
  }

  function captureWaveform() {
    const analyser = analyserRef.current;
    if (!analyser) {
      return;
    }

    const data = new Uint8Array(analyser.frequencyBinCount);

    const sample = () => {
      analyser.getByteTimeDomainData(data);
      let total = 0;
      for (let index = 0; index < data.length; index += 1) {
        total += Math.abs(data[index] - 128);
      }

      const normalized = Math.min(total / data.length / 40, 1);
      const next = [...waveformRef.current, normalized];
      waveformRef.current =
        next.length > SAMPLE_COUNT ? next.slice(next.length - SAMPLE_COUNT) : next;
      setWaveform(normalizeWaveform(waveformRef.current));

      if (recorderRef.current?.state === "recording") {
        const elapsed =
          startedAtRef.current === null
            ? 0
            : (performance.now() - startedAtRef.current) / 1000;
        setDuration(Number(Math.min(elapsed, MAX_DURATION_SECONDS).toFixed(1)));
        rafRef.current = window.requestAnimationFrame(sample);
      }
    };

    rafRef.current = window.requestAnimationFrame(sample);
  }

  async function submitAnalysis() {
    if (!audioBlob) {
      return;
    }

    setError(null);
    setPhase("uploading");
    showNotice({
      kind: "info",
      title: "Submitting sample",
      message: "Uploading your audio and waiting for analysis.",
    });
    appendRequestLog(
      "info",
      `Submission started for a ${duration.toFixed(1)}s clip.`,
    );

    try {
      let uploadBlob = audioBlob;
      if (!audioBlob.type.includes("wav")) {
        try {
          uploadBlob = await convertToWavBlob(audioBlob);
          appendRequestLog("info", "Audio converted to WAV before upload.");
        } catch (conversionError) {
          console.warn("WAV conversion failed, uploading original audio", conversionError);
          appendRequestLog(
            "info",
            "WAV conversion failed, continuing with original audio.",
          );
        }
      }

      const formData = new FormData();
      const fileName = uploadBlob.type === "audio/wav" ? "speech-sample.wav" : "speech-sample.webm";
      formData.append("audio", new File([uploadBlob], fileName, { type: uploadBlob.type }));
      formData.append("duration", duration.toString());

      setPhase("analyzing");
      const controller = new AbortController();
      const timeoutId = window.setTimeout(() => {
        controller.abort();
      }, 20000);

      const response = await fetch("/api/analyze", {
        method: "POST",
        body: formData,
        signal: controller.signal,
      });
      window.clearTimeout(timeoutId);

      const payload = (await response.json()) as
        | AnalysisResponse
        | { error?: string };

      if (!response.ok || !("final" in payload)) {
        const message =
          "error" in payload && typeof payload.error === "string"
            ? payload.error
            : "Analysis request failed.";
        throw new Error(message);
      }

      setAnalysis(payload);
      setPhase("result");
      showNotice({
        kind: "success",
        title: "Analysis complete",
        message: `Detected ${payload.final.emotion} with ${Math.round(payload.final.confidence * 100)}% confidence.`,
      });
      appendRequestLog(
        "success",
        `Analysis succeeded: ${payload.final.emotion} at ${Math.round(payload.final.confidence * 100)}% confidence.`,
      );

      startTransition(() => {
        setHistory((currentHistory) => {
          const nextHistory: HistoryEntry[] = [
            {
              id: crypto.randomUUID(),
              emotion: payload.final.emotion,
              confidence: payload.final.confidence,
              recordedAt: new Date().toISOString(),
              agreement: payload.comparison.agreement,
              duration: payload.meta.duration,
            },
            ...currentHistory,
          ].slice(0, MAX_HISTORY);

          window.localStorage.setItem(HISTORY_KEY, JSON.stringify(nextHistory));
          return nextHistory;
        });
      });
    } catch (analysisError) {
      console.error("Analysis failed", analysisError);
      setPhase("error");
      const message =
        analysisError instanceof DOMException && analysisError.name === "AbortError"
          ? "Analysis request timed out after 20 seconds. Restart the frontend dev server and try again."
          : analysisError instanceof Error
            ? analysisError.message
            : "Unexpected analysis error.";
      setError(message);
      showNotice({
        kind: "error",
        title: "Analysis failed",
        message,
      });
      appendRequestLog("error", `Analysis failed: ${message}`);
    }
  }

  async function convertToWavBlob(blob: Blob): Promise<Blob> {
    const AudioCtx =
      window.AudioContext ||
      (window as Window & { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    const audioContext = new AudioCtx();
    try {
      const arrayBuffer = await blob.arrayBuffer();
      const decoded = await audioContext.decodeAudioData(arrayBuffer);
      const wavData = encodeAudioBufferAsWav(decoded);
      return new Blob([wavData], { type: "audio/wav" });
    } finally {
      audioContext.close().catch(() => undefined);
    }
  }

  function encodeAudioBufferAsWav(audioBuffer: AudioBuffer): ArrayBuffer {
    const numChannels = 1;
    const sampleRate = audioBuffer.sampleRate;
    const numFrames = audioBuffer.length;
    const blockAlign = numChannels * 2;
    const byteRate = sampleRate * blockAlign;
    const dataSize = numFrames * blockAlign;
    const buffer = new ArrayBuffer(44 + dataSize);
    const view = new DataView(buffer);

    function writeString(offset: number, str: string) {
      for (let i = 0; i < str.length; i += 1) {
        view.setUint8(offset + i, str.charCodeAt(i));
      }
    }

    let offset = 0;
    writeString(offset, "RIFF");
    offset += 4;
    view.setUint32(offset, 36 + dataSize, true);
    offset += 4;
    writeString(offset, "WAVE");
    offset += 4;
    writeString(offset, "fmt ");
    offset += 4;
    view.setUint32(offset, 16, true);
    offset += 4;
    view.setUint16(offset, 1, true);
    offset += 2;
    view.setUint16(offset, numChannels, true);
    offset += 2;
    view.setUint32(offset, sampleRate, true);
    offset += 4;
    view.setUint32(offset, byteRate, true);
    offset += 4;
    view.setUint16(offset, blockAlign, true);
    offset += 2;
    view.setUint16(offset, 16, true);
    offset += 2;
    writeString(offset, "data");
    offset += 4;
    view.setUint32(offset, dataSize, true);
    offset += 4;

    const channelData = audioBuffer.numberOfChannels > 1
      ? audioBuffer.getChannelData(0).map((value, index) => 0.5 * (value + audioBuffer.getChannelData(1)[index]))
      : audioBuffer.getChannelData(0);

    let writeOffset = 44;
    for (let i = 0; i < numFrames; i += 1) {
      const sample = Math.max(-1, Math.min(1, channelData[i]));
      view.setInt16(writeOffset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
      writeOffset += 2;
    }

    return buffer;
  }

  function resetSession() {
    cleanupRecorder();
    setPhase("idle");
    setDuration(0);
    setWaveform([]);
    setAnalysis(null);
    setError(null);
    setSubmissionNotice(null);
    setAudioBlob(null);
    if (audioUrl) {
      URL.revokeObjectURL(audioUrl);
      setAudioUrl(null);
    }
  }

  async function importAudioFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) {
      return;
    }

    resetSession();
    setError(null);

    try {
      const measuredDuration = await measureAudioDuration(file);
      setAudioBlob(file);
      const nextUrl = URL.createObjectURL(file);
      setAudioUrl(nextUrl);
      setDuration(Number(measuredDuration.toFixed(1)));
      setWaveform(new Array(SAMPLE_COUNT).fill(0.18));

      if (
        measuredDuration < MIN_DURATION_SECONDS ||
        measuredDuration > MAX_DURATION_SECONDS
      ) {
        setPhase("error");
        setError(
          `Imported clip must be between ${MIN_DURATION_SECONDS} and ${MAX_DURATION_SECONDS} seconds.`,
        );
      } else {
        setPhase("recorded");
      }
    } catch (importError) {
      console.error("Audio import failed", importError);
      setPhase("error");
      setError(
        "The selected audio file could not be measured. Please import a supported clip or use the recorder.",
      );
    } finally {
      event.target.value = "";
    }
  }

  function cleanupRecorder(clearRecordedAudio = true) {
    if (rafRef.current) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }

    if (timeoutRef.current) {
      window.clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }

    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    recorderRef.current = null;
    analyserRef.current = null;

    audioContextRef.current?.close().catch(() => undefined);
    audioContextRef.current = null;
    startedAtRef.current = null;
    chunksRef.current = [];

    if (clearRecordedAudio) {
      setAudioBlob(null);
    }
  }

  return (
    <main className="px-4 py-5 md:px-8 md:py-8">
      {submissionNotice ? (
        <div className="pointer-events-none fixed right-4 top-4 z-50 w-[min(92vw,24rem)]">
          <div
            className={`rounded-[1.4rem] border px-4 py-4 shadow-[0_18px_50px_rgba(33,24,15,0.18)] backdrop-blur ${
              submissionNotice.kind === "success"
                ? "border-success/20 bg-[rgba(234,247,238,0.96)] text-success"
                : submissionNotice.kind === "error"
                  ? "border-danger/20 bg-[rgba(253,239,238,0.96)] text-danger"
                  : "border-[rgba(109,78,47,0.16)] bg-[rgba(255,250,242,0.97)] text-accent-strong"
            }`}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.22em]">
                  {submissionNotice.title}
                </p>
                <p className="mt-2 text-sm leading-6">
                  {submissionNotice.message}
                </p>
              </div>
              {submissionNotice.kind === "info" ? (
                <span className="mt-1 inline-flex h-2.5 w-2.5 rounded-full bg-current opacity-75 pulse-soft" />
              ) : null}
            </div>
          </div>
        </div>
      ) : null}
      <div className="mx-auto max-w-7xl">
        <section className="panel-strong rise-in overflow-hidden rounded-[2.2rem]">
          <div className="grid gap-8 p-5 md:p-8 xl:grid-cols-[1.25fr_0.95fr] xl:p-10">
            <div className="space-y-8">
              <header className="grid gap-6 md:grid-cols-[1fr_auto] md:items-start">
                <div className="space-y-4">
                  <p className="section-label text-xs text-muted">
                    Audio Speech Emotion Analysis
                  </p>
                  <div className="max-w-3xl">
                    <p className="inline-flex rounded-full border border-[rgba(55,43,31,0.12)] bg-white/78 px-3 py-1 text-[10px] font-semibold uppercase tracking-[0.24em] text-accent-strong">
                      Build {UI_BUILD_MARKER}
                    </p>
                    <h1 className="font-serif text-4xl leading-tight tracking-tight md:text-6xl">
                      Formal speech intelligence with comparative deep learning
                      review.
                    </h1>
                    <p className="mt-4 max-w-2xl text-base leading-8 text-muted md:text-lg">
                      Record a five to ten second utterance and review a
                      structured comparison between a CNN baseline and a wav2vec
                      transformer endpoint through a single professional
                      analysis console.
                    </p>
                  </div>
                </div>

                {!isStandalone && installPrompt ? (
                  <button
                    className="rounded-full border border-[rgba(55,43,31,0.16)] bg-white/80 px-5 py-3 text-xs font-semibold uppercase tracking-[0.22em] text-accent-strong transition hover:bg-white"
                    onClick={handleInstall}
                    type="button"
                  >
                    Install PWA
                  </button>
                ) : null}
              </header>

              <section className="grid gap-4 md:grid-cols-[minmax(0,1fr)_280px]">
                <div className="panel rounded-[1.8rem] p-5 md:p-6">
                  <div className="flex items-start justify-between gap-4">
                    <div>
                      <p className="section-label text-[11px] text-muted">
                        Capture Console
                      </p>
                      <h2 className="mt-2 text-2xl font-semibold tracking-tight">
                        Speech sample
                      </h2>
                    </div>
                    <div
                      className={`rounded-full border px-4 py-2 text-xs font-semibold uppercase tracking-[0.22em] ${
                        phase === "recording"
                          ? "border-accent/30 bg-accent/10 text-accent-strong pulse-soft"
                          : "border-[rgba(55,43,31,0.12)] bg-white/70 text-muted"
                      }`}
                    >
                      {phase}
                    </div>
                  </div>

                  <div className="mt-6 grid gap-4 md:grid-cols-[auto_auto_1fr]">
                    <button
                      className="rounded-full bg-accent px-5 py-3 text-sm font-semibold tracking-[0.18em] text-white uppercase transition hover:bg-accent-strong disabled:cursor-not-allowed disabled:bg-[rgba(109,78,47,0.38)]"
                      disabled={phase === "recording" || phase === "uploading" || phase === "analyzing"}
                      onClick={startRecording}
                      type="button"
                    >
                      Record
                    </button>
                    <button
                      className="rounded-full border border-[rgba(55,43,31,0.14)] bg-white/70 px-5 py-3 text-sm font-semibold tracking-[0.18em] text-accent-strong uppercase transition hover:bg-white disabled:cursor-not-allowed disabled:text-muted"
                      disabled={phase !== "recording"}
                      onClick={stopRecording}
                      type="button"
                    >
                      Stop
                    </button>
                    <label className="flex cursor-pointer items-center justify-center rounded-full border border-dashed border-[rgba(55,43,31,0.16)] px-5 py-3 text-center text-sm font-semibold tracking-[0.16em] text-muted uppercase transition hover:border-accent/40 hover:text-accent-strong">
                      Import clip
                      <input
                        accept="audio/*"
                        className="hidden"
                        onChange={importAudioFile}
                        type="file"
                      />
                    </label>
                  </div>

                  <div className="mt-6 rounded-[1.5rem] border border-[rgba(55,43,31,0.08)] bg-[linear-gradient(180deg,rgba(255,255,255,0.78),rgba(245,236,224,0.74))] p-4">
                    <div className="flex items-center justify-between text-sm text-muted">
                      <span>Waveform monitor</span>
                      <span>{duration.toFixed(1)}s</span>
                    </div>

                    <div className="mt-4 h-40 overflow-hidden rounded-[1.2rem] border border-[rgba(55,43,31,0.08)] bg-[#22180f] px-3 py-4">
                      <svg
                        aria-hidden="true"
                        className="h-full w-full"
                        preserveAspectRatio="none"
                        viewBox="0 0 100 100"
                      >
                        <defs>
                          <linearGradient
                            id="waveGradient"
                            x1="0%"
                            x2="100%"
                            y1="0%"
                            y2="0%"
                          >
                            <stop offset="0%" stopColor="#f5d3a3" />
                            <stop offset="50%" stopColor="#b48a58" />
                            <stop offset="100%" stopColor="#fff2df" />
                          </linearGradient>
                        </defs>
                        <path
                          d={waveformPath}
                          fill="none"
                          stroke="url(#waveGradient)"
                          strokeLinecap="round"
                          strokeWidth="1.8"
                        />
                      </svg>
                    </div>

                    <div className="mt-4 flex flex-wrap gap-3 text-xs text-muted">
                      <span className="rounded-full border border-[rgba(255,255,255,0.12)] bg-white/80 px-3 py-1">
                        Minimum {MIN_DURATION_SECONDS}s
                      </span>
                      <span className="rounded-full border border-[rgba(255,255,255,0.12)] bg-white/80 px-3 py-1">
                        Maximum {MAX_DURATION_SECONDS}s
                      </span>
                      <span className="rounded-full border border-[rgba(255,255,255,0.12)] bg-white/80 px-3 py-1">
                        One channel voice capture
                      </span>
                    </div>
                  </div>

                  {audioUrl ? (
                    <div className="mt-5">
                      <audio className="w-full" controls src={audioUrl} />
                    </div>
                  ) : null}
                </div>

                <aside className="panel rounded-[1.8rem] p-5 md:p-6">
                  <p className="section-label text-[11px] text-muted">
                    Session State
                  </p>
                  <h2 className="mt-2 text-2xl font-semibold tracking-tight">
                    Command status
                  </h2>
                  <p className="mt-4 text-sm leading-7 text-muted">
                    {phaseCopy[phase]}
                  </p>

                  <div className="mt-6 rounded-[1.3rem] border border-[rgba(55,43,31,0.1)] bg-white/70 p-4">
                    <p className="text-xs font-semibold uppercase tracking-[0.24em] text-muted">
                      Validation
                    </p>
                    <ul className="mt-3 space-y-3 text-sm text-foreground">
                      <li>Clip duration is measured before upload.</li>
                      <li>Server validates file type, size, and duration.</li>
                      <li>Heavy preprocessing remains outside the API route.</li>
                    </ul>
                  </div>

                  <button
                    className="mt-6 w-full rounded-full border border-[rgba(55,43,31,0.14)] bg-[rgba(255,250,242,0.94)] px-5 py-3 text-sm font-semibold uppercase tracking-[0.18em] text-accent-strong transition hover:bg-white"
                    onClick={submitAnalysis}
                    disabled={!canAnalyze}
                    type="button"
                  >
                    Submit for analysis
                  </button>

                  <button
                    className="mt-3 w-full rounded-full border border-transparent px-5 py-3 text-sm font-semibold uppercase tracking-[0.18em] text-muted transition hover:text-foreground"
                    onClick={resetSession}
                    type="button"
                  >
                    Reset session
                  </button>
                </aside>
              </section>

              <section className="panel scan rounded-[1.8rem] p-5 md:p-6">
                <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
                  <div>
                    <p className="section-label text-[11px] text-muted">
                      Analysis Result
                    </p>
                    <h2 className="mt-2 text-2xl font-semibold tracking-tight">
                      Final assessment
                    </h2>
                  </div>
                  <p className="max-w-xl text-sm leading-7 text-muted">
                    The final output reflects normalized model responses,
                    wav2vec priority during disagreement, and a confidence
                    threshold for uncertainty.
                  </p>
                </div>

                {analysis ? (
                  <div className="mt-6 grid gap-4 md:grid-cols-[1.15fr_0.85fr]">
                    <div className="rounded-[1.5rem] border border-[rgba(55,43,31,0.08)] bg-[linear-gradient(180deg,rgba(255,255,255,0.84),rgba(242,230,214,0.9))] p-5">
                      <p className="section-label text-[11px] text-muted">
                        Dominant Emotion
                      </p>
                      <div className="mt-3 flex flex-wrap items-end gap-4">
                        <h3
                          className="font-serif text-5xl tracking-tight md:text-6xl"
                          style={{ color: emotionTone?.accent }}
                        >
                          {emotionTone?.label}
                        </h3>
                        <span
                          className={`rounded-full px-3 py-2 text-xs font-semibold uppercase tracking-[0.22em] ${
                            analysis.final.uncertain
                              ? "bg-warning/12 text-warning"
                              : "bg-success/12 text-success"
                          }`}
                        >
                          {analysis.final.uncertain
                            ? "Uncertain"
                            : "Validated"}
                        </span>
                      </div>

                      <div className="mt-6">
                        <div className="flex items-center justify-between text-sm text-muted">
                          <span>Confidence</span>
                          <span>{confidencePercent}%</span>
                        </div>
                        <div className="mt-3 h-3 overflow-hidden rounded-full bg-[rgba(55,43,31,0.08)]">
                          <div
                            className="h-full rounded-full bg-[linear-gradient(90deg,#6d4e2f,#b48a58,#e8c48b)] transition-all duration-700"
                            style={{ width: `${confidencePercent}%` }}
                          />
                        </div>
                      </div>

                      <div className="mt-6 grid gap-3 md:grid-cols-3">
                        <MetricCard label="Agreement" value={analysis.comparison.agreement ? "Aligned" : "Divergent"} />
                        <MetricCard label="Preferred" value={analysis.comparison.preferredModel.toUpperCase()} />
                        <MetricCard label="Duration" value={`${analysis.meta.duration.toFixed(1)}s`} />
                      </div>
                    </div>

                    <div className="space-y-4">
                      <ModelCard
                        confidence={analysis.models.cnn.confidence}
                        emotion={analysis.models.cnn.emotion}
                        label="CNN Baseline"
                      />
                      <ModelCard
                        confidence={analysis.models.wav2vec.confidence}
                        emotion={analysis.models.wav2vec.emotion}
                        label="wav2vec Transformer"
                      />
                    </div>
                  </div>
                ) : (
                  <div className="mt-6 rounded-[1.5rem] border border-dashed border-[rgba(55,43,31,0.16)] bg-white/56 px-5 py-10 text-center">
                    <p className="font-serif text-3xl tracking-tight text-foreground">
                      No inference result yet.
                    </p>
                    <p className="mx-auto mt-3 max-w-xl text-sm leading-7 text-muted">
                      Capture a compliant speech sample, then initiate analysis
                      to populate the comparison panels and confidence
                      indicators.
                    </p>
                  </div>
                )}
              </section>
            </div>

            <div className="space-y-5">
              <section className="panel rounded-[1.8rem] p-5 md:p-6">
                <p className="section-label text-[11px] text-muted">
                  Comparison Logic
                </p>
                <h2 className="mt-2 text-2xl font-semibold tracking-tight">
                  Decision pathway
                </h2>
                <div className="mt-5 space-y-3 text-sm leading-7 text-muted">
                  <p>
                    Agreement between both models increases confidence in the
                    reported emotional state.
                  </p>
                  <p>
                    Disagreement defers to wav2vec because the transformer path
                    is the preferred temporal representation model.
                  </p>
                  <p>
                    Low confidence flags the result as uncertain even when both
                    models align.
                  </p>
                </div>
              </section>

              <section className="panel rounded-[1.8rem] p-5 md:p-6">
                <p className="section-label text-[11px] text-muted">
                  Environment
                </p>
                <h2 className="mt-2 text-2xl font-semibold tracking-tight">
                  Model adapter
                </h2>
                <div className="mt-5 grid gap-3 text-sm">
                  <StatusRow
                    label="CNN endpoint"
                    value={
                      analysis?.meta.mode === "demo"
                        ? "Demonstration fallback"
                        : "Configured externally"
                    }
                  />
                  <StatusRow
                    label="wav2vec endpoint"
                    value={
                      analysis?.meta.mode === "demo"
                        ? "Demonstration fallback"
                        : "Configured externally"
                    }
                  />
                  <StatusRow
                    label="PWA shell"
                    value="Installable, network-dependent inference"
                  />
                </div>
                {analysis?.meta.warnings.length ? (
                  <div className="mt-5 rounded-[1.2rem] bg-warning/10 px-4 py-4 text-sm leading-7 text-warning">
                    {analysis.meta.warnings.map((warning) => (
                      <p key={warning}>{warning}</p>
                    ))}
                  </div>
                ) : null}
                {error ? (
                  <div className="mt-5 rounded-[1.2rem] bg-danger/10 px-4 py-4 text-sm leading-7 text-danger">
                    {error}
                  </div>
                ) : null}
              </section>

              <section className="panel rounded-[1.8rem] p-5 md:p-6">
                <p className="section-label text-[11px] text-muted">
                  Request Log
                </p>
                <h2 className="mt-2 text-2xl font-semibold tracking-tight">
                  Submission events
                </h2>
                <div className="mt-5 space-y-3">
                  {requestLog.length ? (
                    requestLog.map((entry) => (
                      <div
                        className="rounded-[1.2rem] border border-[rgba(55,43,31,0.08)] bg-white/78 px-4 py-3"
                        key={entry.id}
                      >
                        <div className="flex items-center justify-between gap-4">
                          <span
                            className={`text-xs font-semibold uppercase tracking-[0.2em] ${
                              entry.level === "success"
                                ? "text-success"
                                : entry.level === "error"
                                  ? "text-danger"
                                  : "text-muted"
                            }`}
                          >
                            {entry.level}
                          </span>
                          <span className="text-xs text-muted">
                            {entry.timestamp}
                          </span>
                        </div>
                        <p className="mt-2 text-sm leading-6 text-foreground">
                          {entry.message}
                        </p>
                      </div>
                    ))
                  ) : (
                    <p className="rounded-[1.3rem] border border-dashed border-[rgba(55,43,31,0.14)] px-4 py-6 text-sm leading-7 text-muted">
                      Submission logs will appear here after you press
                      &quot;Submit for analysis&quot;.
                    </p>
                  )}
                </div>
              </section>

              <section className="panel rounded-[1.8rem] p-5 md:p-6">
                <p className="section-label text-[11px] text-muted">
                  Prediction History
                </p>
                <h2 className="mt-2 text-2xl font-semibold tracking-tight">
                  Recent sessions
                </h2>
                <div className="mt-5 space-y-3">
                  {history.length ? (
                    history.map((entry) => (
                      <div
                        className="rounded-[1.3rem] border border-[rgba(55,43,31,0.08)] bg-white/74 px-4 py-4"
                        key={entry.id}
                      >
                        <div className="flex items-center justify-between gap-4">
                          <span className="font-serif text-2xl capitalize tracking-tight">
                            {entry.emotion}
                          </span>
                          <span className="text-sm text-muted">
                            {Math.round(entry.confidence * 100)}%
                          </span>
                        </div>
                        <div className="mt-2 flex items-center justify-between text-xs uppercase tracking-[0.18em] text-muted">
                          <span>{entry.agreement ? "Agreement" : "Disagreement"}</span>
                          <span>{entry.duration.toFixed(1)}s</span>
                        </div>
                      </div>
                    ))
                  ) : (
                    <p className="rounded-[1.3rem] border border-dashed border-[rgba(55,43,31,0.14)] px-4 py-6 text-sm leading-7 text-muted">
                      Completed analyses will appear here and remain stored in
                      the current browser.
                    </p>
                  )}
                </div>
                {isPending ? (
                  <p className="mt-4 text-xs uppercase tracking-[0.18em] text-muted">
                    Updating local history
                  </p>
                ) : null}
              </section>
            </div>
          </div>
        </section>
      </div>
    </main>
  );
}

function MetricCard({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-[1.2rem] border border-[rgba(55,43,31,0.08)] bg-white/72 px-4 py-4">
      <p className="section-label text-[10px] text-muted">{label}</p>
      <p className="mt-2 text-base font-semibold tracking-tight text-foreground">
        {value}
      </p>
    </div>
  );
}

function ModelCard({
  label,
  emotion,
  confidence,
}: {
  label: string;
  emotion: AnalysisResponse["models"]["cnn"]["emotion"];
  confidence: number;
}) {
  const tone = EMOTION_TONE[emotion];

  return (
    <div className="rounded-[1.5rem] border border-[rgba(55,43,31,0.08)] bg-white/84 p-5">
      <p className="section-label text-[10px] text-muted">{label}</p>
      <div className="mt-3 flex items-end justify-between gap-4">
        <p className="font-serif text-4xl capitalize tracking-tight" style={{ color: tone.accent }}>
          {tone.label}
        </p>
        <p className="text-lg font-semibold text-foreground">
          {Math.round(confidence * 100)}%
        </p>
      </div>
      <div className="mt-4 h-2.5 overflow-hidden rounded-full bg-[rgba(55,43,31,0.08)]">
        <div
          className="h-full rounded-full transition-all duration-700"
          style={{
            width: `${Math.round(confidence * 100)}%`,
            background: `linear-gradient(90deg, ${tone.accent}, ${tone.glow})`,
          }}
        />
      </div>
    </div>
  );
}

function StatusRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-4 rounded-[1.2rem] border border-[rgba(55,43,31,0.08)] bg-white/74 px-4 py-3">
      <span className="text-sm text-muted">{label}</span>
      <span className="text-right text-sm font-semibold text-foreground">
        {value}
      </span>
    </div>
  );
}

function getSupportedMimeType() {
  const candidates = ["audio/webm;codecs=opus", "audio/mp4", "audio/webm"];
  return candidates.find((candidate) => MediaRecorder.isTypeSupported(candidate));
}

function normalizeWaveform(input: number[]) {
  if (!input.length) {
    return [];
  }

  const source =
    input.length >= SAMPLE_COUNT
      ? input
      : [
          ...new Array(Math.max(SAMPLE_COUNT - input.length, 0)).fill(0.04),
          ...input,
        ];

  return source.map((value) => Math.max(0.04, Math.min(value, 0.96)));
}

function buildWavePath(samples: number[]) {
  if (!samples.length) {
    return "M0,50 L100,50";
  }

  const points = samples.map((sample, index) => {
    const x = (index / Math.max(samples.length - 1, 1)) * 100;
    const y = 50 - sample * 34;
    return `${x},${y}`;
  });

  return `M${points.join(" L")}`;
}

function measureAudioDuration(file: File) {
  return new Promise<number>((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const audio = new Audio();

    const cleanup = () => {
      URL.revokeObjectURL(objectUrl);
      audio.removeAttribute("src");
      audio.load();
    };

    audio.preload = "metadata";
    audio.onloadedmetadata = () => {
      const measured = audio.duration;
      cleanup();

      if (Number.isFinite(measured) && measured > 0) {
        resolve(measured);
      } else {
        reject(new Error("Invalid duration"));
      }
    };

    audio.onerror = () => {
      cleanup();
      reject(new Error("Metadata load failed"));
    };

    audio.src = objectUrl;
  });
}
