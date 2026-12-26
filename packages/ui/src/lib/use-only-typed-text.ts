"use client";

import * as React from "react";
import { keepOnlyTypedText, type TextFieldElement } from "./typed-text";

export function useOnlyTypedText<Field extends TextFieldElement>(
  ref: React.Ref<Field> | undefined,
): React.RefCallback<Field> {
  const isNew = React.useRef(true);
  return React.useCallback(
    (field: Field | null) => {
      if (field !== null && isNew.current) {
        isNew.current = false;
        keepOnlyTypedText(field);
      }
      if (typeof ref === "function") return ref(field);
      if (ref !== null && ref !== undefined) ref.current = field;
      return undefined;
    },
    [ref],
  );
}
