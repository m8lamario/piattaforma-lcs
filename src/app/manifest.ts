import type { MetadataRoute } from "next";
import { it } from "@/shared/i18n/it";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: it.appName,
    short_name: "LCS Hub",
    description: it.tagline,
    start_url: "/area",
    scope: "/",
    display: "standalone",
    background_color: "#0e1016",
    theme_color: "#011674",
    lang: "it",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
