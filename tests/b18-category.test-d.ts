import {
  parseResourceUri,
  planResourceRead,
  resourcePlanKey,
  type ResourcePlanKey,
  type ResourceReadPlan,
  type ResourceRefResult,
  type ResourceUriText,
} from "@nech/domain";
import {
  classifyConnectRequest,
  connectHeadersFor,
  type ConnectHeaderSet,
  type ConnectRequestShape,
  type ConnectRoute,
} from "../apps/app/src/lib/connect-route";

type Exact<A, B> = [A, B] extends [B, A] ? true : never;

export const b18CategoryTypedWitness = {
  parseResourceUri,
  planResourceRead,
  resourcePlanKey,
  classifyConnectRequest,
  connectHeadersFor,
} satisfies {
  parseResourceUri: (input: ResourceUriText) => ResourceRefResult;
  planResourceRead: (input: ResourceRefResult) => ResourceReadPlan;
  resourcePlanKey: (input: ResourceReadPlan) => ResourcePlanKey;
  classifyConnectRequest: (input: ConnectRequestShape) => ConnectRoute;
  connectHeadersFor: (input: ConnectRoute) => ConnectHeaderSet;
};

export const b18Composites = {
  resource: (uri: ResourceUriText): ResourcePlanKey =>
    resourcePlanKey(planResourceRead(parseResourceUri(uri))),
  connect: (request: ConnectRequestShape): ConnectHeaderSet =>
    connectHeadersFor(classifyConnectRequest(request)),
  referenceToPlan: true satisfies Exact<
    ReturnType<typeof parseResourceUri>,
    Parameters<typeof planResourceRead>[0]
  >,
  planToKey: true satisfies Exact<
    ReturnType<typeof planResourceRead>,
    Parameters<typeof resourcePlanKey>[0]
  >,
  routeToHeaders: true satisfies Exact<
    ReturnType<typeof classifyConnectRequest>,
    Parameters<typeof connectHeadersFor>[0]
  >,
};
