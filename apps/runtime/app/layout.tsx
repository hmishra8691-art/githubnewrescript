import type { Metadata } from "next";
import "@rescript/renderer/questions.css";
import "./globals.css";
import { RuntimeVoiceDock } from "@/components/RuntimeVoiceDock";

export const metadata: Metadata = {
  title: "Survey",
  description: "Rescript survey runtime",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}{/* 2026-12-10: type or speak on the participant pages (group, live session, portal); a survey question keeps its own dictation */}<RuntimeVoiceDock /></body>
    </html>
  );
}
