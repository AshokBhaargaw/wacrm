import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "wacrm",
    short_name: "wacrm",
    description: "WhatsApp CRM — shared inbox, contacts, tasks, and automations.",
    start_url: "/dashboard",
    display: "standalone",
    background_color: "#020617",
    theme_color: "#7c3aed",
    icons: [
      {
        src: "/icon",
        sizes: "32x32",
        type: "image/png",
      },
    ],
  };
}
