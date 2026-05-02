import { EMOTIONS, MAX_DURATION_SECONDS, MIN_DURATION_SECONDS, type AnalysisResponse, type Emotion, type ModelPrediction } from "@/lib/emotion";

export { MAX_DURATION_SECONDS, MIN_DURATION_SECONDS };

export const MAX_AUDIO_BYTES = 8 * 1024 * 1024;
export const SUPPORTED_AUDIO_TYPES = new Set([
  "audio/webm",
  "audio/webm;codecs=opus",
  "audio/wav",
  "audio/x-wav",
  "audio/mpeg",
  "audio/mp4",
  "audio/ogg",
]);

type AnalyzeSpeechInput = {
  audio: File;
  duration: number;
};

export function getBackendApiUrl() {
  return process.env.BACKEND_API_URL || "http://127.0.0.1:7860/api/predict";
}

export async function analyzeSpeech({
  audio,
}: AnalyzeSpeechInput): Promise<AnalysisResponse> {
  const backendUrl = getBackendApiUrl();

  console.log("analyzeSpeech backendUrl", backendUrl, {
    audioType: audio.type,
    audioSize: audio.size,
  });

  try {
    const audioBuffer = await audio.arrayBuffer();
    const audioBase64 = Buffer.from(audioBuffer).toString("base64");

    const response = await fetch(backendUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        data: [audioBase64],
      }),
      cache: "no-store",
    });

    const responseText = await response.text();
    let payload: unknown;
    try {
      payload = responseText ? JSON.parse(responseText) : {};
    } catch {
      throw new Error(
        `Backend API returned non-JSON from ${backendUrl}: ${responseText.slice(0, 200)}`,
      );
    }

    const normalized = normalizeBackendResponse(payload);

    if (!response.ok) {
      const message = extractBackendError(payload);
      throw new Error(
        message ||
          `Backend API returned ${response.status}: ${response.statusText} from ${backendUrl}`,
      );
    }

    if (!normalized) {
      throw new Error("Backend returned an unexpected response format.");
    }

    return normalized;
  } catch (error) {
    console.error("Backend call failed:", error);
    if (error instanceof TypeError) {
      throw new Error(
        `Cannot reach voice backend at ${backendUrl}. From the project root, run "npm run dev:backend" in one terminal and "npm run dev" in another, then retry.`,
      );
    }

    throw new Error(
      error instanceof Error
        ? error.message
        : "Voice analysis backend is unavailable.",
    );
  }
}

function clamp(value: number) {
  return Math.min(0.99, Math.max(0.01, Number(value.toFixed(2))));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function normalizeBackendResponse(payload: unknown): AnalysisResponse | null {
  if (!isRecord(payload)) {
    return null;
  }

  const final = payload.final;
  const comparison = payload.comparison;
  const models = payload.models;
  const meta = payload.meta;

  if (
    !isRecord(final) ||
    !isRecord(comparison) ||
    !isRecord(models) ||
    !isRecord(meta)
  ) {
    return null;
  }

  const finalEmotion = normalizeEmotion(final.emotion);
  const cnn = normalizeModelPrediction(models.cnn);
  const wav2vec = normalizeModelPrediction(models.wav2vec);
  const preferredModel = normalizePreferredModel(
    comparison.preferredModel ?? comparison.preferred_model,
  );
  const duration = typeof meta.duration === "number" ? meta.duration : null;
  const warnings = Array.isArray(meta.warnings)
    ? meta.warnings.filter((warning): warning is string => typeof warning === "string")
    : [];
  const confidence =
    typeof final.confidence === "number" ? clamp(final.confidence) : null;
  const uncertain = typeof final.uncertain === "boolean" ? final.uncertain : null;
  const agreement =
    typeof comparison.agreement === "boolean" ? comparison.agreement : null;

  if (
    !finalEmotion ||
    !cnn ||
    !wav2vec ||
    !preferredModel ||
    duration === null ||
    confidence === null ||
    uncertain === null ||
    agreement === null
  ) {
    return null;
  }

  return {
    final: {
      emotion: finalEmotion,
      confidence,
      uncertain,
    },
    comparison: {
      agreement,
      preferredModel,
    },
    models: {
      cnn,
      wav2vec,
    },
    meta: {
      duration,
      warnings,
      mode: "live",
    },
  };
}

function normalizeModelPrediction(value: unknown): ModelPrediction | null {
  if (!isRecord(value)) {
    return null;
  }

  const emotion = normalizeEmotion(value.emotion);
  const confidence =
    typeof value.confidence === "number" ? clamp(value.confidence) : null;

  if (!emotion || confidence === null) {
    return null;
  }

  return {
    emotion,
    confidence,
  };
}

function normalizeEmotion(value: unknown): Emotion | null {
  if (typeof value !== "string") {
    return null;
  }

  return EMOTIONS.find((emotion) => emotion === value) ?? null;
}

function normalizePreferredModel(value: unknown): "cnn" | "wav2vec" | null {
  if (value === "cnn" || value === "wav2vec") {
    return value;
  }

  return null;
}

function extractBackendError(payload: unknown) {
  if (!isRecord(payload)) {
    return null;
  }

  return typeof payload.error === "string" ? payload.error : null;
}
