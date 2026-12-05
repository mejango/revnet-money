import { Footer } from "@/components/layout/Footer";
import { Toaster } from "@/components/ui/toaster";
import type { Metadata } from "next";
import { twMerge } from "tailwind-merge";
import "./globals.css";
import { Providers } from "./providers";

import { REVNET_ONE_LINER } from "@/lib/one-liner";
import { REVNET_SOCIAL_IMAGE } from "@/lib/social-image";
import localFont from "next/font/local";

const simplonMono = localFont({
  src: [
    { path: "../../public/fonts/SimplonMono-Light.otf", weight: "400" },
    { path: "../../public/fonts/SimplonMono-Regular.otf", weight: "500" },
    { path: "../../public/fonts/SimplonMono-Bold.otf", weight: "700" },
  ],
  preload: false,
  variable: "--font-simplon-mono",
});

export const revalidate = 300;

const siteOrigin = process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3002";
// Preview deployments have no canonical domain, so they fall back to the Railway host
// that actually serves them. Once a custom domain is configured it is the public name and
// the one every card should advertise.
const railwayDomain = process.env.RAILWAY_PUBLIC_DOMAIN?.trim();
const assetOrigin =
  process.env.NEXT_PUBLIC_SITE_URL ??
  (railwayDomain && /^[a-z0-9.-]+$/iu.test(railwayDomain)
    ? `https://${railwayDomain}`
    : siteOrigin);
const siteTitle = "Revnet";
const siteDescription = REVNET_ONE_LINER;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        <link rel="icon" href="/assets/img/small-bw.svg" />
        <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
        {/* Plain tags, not metadata.alternates: a page that sets its own canonical replaces that whole field. */}
        <link rel="alternate" type="text/markdown" href="/skill.md" title="Agent skill" />
        <link rel="alternate" type="text/plain" href="/llms.txt" title="llms.txt" />
      </head>
      <body className={twMerge(simplonMono.variable, "min-h-screen font-sans text-zinc-950")}>
        <Providers>
          <main className="min-h-screen">{children}</main>
          <Footer />
        </Providers>

        <Toaster />
      </body>
    </html>
  );
}

export async function generateMetadata(): Promise<Metadata> {
  // For the root layout, our fullPath is '/'
  const fullPath = "/";
  const url = new URL(fullPath, siteOrigin);

  const imgUrl = new URL(REVNET_SOCIAL_IMAGE.url, assetOrigin).href;
  const image = {
    ...REVNET_SOCIAL_IMAGE,
    url: imgUrl,
    alt: `${REVNET_SOCIAL_IMAGE.alt} ${siteDescription}`,
  };
  return {
    metadataBase: new URL(siteOrigin),
    title: siteTitle,
    description: siteDescription,
    openGraph: {
      title: siteTitle,
      description: siteDescription,
      url: url.href,
      images: [image],
      type: "website",
    },
    twitter: {
      card: "summary_large_image",
      title: siteTitle,
      description: siteDescription,
      images: [image],
    },
  };
}
