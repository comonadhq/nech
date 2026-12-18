import { defineConfig } from "@trigger.dev/sdk";

export default defineConfig({
  project: process.env.TRIGGER_PROJECT_REF ?? "proj_nech_local",
  runtime: "node-22",
  dirs: ["./src"],
  maxDuration: 60,
  onFailure: async ({ task, error }) => {
    const { reportWorkerFailure } = await import("./src/ops");
    await reportWorkerFailure(task, error, process.env);
  },
});
