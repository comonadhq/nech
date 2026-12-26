function nameAddress(address: string): string {
  const { origin, pathname, searchParams } = new URL(address);
  searchParams.sort();
  return `${origin}${pathname}?${searchParams.toString()}`;
}

export const isSameAddress = (one: string, other: string): boolean =>
  nameAddress(one) === nameAddress(other);
