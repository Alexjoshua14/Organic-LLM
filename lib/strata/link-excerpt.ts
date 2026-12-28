/** Characters of the page considered. The opening of an article is near the top or not worth showing. */
const SCAN_CHARS = 6_000;
const EXCERPT_CHARS = 200;
const MIN_WORDS = 8;
/** Link lists, tables, headings, markup and URLs: a page's furniture rather than its prose. */
const FURNITURE = /\]\(|https?:\/\/|www\.|[#|{}<>*_=·»›]/;
const BOILERPLATE =
  /\b(cookies?|javascript|skip to|sign in|log in|subscribe|newsletter|all rights reserved|official website|privacy policy)\b/i;

/**
 * A short passage in the page's own words, with no model involved: the first run of ordinary
 * sentences, or the start of the text when none stands out. Always a contiguous slice of `text`
 * apart from the closing ellipsis, so it can be labelled an excerpt.
 */
export function linkExcerpt(text: string): string {
  const scan = text.trim().slice(0, SCAN_CHARS);
  let start = 0;
  let from = 0;

  // Extraction joins a page into one line, so sentence ends are the only structure left.
  // An initial such as "U.S." doesn't end one.
  for (const end of scan.matchAll(/(?<!\b[A-Z])[.!?]["”’)]?(?=\s|$)/g)) {
    const to = end.index + end[0].length;
    const raw = scan.slice(from, to);
    const sentence = raw.trimStart();

    if (
      sentence.split(/\s+/).length >= MIN_WORDS &&
      !FURNITURE.test(sentence) &&
      !BOILERPLATE.test(sentence)
    ) {
      start = to - sentence.length;
      break;
    }
    from = to;
  }
  const rest = text.trim().slice(start);

  if (rest.length <= EXCERPT_CHARS) return rest;
  const cut = rest.slice(0, EXCERPT_CHARS);
  const ended = [...cut.matchAll(/(?<!\b[A-Z])[.!?]["”’)]?(?=\s)/g)].at(-1);

  // End on a sentence when that keeps most of the space, else on a word.
  if (ended && ended.index + ended[0].length >= EXCERPT_CHARS / 2)
    return cut.slice(0, ended.index + ended[0].length);
  const word = cut.search(/\s\S*$/);

  return `${(word > 0 ? cut.slice(0, word) : cut.replace(/[\uD800-\uDBFF]$/, "")).trimEnd()}…`;
}
