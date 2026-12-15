import {
  canonicalJson,
  meetPolicies,
  resolvePolicyLayers,
  sha256Hex,
  type CanonicalJsonText,
  type JsonValue,
  type PolicyLayer,
  type PolicyRules,
  type Sha256Hex,
} from "@nech/domain";

type Exact<A, B> = [A, B] extends [B, A] ? true : never;

export type PolicyLayerArray = readonly PolicyLayer[];
export type PolicyRulesArray = readonly PolicyRules[];

export const b19CategoryTypedWitness = {
  canonicalJson,
  sha256Hex,
  resolvePolicyLayers,
  meetPolicies,
} satisfies {
  canonicalJson: (value: JsonValue) => CanonicalJsonText;
  sha256Hex: (text: CanonicalJsonText) => Sha256Hex;
  resolvePolicyLayers: (
    layers: readonly PolicyLayer[],
  ) => readonly PolicyRules[];
  meetPolicies: (resolved: readonly PolicyRules[]) => PolicyRules;
};

export const b19Composites = {
  hash: (value: JsonValue): Sha256Hex => sha256Hex(canonicalJson(value)),
  policy: (layers: readonly PolicyLayer[]): PolicyRules =>
    meetPolicies(resolvePolicyLayers(layers)),
  canonicalToHash: true satisfies Exact<
    ReturnType<typeof canonicalJson>,
    Parameters<typeof sha256Hex>[0]
  >,
  layersToMeet: true satisfies Exact<
    ReturnType<typeof resolvePolicyLayers>,
    Parameters<typeof meetPolicies>[0]
  >,
};
