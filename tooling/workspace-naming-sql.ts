import {
  WORKSPACE_BLOCKED_TERM_CATEGORIES,
  WORKSPACE_BLOCKED_TERMS_BY_CATEGORY,
} from "../packages/contracts/src/workspace-naming-terms";

export const WORKSPACE_BLOCKED_TERMS_FUNCTION_SIGNATURE =
  "private.workspace_blocked_terms(text)";

function sqlStringLiteral(term: string): string {
  if (!/^[a-z0-9-]+$/.test(term)) {
    throw new Error(`Invalid blocked workspace term "${term}"`);
  }
  return `'${term}'`;
}

export function renderWorkspaceBlockedTermsBody(): string {
  const branches = WORKSPACE_BLOCKED_TERM_CATEGORIES.map((category) => {
    const terms = [...WORKSPACE_BLOCKED_TERMS_BY_CATEGORY[category]].sort();
    const formattedTerms = terms.map(sqlStringLiteral).join(", ");
    return `    when '${category}' then array[${formattedTerms}]::text[]`;
  });
  return [
    "  select case p_category",
    ...branches,
    "    else array[]::text[]",
    "  end",
  ].join("\n");
}

export function renderWorkspaceBlockedTermsSql(): string {
  return [
    "create or replace function private.workspace_blocked_terms(p_category text)",
    "returns text[]",
    "language sql",
    "immutable",
    "security invoker",
    "set search_path = ''",
    "as $$",
    renderWorkspaceBlockedTermsBody(),
    "$$;",
  ].join("\n");
}

if (import.meta.main) {
  process.stdout.write(`${renderWorkspaceBlockedTermsSql()}\n`);
}
