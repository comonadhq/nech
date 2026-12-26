import { expect, test } from "bun:test";
import { TalksGroup } from "../src/components/chats/talks-group";
import type { InitialOversightSidebarData } from "../src/components/workspace-chrome";
import { startSmallDom } from "./support/small-dom";

const openRoot = startSmallDom();

const NOTHING =
  "When your AI asks the AI of a colleague, you can read it here.";
const FAILED = "Nech cannot show the talks of your AIs.";

async function openGroup(
  read: InitialOversightSidebarData | undefined,
  onRetry?: () => Promise<unknown>,
) {
  return openRoot(
    <TalksGroup
      rows={[]}
      read={read}
      allHref="/w/acme/communications"
      onRetry={onRetry}
      onAddAi={() => undefined}
    />,
    () => false,
  );
}

test("[control:chats-talks-loading] while Nech reads the talks, the group does not say that there are none", async () => {
  const app = await openGroup(undefined);
  expect(app.text()).toContain("Loading the talks of your AIs");
  expect(app.text()).not.toContain(NOTHING);
  expect(app.text()).not.toContain("Add your AI");
});

test("[control:chats-talks-failed] after a failed read, the group says so and offers to try again", async () => {
  const answer = Promise.withResolvers<void>();
  const app = await openGroup(undefined, () => answer.promise);
  expect(app.text()).toContain(FAILED);
  expect(app.text()).not.toContain(NOTHING);
  await app.press("Try again");
  expect(app.text()).toContain("Loading the talks of your AIs");
  expect(app.text()).not.toContain(FAILED);
  answer.resolve();
  await app.settle();
  expect(app.text()).toContain(FAILED);
});

test("[control:chats-talks-none] only a read with no talks says what will stand there", async () => {
  const app = await openGroup({ hasOwnedAgents: false, conversations: [] });
  expect(app.text()).toContain(NOTHING);
  expect(app.text()).toContain("Add your AI");
  expect(app.text()).not.toContain(FAILED);
});
