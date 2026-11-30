import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Nelcy Corporate Group | Financial Control",
    short_name: "Nelcy Finance",
    description: "Control financiero de empresas y recursos personales",
    id: "/",
    start_url: "/",
    display: "standalone",
    background_color: "#E9ECEF",
    theme_color: "#F8F9FA",
    lang: "es",
    icons: [
      { src: "/brand-icon?size=192&v=2.1", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/brand-icon?size=512&v=2.1", sizes: "512x512", type: "image/png", purpose: "any" },
    ],
  };
}
