"use client";

import * as React from "react";
import { checkPhoto, type PhotoCheck } from "../../lib/photo-check";

export const READING_WORDS = "Checking the file…";
export type FileCheck = PhotoCheck | { readonly kind: "reading" };
const READING: FileCheck = { kind: "reading" };
const EMPTY: PhotoCheck = { kind: "chosen", original: false };

export function usePhotoChecks(files: readonly File[]) {
  const [checks, setChecks] = React.useState<ReadonlyMap<File, PhotoCheck>>(
    () => new Map(),
  );
  React.useEffect(() => {
    let active = true;
    void Promise.all(
      files.map(async (file) => [file, await checkPhoto(file)] as const),
    ).then((results) => {
      if (active) setChecks(new Map(results));
    });
    return () => {
      active = false;
    };
  }, [files]);
  return React.useCallback(
    (file: File): FileCheck => checks.get(file) ?? READING,
    [checks],
  );
}

export function usePhotoCheck(file: File | null): FileCheck {
  const files = React.useMemo(() => (file === null ? [] : [file]), [file]);
  const check = usePhotoChecks(files);
  return file === null ? EMPTY : check(file);
}
