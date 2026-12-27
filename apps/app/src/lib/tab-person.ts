import { isRecord } from "./shared";

export const EXPECTED_PERSON_ID_HEADER = "x-nech-expected-person-id";
export const SESSION_REPLACED_CODE = "SESSION_REPLACED";

export interface PersonClaim {
  readonly expectedPersonId: string | null;
  readonly signedInPersonId: string;
}

export type PersonCheck = "same" | "different" | "missing";

export function checkTabPerson({
  expectedPersonId,
  signedInPersonId,
}: PersonClaim): PersonCheck {
  const expected = expectedPersonId?.trim().toLowerCase() ?? "";
  if (expected === "") return "missing";
  return expected === signedInPersonId.toLowerCase() ? "same" : "different";
}

export function isSessionReplaced(payload: unknown): boolean {
  return (
    isRecord(payload) &&
    isRecord(payload.error) &&
    payload.error.code === SESSION_REPLACED_CODE
  );
}

export interface TabPage {
  readonly markReload: () => boolean;
  readonly takeReloadMark: () => boolean;
  readonly load: () => void;
}

export interface TabPerson {
  readonly getId: () => string | null;
  readonly enter: (personId: string) => "stays" | "loaded-again" | "leaves";
  readonly confirm: () => void;
  readonly leave: () => void;
  readonly startSignOut: (isOut: Promise<boolean>) => void;
  readonly signOut: () => void;
  readonly isLeaving: () => boolean;
  readonly mayBeSignedOut: () => boolean;
  readonly hasSignedOut: () => Promise<boolean>;
}

export function createTabPerson(page: TabPage): TabPerson {
  let id: string | null = null;
  let isUnconfirmedReload = false;
  let isLeaving = false;
  let mayBeSignedOut = false;
  let runningSignOut: Promise<boolean> = Promise.resolve(false);

  function loadAgain(): void {
    isLeaving = true;
    page.load();
  }

  return {
    getId: () => id,
    enter: (personId) => {
      id ??= personId;
      if (id !== personId) {
        page.markReload();
        loadAgain();
        return "leaves";
      }
      if (!page.takeReloadMark()) return "stays";
      isUnconfirmedReload = true;
      return "loaded-again";
    },
    confirm: () => {
      isUnconfirmedReload = false;
      mayBeSignedOut = false;
    },
    leave: () => {
      if (!isUnconfirmedReload && page.markReload()) loadAgain();
    },
    startSignOut: (isOut) => {
      runningSignOut = isOut;
      void isOut.then(() => {
        mayBeSignedOut = true;
      });
    },
    signOut: () => {
      isLeaving = true;
    },
    isLeaving: () => isLeaving,
    mayBeSignedOut: () => mayBeSignedOut,
    hasSignedOut: async () => isLeaving || (await runningSignOut),
  };
}

const RELOAD_MARK_KEY = "nech.tab-loaded-again";

export const browserTabPage: TabPage = {
  markReload: () => {
    try {
      window.sessionStorage.setItem(RELOAD_MARK_KEY, "1");
      return true;
    } catch {
      return false;
    }
  },
  takeReloadMark: () => {
    try {
      const isMarked = window.sessionStorage.getItem(RELOAD_MARK_KEY) !== null;
      window.sessionStorage.removeItem(RELOAD_MARK_KEY);
      return isMarked;
    } catch {
      return false;
    }
  },
  load: () => {
    window.location.replace(window.location.pathname + window.location.search);
  },
};

export const tabPerson = createTabPerson(browserTabPage);
