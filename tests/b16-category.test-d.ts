import {
  linkMentionView,
  scanMentionView,
  segmentMentionView,
  type LinkedMentionView,
  type MentionViewInput,
  type MessageTextSegments,
  type ScannedMentionView,
} from "../apps/app/src/lib/mention-render";
import {
  exitCodeFor,
  parseCliFailure,
  type CliFailure,
  type ExitCode,
  type HttpFailureObservation,
} from "../packages/sdk/cli/src/http";

type Exact<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : never;

const scanArrow = scanMentionView satisfies (
  input: MentionViewInput,
) => ScannedMentionView;
const linkArrow = linkMentionView satisfies (
  input: ScannedMentionView,
) => LinkedMentionView;
const segmentArrow = segmentMentionView satisfies (
  input: LinkedMentionView,
) => MessageTextSegments;

const parseFailureArrow = parseCliFailure satisfies (
  input: HttpFailureObservation,
) => CliFailure;
const exitCodeArrow = exitCodeFor satisfies (input: CliFailure) => ExitCode;

const mentionPipe = (input: MentionViewInput): MessageTextSegments =>
  segmentArrow(linkArrow(scanArrow(input)));
const cliPipe = (input: HttpFailureObservation): ExitCode =>
  exitCodeArrow(parseFailureArrow(input));

const scanToLinkExact = true satisfies Exact<
  ReturnType<typeof scanMentionView>,
  Parameters<typeof linkMentionView>[0]
>;
const linkToSegmentExact = true satisfies Exact<
  ReturnType<typeof linkMentionView>,
  Parameters<typeof segmentMentionView>[0]
>;
const parseToExitExact = true satisfies Exact<
  ReturnType<typeof parseCliFailure>,
  Parameters<typeof exitCodeFor>[0]
>;

export const b16CategoryTypedWitness = {
  mentionPipe,
  cliPipe,
  scanToLinkExact,
  linkToSegmentExact,
  parseToExitExact,
} as const;
