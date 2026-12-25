import { NECH_WEBSITE_URL } from "@nech/contracts";
import type { MetadataRoute } from "next";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: "/api/",
      other: { "Content-Signal": "search=yes, ai-input=yes, ai-train=yes" },
    },
    sitemap: `${NECH_WEBSITE_URL}/sitemap.xml`,
  };
}
