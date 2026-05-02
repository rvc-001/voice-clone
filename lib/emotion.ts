export const MIN_DURATION_SECONDS = 5;
export const MAX_DURATION_SECONDS = 10;

export const EMOTIONS = ["happy", "sad", "angry", "neutral"] as const;

export type Emotion = (typeof EMOTIONS)[number];
export type PreferredModel = "cnn" | "wav2vec";
export type AppPhase =
  | "idle"
  | "recording"
  | "recorded"
  | "uploading"
  | "analyzing"
  | "result"
  | "error";

export type ModelPrediction = {
  emotion: Emotion;
  confidence: number;
};

export type AnalysisResponse = {
  final: {
    emotion: Emotion;
    confidence: number;
    uncertain: boolean;
  };
  comparison: {
    agreement: boolean;
    preferredModel: PreferredModel;
  };
  models: {
    cnn: ModelPrediction;
    wav2vec: ModelPrediction;
  };
  meta: {
    duration: number;
    warnings: string[];
    mode: "live" | "demo";
  };
};

export type HistoryEntry = {
  id: string;
  emotion: Emotion;
  confidence: number;
  agreement: boolean;
  duration: number;
  recordedAt: string;
};

export const EMOTION_TONE: Record<
  Emotion,
  { label: string; accent: string; glow: string }
> = {
  happy: {
    label: "Happy",
    accent: "#9e6f20",
    glow: "#f0d38d",
  },
  sad: {
    label: "Sad",
    accent: "#49657f",
    glow: "#a1bed8",
  },
  angry: {
    label: "Angry",
    accent: "#8f3e34",
    glow: "#d99087",
  },
  neutral: {
    label: "Neutral",
    accent: "#576057",
    glow: "#bdc6bc",
  },
};
