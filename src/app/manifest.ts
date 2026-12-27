import type { MetadataRoute } from "next";

export const dynamic = "force-static";

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "ApexPoker Vision",
    short_name: "ApexPoker",
    description: "Practica decisiones de póker y revisa tus grabaciones. Todo se procesa en el dispositivo.",
    lang: "es",
    start_url: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#07130e",
    theme_color: "#07130e",
    // Un toque desde la pantalla de inicio: se mantiene pulsado el icono y se arrastra fuera.
    shortcuts: [{ name: "Sesión", short_name: "Sesión", description: "Reloj, límite de pérdidas y manos marcadas", url: "/?sesion", icons: [{ src: "/icons/sesion-192.png", sizes: "192x192", type: "image/png" }] }],
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
