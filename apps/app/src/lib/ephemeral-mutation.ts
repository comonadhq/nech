export const EPHEMERAL_MUTATION_OPTIONS = {
  gcTime: 0,
  networkMode: "always",
} as const;

export interface EphemeralMutationRunState {
  readonly runSeq: number;
  readonly activeRunId: number | null;
  readonly hasPendingPayload: boolean;
}

export function initialEphemeralMutationRunState(): EphemeralMutationRunState {
  return {
    runSeq: 0,
    activeRunId: null,
    hasPendingPayload: false,
  };
}

export type EphemeralMutationRunBeginResult =
  | {
      readonly accepted: true;
      readonly runId: number;
      readonly state: EphemeralMutationRunState;
    }
  | {
      readonly accepted: false;
      readonly state: EphemeralMutationRunState;
    };

export function beginEphemeralRun(
  state: EphemeralMutationRunState,
): EphemeralMutationRunBeginResult {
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
      hasPendingPayload: true,
    },
  };
}

export interface EphemeralMutationRunConsumeResult {
  readonly consumed: boolean;
  readonly state: EphemeralMutationRunState;
}

export function consumeEphemeralRun(
  state: EphemeralMutationRunState,
  runId: number,
): EphemeralMutationRunConsumeResult {
  if (state.activeRunId !== runId || !state.hasPendingPayload) {
    return { consumed: false, state };
  }
  return {
    consumed: true,
    state: {
      runSeq: state.runSeq,
      activeRunId: state.activeRunId,
      hasPendingPayload: false,
    },
  };
}

export interface EphemeralMutationRunSettleResult {
  readonly shouldResetMutation: boolean;
  readonly state: EphemeralMutationRunState;
}

export function settleEphemeralRun(
  state: EphemeralMutationRunState,
  runId: number,
): EphemeralMutationRunSettleResult {
  if (state.activeRunId !== runId) {
    return { shouldResetMutation: false, state };
  }
  return {
    shouldResetMutation: true,
    state: {
      runSeq: state.runSeq,
      activeRunId: null,
      hasPendingPayload: false,
    },
  };
}

export interface EphemeralMutationRunCancelResult {
  readonly shouldResetMutation: boolean;
  readonly state: EphemeralMutationRunState;
}

export function cancelEphemeralRun(
  state: EphemeralMutationRunState,
): EphemeralMutationRunCancelResult {
  if (state.activeRunId === null && !state.hasPendingPayload) {
    return { shouldResetMutation: false, state };
  }
  return {
    shouldResetMutation: state.activeRunId !== null,
    state: {
      runSeq: state.runSeq + 1,
      activeRunId: null,
      hasPendingPayload: false,
    },
  };
}

export interface EphemeralMutationState<TPayload = unknown> {
  readonly run: EphemeralMutationRunState;
  readonly pendingPayload: TPayload | null;
}

export function initialEphemeralMutationState<
  TPayload,
>(): EphemeralMutationState<TPayload> {
  return {
    run: initialEphemeralMutationRunState(),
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
  const started = beginEphemeralRun(state.run);
  if (!started.accepted) {
    return { accepted: false, state };
  }
  return {
    accepted: true,
    runId: started.runId,
    state: {
      run: started.state,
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
  const consumed = consumeEphemeralRun(state.run, runId);
  if (!consumed.consumed || state.pendingPayload === null) {
    return { payload: null, state };
  }
  return {
    payload: state.pendingPayload,
    state: {
      run: consumed.state,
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
  const settled = settleEphemeralRun(state.run, runId);
  if (!settled.shouldResetMutation) {
    return { shouldResetMutation: false, state };
  }
  return {
    shouldResetMutation: true,
    state: {
      run: settled.state,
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
  const cancelled = cancelEphemeralRun(state.run);
  if (!cancelled.shouldResetMutation && state.pendingPayload === null) {
    return { shouldResetMutation: false, state };
  }
  return {
    shouldResetMutation: cancelled.shouldResetMutation,
    state: {
      run: cancelled.state,
      pendingPayload: null,
    },
  };
}

export interface InviteSecretSessionState {
  readonly open: boolean;
  readonly session: number;
  readonly workspaceSlug: string | null;
  readonly issuedLink: string | null;
}

export function initialInviteSecretSession(
  workspaceSlug: string | null = null,
): InviteSecretSessionState {
  return {
    open: false,
    session: 0,
    workspaceSlug,
    issuedLink: null,
  };
}

export function openInviteSecretSession(
  state: InviteSecretSessionState,
  workspaceSlug: string,
): InviteSecretSessionState {
  if (state.open && state.workspaceSlug === workspaceSlug) {
    return state;
  }
  return {
    open: true,
    session:
      state.workspaceSlug === null || state.workspaceSlug === workspaceSlug
        ? state.session
        : state.session + 1,
    workspaceSlug,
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
    workspaceSlug: state.workspaceSlug,
    issuedLink: null,
  };
}

export function closeInviteSecretSession(
  state: InviteSecretSessionState,
  workspaceSlug: string | null = state.workspaceSlug,
): InviteSecretSessionState {
  if (
    !state.open &&
    state.issuedLink === null &&
    state.workspaceSlug === workspaceSlug
  ) {
    return state;
  }
  return {
    open: false,
    session: state.session + 1,
    workspaceSlug,
    issuedLink: null,
  };
}

export function resolveVisibleInviteSession(
  state: InviteSecretSessionState,
  workspaceSlug: string,
): { readonly open: boolean; readonly issuedLink: string | null } {
  if (state.workspaceSlug !== workspaceSlug) {
    return { open: false, issuedLink: null };
  }
  return {
    open: state.open,
    issuedLink: state.issuedLink,
  };
}

export function receiveIssuedInviteLink(
  state: InviteSecretSessionState,
  params: {
    readonly workspaceSlug: string;
    readonly requestSession: number;
    readonly rawToken: string | null;
    readonly origin: string;
  },
): InviteSecretSessionState {
  if (
    !state.open ||
    state.workspaceSlug !== params.workspaceSlug ||
    state.session !== params.requestSession ||
    params.rawToken === null ||
    params.rawToken === ""
  ) {
    return state;
  }
  return {
    open: state.open,
    session: state.session,
    workspaceSlug: state.workspaceSlug,
    issuedLink: `${params.origin}/invite/${encodeURIComponent(params.rawToken)}`,
  };
}
