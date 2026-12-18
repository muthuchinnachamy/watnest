import type { MetadataRoute } from "next";

/**
 * Next's metadata-file convention — served at /manifest.webmanifest.
 * start_url is /inbox (not /) since that's the screen a shop owner
 * actually wants on reopening the installed app, not the marketing
 * dashboard landing. ServiceWorkerRegister (in layout.tsx) registers
 * public/sw.js, which never caches /api or /auth and only caches
 * content-hashed /_next/static/* assets — there is no offline page,
 * so this is for install-banner eligibility, not offline support.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Watnest",
    short_name: "Watnest",
    description: "Watnest — WhatsApp CRM for small Indian shops.",
    start_url: "/inbox",
    display: "standalone",
    background_color: "#020617",
    theme_color: "#020617",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
    ],
  };
}
