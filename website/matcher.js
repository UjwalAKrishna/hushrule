// The same translation the extension uses for its log (src/match.ts); a unit test keeps them equal.
export function filterToRegexSource(filter) {
  let rest = filter;
  let source = "";
  if (rest.startsWith("||")) {
    source = "^[a-z][a-z0-9+.-]*://(?:[^/?#]*\\.)?";
    rest = rest.slice(2);
  } else if (rest.startsWith("|")) {
    source = "^";
    rest = rest.slice(1);
  }
  let tail = "";
  if (rest.endsWith("|")) {
    tail = "$";
    rest = rest.slice(0, -1);
  }
  for (const char of rest) {
    if (char === "*") source += ".*";
    else if (char === "^") source += "(?:[^a-z0-9_.%-]|$)";
    else source += char.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&");
  }
  return source + tail;
}
