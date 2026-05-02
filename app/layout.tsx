import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Vocal Emotion Analysis Console",
  description:
    "Professional speech emotion analysis comparing CNN and wav2vec inference outputs.",
  applicationName: "Vocal Emotion Analysis Console",
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "Emotion Console",
  },
};

export const viewport: Viewport = {
  themeColor: "#b48a58",
  colorScheme: "light",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body>
        {children}
      </body>
    </html>
  );
}
