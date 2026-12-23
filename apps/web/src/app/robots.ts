import { NECH_WEBSITE_URL } from "@nech/contracts";
import type { MetadataRoute } from "next";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: "*", allow: "/", disallow: "/api/" },
    sitemap: `${NECH_WEBSITE_URL}/sitemap.xml`,
  };
}
