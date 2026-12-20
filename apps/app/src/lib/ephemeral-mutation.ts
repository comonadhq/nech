export const EPHEMERAL_MUTATION_OPTIONS = {
  gcTime: 0,
  networkMode: "always",
} as const;

export interface EphemeralMutationState<TPayload> {
  readonly runSeq: number;
  readonly activeRunId: number | null;
  readonly pendingPayload: TPayload | null;
}

export function initialEphemeralMutationState<
  TPayload,
>(): EphemeralMutationState<TPayload> {
  return {
    runSeq: 0,
    activeRunId: null,
    pendingPayload: null,
  };
}

export type EphemeralMutationBeginResult<TPayload> =
  | {
      readonly accepted: true;
      readonly runId: number;
      readonly state: EphemeralMutationState<TPayload>;
    }
  | {
      readonly accepted: false;
      readonly state: EphemeralMutationState<TPayload>;
    };

export function beginEphemeralMutation<TPayload>(
  state: EphemeralMutationState<TPayload>,
  payload: TPayload,
): EphemeralMutationBeginResult<TPayload> {
  if (state.activeRunId !== null) {
    return { accepted: false, state };
  }
  const runId = state.runSeq + 1;
  return {
    accepted: true,
    runId,
    state: {
      runSeq: runId,
      activeRunId: runId,
      pendingPayload: payload,
    },
  };
}

export interface EphemeralMutationConsumeResult<TPayload> {
  readonly payload: TPayload | null;
  readonly state: EphemeralMutationState<TPayload>;
}

export function consumeEphemeralMutation<TPayload>(
  state: EphemeralMutationState<TPayload>,
  runId: number,
): EphemeralMutationConsumeResult<TPayload> {
  if (state.activeRunId !== runId || state.pendingPayload === null) {
    return { payload: null, state };
  }
  return {
    payload: state.pendingPayload,
    state: {
      runSeq: state.runSeq,
      activeRunId: state.activeRunId,
      pendingPayload: null,
    },
  };
}

export interface EphemeralMutationSettleResult<TPayload> {
  readonly shouldResetMutation: boolean;
  readonly state: EphemeralMutationState<TPayload>;
}

export function settleEphemeralMutation<TPayload>(
  state: EphemeralMutationState<TPayload>,
  runId: number,
): EphemeralMutationSettleResult<TPayload> {
  if (state.activeRunId !== runId) {
    return { shouldResetMutation: false, state };
  }
  return {
    shouldResetMutation: true,
    state: {
      runSeq: state.runSeq,
      activeRunId: null,
      pendingPayload: null,
    },
  };
}

export interface EphemeralMutationCancelResult<TPayload> {
  readonly shouldResetMutation: boolean;
  readonly state: EphemeralMutationState<TPayload>;
}

export function cancelEphemeralMutation<TPayload>(
  state: EphemeralMutationState<TPayload>,
): EphemeralMutationCancelResult<TPayload> {
  if (state.activeRunId === null && state.pendingPayload === null) {
    return { shouldResetMutation: false, state };
  }
  return {
    shouldResetMutation: state.activeRunId !== null,
    state: {
      runSeq: state.runSeq + 1,
      activeRunId: null,
      pendingPayload: null,
    },
  };
}

export interface InviteSecretSessionState {
  readonly open: boolean;
  readonly session: number;
  readonly issuedLink: string | null;
}

export function initialInviteSecretSession(): InviteSecretSessionState {
  return {
    open: false,
    session: 0,
    issuedLink: null,
  };
}

export function openInviteSecretSession(
  state: InviteSecretSessionState,
): InviteSecretSessionState {
  if (state.open) {
    return state;
  }
  return {
    open: true,
    session: state.session,
    issuedLink: null,
  };
}

export function clearIssuedInviteLink(
  state: InviteSecretSessionState,
): InviteSecretSessionState {
  if (state.issuedLink === null) {
    return state;
  }
  return {
    open: state.open,
    session: state.session,
    issuedLink: null,
  };
}

export function closeInviteSecretSession(
  state: InviteSecretSessionState,
): InviteSecretSessionState {
  if (!state.open && state.issuedLink === null) {
    return state;
  }
  return {
    open: false,
    session: state.session + 1,
    issuedLink: null,
  };
}

export function receiveIssuedInviteLink(
  state: InviteSecretSessionState,
  params: {
    readonly requestSession: number;
    readonly rawToken: string | null;
    readonly origin: string;
  },
): InviteSecretSessionState {
  if (
    !state.open ||
    state.session !== params.requestSession ||
    params.rawToken === null ||
    params.rawToken === ""
  ) {
    return state;
  }
  return {
    open: state.open,
    session: state.session,
    issuedLink: `${params.origin}/invite/${encodeURIComponent(params.rawToken)}`,
  };
}
