import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google"; // taste-skill-ignore: literal code only
import { Toaster } from "sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import "./globals.css";

const sans = Geist({ variable: "--font-sans", subsets: ["latin"] });
// taste-skill-ignore: mono is only used for literal YAML/Markdown in <pre> (settings).
const mono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

export const metadata: Metadata = {
  title: "AMEERA",
  description: "Base de connaissance personnelle",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="fr" className={`${sans.variable} ${mono.variable} h-full antialiased`}>
      <body className="min-h-full">
        <TooltipProvider>{children}</TooltipProvider>
        <Toaster position="bottom-right" theme="light" richColors closeButton />
      </body>
    </html>
  );
}
