import { expect, spyOn, test } from "bun:test";
import * as fs from "node:fs";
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

const jsonCases: readonly {
  readonly value: JsonValue;
  readonly canonical: CanonicalJsonText;
  readonly hash: Sha256Hex;
}[] = [
  {
    value: { z: "é", a: [0, true, null, "💶"] },
    canonical: '{"a":[0,true,null,"💶"],"z":"é"}',
    hash: "8be1b36b8fdc4ff40cee3c3167094f0f075f781ddc0746e51a3609192a7ac8f8",
  },
  {
    value: {},
    canonical: "{}",
    hash: "44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a",
  },
  {
    value: { b: { y: -0, x: 1 }, a: "line\nbreak" },
    canonical: '{"a":"line\\nbreak","b":{"x":1,"y":0}}',
    hash: sha256Hex('{"a":"line\\nbreak","b":{"x":1,"y":0}}'),
  },
];

const policyCases: readonly {
  readonly layers: readonly PolicyLayer[];
  readonly expectedWakeMode: PolicyRules["wakeMode"];
  readonly expectedHop: number;
  readonly expectedWorkflow: number;
  readonly expectedPaused: boolean;
}[] = [
  {
    layers: [],
    expectedWakeMode: "mentions_and_requests",
    expectedHop: 3,
    expectedWorkflow: 20,
    expectedPaused: false,
  },
  {
    layers: [
      {
        scope: "workspace",
        rules: { maxHopDepth: 2, maxWorkflowMessages: 12 },
      },
      { scope: "channel", rules: { wakeMode: "all_messages", maxHopDepth: 5 } },
      { scope: "participant", rules: { paused: true } },
    ],
    expectedWakeMode: "all_messages",
    expectedHop: 2,
    expectedWorkflow: 12,
    expectedPaused: true,
  },
  {
    layers: [
      { scope: "channel", rules: { wakeMode: "all_messages" } },
      {
        scope: "request",
        rules: { wakeMode: "manual", maxWorkflowMessages: 5 },
      },
    ],
    expectedWakeMode: "manual",
    expectedHop: 3,
    expectedWorkflow: 5,
    expectedPaused: false,
  },
];

function identity<T>(value: T): T {
  return value;
}

function hashJson(value: JsonValue): Sha256Hex {
  return sha256Hex(canonicalJson(value));
}

function effectivePolicy(layers: readonly PolicyLayer[]): PolicyRules {
  return meetPolicies(resolvePolicyLayers(layers));
}

function withoutEffects(run: () => void) {
  const effects: string[] = [];
  const reject = (name: string): never => {
    effects.push(name);
    throw new Error(`Unexpected effect ${name}`);
  };
  const spies = [
    spyOn(Date, "now").mockImplementation(() => reject("clock")),
    spyOn(Math, "random").mockImplementation(() => reject("random")),
    spyOn(crypto, "randomUUID").mockImplementation(() => reject("uuid")),
    spyOn(fs, "readFileSync").mockImplementation(() => reject("read")),
    spyOn(fs, "writeFileSync").mockImplementation(() => reject("write")),
    spyOn(globalThis, "fetch").mockImplementation(
      Object.assign(() => reject("fetch"), {
        preconnect: globalThis.fetch.preconnect,
      }),
    ),
  ];
  try {
    run();
    expect(effects).toEqual([]);
  } finally {
    for (const spy of spies) spy.mockRestore();
  }
}

function checkIdentity(side: "left" | "right") {
  function check<A, B>(arrow: (input: A) => B, input: A): B {
    const direct = arrow(input);
    const composed =
      side === "left" ? identity(arrow(input)) : arrow(identity(input));
    expect(composed).toEqual(direct);
    return direct;
  }

  for (const { value, canonical, hash } of jsonCases) {
    const text = check(canonicalJson, value);
    expect(text).toEqual(canonical);
    expect(check(sha256Hex, text)).toEqual(hash);
    expect(check(hashJson, value)).toEqual(hash);
  }
  for (const item of policyCases) {
    const resolved = check(resolvePolicyLayers, item.layers);
    const effective = check(meetPolicies, resolved);
    expect(effective.wakeMode).toBe(item.expectedWakeMode);
    expect(effective.maxHopDepth).toBe(item.expectedHop);
    expect(effective.maxWorkflowMessages).toBe(item.expectedWorkflow);
    expect(effective.paused).toBe(item.expectedPaused);
    expect(check(effectivePolicy, item.layers)).toEqual(effective);
  }
}

test("[control:b19-category-id-left] left identity preserves all four arrows and both composites without effects", () => {
  withoutEffects(() => checkIdentity("left"));
});

test("[control:b19-category-id-right] right identity preserves all four arrows and both composites without effects", () => {
  withoutEffects(() => checkIdentity("right"));
});

test("[control:b19-category-assoc] regrouping preserves canonical hashes and effective policies without effects", () => {
  const hashFromText = (text: CanonicalJsonText) => sha256Hex(identity(text));
  const textFromValue = (value: JsonValue) => identity(canonicalJson(value));
  const meetFromResolved = (resolved: readonly PolicyRules[]) =>
    meetPolicies(identity(resolved));
  const resolvedFromLayers = (layers: readonly PolicyLayer[]) =>
    identity(resolvePolicyLayers(layers));

  withoutEffects(() => {
    for (const { value, hash } of jsonCases) {
      const left = hashFromText(canonicalJson(value));
      const right = sha256Hex(textFromValue(value));
      expect(left).toEqual(right);
      expect(left).toEqual(hash);
    }
    for (const { layers } of policyCases) {
      const left = meetFromResolved(resolvePolicyLayers(layers));
      const right = meetPolicies(resolvedFromLayers(layers));
      expect(left).toEqual(right);
      expect(left).toEqual(effectivePolicy(layers));
    }
  });
});
