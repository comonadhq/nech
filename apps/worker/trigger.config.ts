import { defineConfig } from "@trigger.dev/sdk";

export const triggerConfig = defineConfig({
  project: process.env.TRIGGER_PROJECT_REF ?? "proj_nech_local",
  runtime: "node-22",
  dirs: ["./src"],
  maxDuration: 60,
});

export default triggerConfig;
