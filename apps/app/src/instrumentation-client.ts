import { watchSteps } from "./lib/one-page-for-its-steps";
import { withPageWorkspace } from "./lib/workspace-fetch";

window.fetch = withPageWorkspace(window.fetch.bind(window), window.location);
export const onRouterTransitionStart = watchSteps();
