import { NECH_WEBSITE_URL } from "@nech/contracts";
import type { MetadataRoute } from "next";
import { PUBLIC_PATHS } from "../content/registry";
import { publicPage } from "../lib/public-page/page";

export default function sitemap(): MetadataRoute.Sitemap {
  return PUBLIC_PATHS.map((path) => ({
    url: `${NECH_WEBSITE_URL}${path}`,
    lastModified: publicPage(path).updated,
  }));
}
