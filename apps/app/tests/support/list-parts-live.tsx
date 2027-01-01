import { hydrateRoot } from "react-dom/client";
import { AnswersScene, MANY_CHIPS, WorkScene } from "./list-parts-scenes";

const root = document.getElementById("root");
if (root !== null)
  hydrateRoot(
    root,
    root.dataset.scene === "answers" ? (
      <AnswersScene />
    ) : (
      <WorkScene isPaneOpen={false} notice="" chips={MANY_CHIPS} foot="two" />
    ),
  );
