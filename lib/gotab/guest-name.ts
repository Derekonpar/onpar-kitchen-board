const NAME_SUFFIXES = new Set(["jr", "sr", "ii", "iii", "iv", "v"]);
const NAME_PREFIXES = new Set(["mr", "mrs", "ms", "miss", "dr"]);
const FIRST_NAME_NICKNAMES = new Map([
  ["christopher", "Chris"],
  ["matthew", "Matt"],
  ["samantha", "Sam"],
]);
const HAS_NAME_CHARACTER = new RegExp("[\\p{L}\\p{N}]", "u");
const FIRST_NAME_CHARACTER = new RegExp("[\\p{L}\\p{N}]", "u");

function nameKey(value: string): string {
  return value
    .normalize("NFKC")
    .replace(/[^a-z0-9]/gi, "")
    .toLowerCase();
}

function meaningfulParts(value: string): string[] {
  return value
    .trim()
    .split(/\s+/)
    .map((part) => part.replace(/^[,;:()[\]{}]+|[,;:()[\]{}]+$/g, ""))
    .filter((part) => HAS_NAME_CHARACTER.test(part));
}

function removeTitlesAndSuffixes(parts: string[]): string[] {
  const result = [...parts];

  while (result.length > 1 && NAME_PREFIXES.has(nameKey(result[0]))) {
    result.shift();
  }
  while (result.length > 1 && NAME_SUFFIXES.has(nameKey(result[result.length - 1]))) {
    result.pop();
  }

  return result;
}

/** Formats a public-board guest label as first name plus last initial. */
export function formatGuestDisplayName(raw: string | null | undefined): string {
  const value = raw?.normalize("NFKC").trim().replace(/\s+/g, " ") ?? "";
  if (!value) return "Guest";

  let firstName = "";
  let lastName = "";
  const commaIndex = value.indexOf(",");

  if (commaIndex >= 0) {
    const familyParts = meaningfulParts(value.slice(0, commaIndex));
    const givenParts = removeTitlesAndSuffixes(meaningfulParts(value.slice(commaIndex + 1)));
    firstName = givenParts[0] ?? familyParts[0] ?? "";
    lastName = familyParts[0] ?? "";
  } else {
    const parts = removeTitlesAndSuffixes(meaningfulParts(value));
    if (parts.length === 0) return "Guest";
    if (parts.length === 1) return parts[0];
    firstName = parts[0];
    lastName = parts[parts.length - 1];
  }

  const initial = lastName.match(FIRST_NAME_CHARACTER)?.[0];
  if (!firstName) return "Guest";
  const publicFirstName = FIRST_NAME_NICKNAMES.get(nameKey(firstName)) ?? firstName;
  return initial
    ? `${publicFirstName} ${initial.toLocaleUpperCase("en-US")}.`
    : publicFirstName;
}
