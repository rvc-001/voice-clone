import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Vocal Emotion Analysis Console",
    short_name: "Emotion Console",
    description:
      "Installable speech emotion analysis console comparing CNN and wav2vec outputs.",
    start_url: "/",
    display: "standalone",
    background_color: "#f4efe7",
    theme_color: "#b48a58",
    icons: [
      {
        src: "/icon.svg",
        sizes: "any",
        type: "image/svg+xml",
      },
      {
        src: "/icon-maskable.svg",
        sizes: "any",
        type: "image/svg+xml",
        purpose: "maskable",
      },
    ],
  };
}
