import { ImageResponse } from "next/og";

// Renders the Watnest brand mark (Logo/watnest-logo.svg) as the
// favicon — matching the sidebar logo in
// `src/components/layout/sidebar.tsx`. Next.js renders this at build
// time and auto-injects <link rel="icon"> into <head>.
//
// This route takes precedence over src/app/favicon.ico, which is the
// Next.js default and can stay on disk harmlessly (or be removed).

export const runtime = "edge";
export const size = { width: 32, height: 32 };
export const contentType = "image/png";

export default function Icon() {
  return new ImageResponse(
    (
      <svg
        width="32"
        height="32"
        viewBox="0 0 64 64"
        xmlns="http://www.w3.org/2000/svg"
      >
        <rect width="64" height="64" rx="16" fill="#6347AE" />
        <path
          d="M32 10c11 0 20 7.6 20 17s-9 17-20 17c-2.3 0-4.5-.3-6.5-.9L16 47l2.6-8C14.5 35.9 12 31.7 12 27c0-9.4 9-17 20-17z"
          fill="#fff"
        />
        <path
          d="M21 20.5 26.5 34 32 24.5 37.5 34 43 20.5"
          fill="none"
          stroke="#22C55E"
          strokeWidth="5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx="49" cy="14" r="5" fill="#2BADFF" />
      </svg>
    ),
    { ...size },
  );
}
