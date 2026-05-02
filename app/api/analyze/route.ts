import { NextResponse } from "next/server";
import {
  analyzeSpeech,
  getBackendApiUrl,
  MAX_AUDIO_BYTES,
  MAX_DURATION_SECONDS,
  MIN_DURATION_SECONDS,
  SUPPORTED_AUDIO_TYPES,
} from "@/lib/analysis";

export const runtime = "nodejs";

export async function GET() {
  const backendUrl = getBackendApiUrl();
  const healthUrl = new URL("/health", backendUrl).toString();

  try {
    const response = await fetch(healthUrl, {
      cache: "no-store",
      signal: AbortSignal.timeout(3000),
    });
    const text = await response.text();

    return NextResponse.json(
      {
        ok: response.ok,
        backendUrl,
        healthUrl,
        status: response.status,
        backend: text ? JSON.parse(text) : null,
      },
      { status: response.ok ? 200 : 502 },
    );
  } catch (error) {
    return NextResponse.json(
      {
        ok: false,
        backendUrl,
        healthUrl,
        error:
          error instanceof Error
            ? error.message
            : "Backend health check failed.",
      },
      { status: 502 },
    );
  }
}

export async function POST(request: Request) {
  try {
    const formData = await request.formData();
    const audio = formData.get("audio");
    const durationValue = formData.get("duration");

    if (!(audio instanceof File)) {
      return NextResponse.json(
        { error: "Audio file is required." },
        { status: 400 },
      );
    }

    if (!SUPPORTED_AUDIO_TYPES.has(audio.type)) {
      return NextResponse.json(
        {
          error:
            "Unsupported audio format. Use WebM, WAV, MPEG, MP4, or OGG audio.",
        },
        { status: 415 },
      );
    }

    if (audio.size > MAX_AUDIO_BYTES) {
      return NextResponse.json(
        { error: "Audio clip exceeds the 8 MB upload limit." },
        { status: 413 },
      );
    }

    const duration =
      typeof durationValue === "string" ? Number(durationValue) : NaN;

    if (!Number.isFinite(duration)) {
      return NextResponse.json(
        { error: "Clip duration metadata is missing or invalid." },
        { status: 400 },
      );
    }

    if (duration < MIN_DURATION_SECONDS || duration > MAX_DURATION_SECONDS) {
      return NextResponse.json(
        {
          error: `Audio duration must be between ${MIN_DURATION_SECONDS} and ${MAX_DURATION_SECONDS} seconds.`,
        },
        { status: 400 },
      );
    }

    console.log('POST /api/analyze received', {
      audioType: audio.type,
      audioSize: audio.size,
      duration,
    });

    const result = await analyzeSpeech({ audio, duration });

    console.log('POST /api/analyze result', {
      success: !('error' in result),
      finalEmotion: result.final?.emotion,
      finalConfidence: result.final?.confidence,
    });

    return NextResponse.json(result, {
      headers: {
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    console.error("Analysis route failed", error);

    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Unexpected analysis error.",
      },
      { status: 500 },
    );
  }
}
