/**
 * Retrieval-augmented prompting over this session's earlier captions.
 *
 * The vision backend only takes an image and a prompt, so retrieval happens here: earlier captions
 * that are relevant to the new question (BM25 text relevance, weighted towards recent ones) are
 * appended to the prompt as clearly-labelled, possibly-outdated context. The model is told to trust
 * the current image first.
 */

export type ContextDoc = { text: string; prompt: string; time: number };
/** `pinned`: a response the user pinned (lib/pins.ts), which comes before every other caption. */
export type RetrievedDoc = ContextDoc & { score: number; pinned?: boolean };

export type RetrieveOptions = {
  /** Most documents to return. */
  k?: number;
  /**
   * Documents scoring below this fraction of the best match are ignored. Relative rather than
   * absolute: in a small history every caption may mention the same object, which gives that
   * word a tiny BM25 weight even though it is exactly what the question is about.
   */
  relativeCutoff?: number;
  now?: number;
  /** Relevance halves every `halfLifeMs`. */
  halfLifeMs?: number;
  /** Documents older than this are never used. */
  maxAgeMs?: number;
};

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'are', 'but', 'not', 'you', 'all', 'any', 'can', 'her', 'was', 'one', 'our',
  'out', 'has', 'his', 'how', 'its', 'may', 'new', 'now', 'see', 'two', 'who', 'did', 'get', 'him',
  'let', 'say', 'she', 'too', 'use', 'what', 'which', 'this', 'that', 'there', 'their', 'with',
  'from', 'have', 'into', 'some', 'than', 'then', 'them', 'they', 'were', 'when', 'where', 'will',
  'would', 'could', 'should', 'about', 'image', 'picture', 'photo', 'describe', 'detail', 'details',
  'detailed', 'please', 'show', 'shows', 'tell', 'visible', 'focus', 'focusing', 'also', 'very',
  'just', 'like', 'appears', 'seems', 'here', 'does', 'doing', 'being', 'been', 'these', 'those'
]);

const stem = (word: string): string => {
  if (word.length > 4 && word.endsWith('ies')) return `${word.slice(0, -3)}y`;
  if (word.length > 3 && word.endsWith('s') && !word.endsWith('ss')) return word.slice(0, -1);
  return word;
};

export const tokenize = (text: string): string[] =>
  (text.toLowerCase().match(/[a-z0-9]+/g) ?? [])
    .filter((word) => word.length > 2 && !STOP_WORDS.has(word))
    .map(stem);

const BM25_K1 = 1.2;
const BM25_B = 0.75;

/** Returns the earlier captions most relevant to `query`, best first. */
export const retrieveContext = (
  docs: readonly ContextDoc[],
  query: string,
  {
    k = 3,
    relativeCutoff = 0.3,
    now = Date.now(),
    halfLifeMs = 10 * 60_000,
    maxAgeMs = 30 * 60_000
  }: RetrieveOptions = {}
): RetrievedDoc[] => {
  const queryTerms = [...new Set(tokenize(query))];
  const fresh = docs.filter((doc) => doc.text.trim() && now - doc.time <= maxAgeMs);
  if (queryTerms.length === 0 || fresh.length === 0) return [];

  const docTokens = fresh.map((doc) => tokenize(doc.text));
  const avgLength = docTokens.reduce((sum, tokens) => sum + tokens.length, 0) / fresh.length || 1;
  const docFrequency = new Map<string, number>();
  for (const tokens of docTokens) {
    for (const term of new Set(tokens)) docFrequency.set(term, (docFrequency.get(term) ?? 0) + 1);
  }

  const scored: RetrievedDoc[] = [];
  fresh.forEach((doc, i) => {
    const tokens = docTokens[i];
    const counts = new Map<string, number>();
    for (const token of tokens) counts.set(token, (counts.get(token) ?? 0) + 1);
    let score = 0;
    for (const term of queryTerms) {
      const tf = counts.get(term);
      if (!tf) continue;
      const df = docFrequency.get(term) ?? 0;
      const idf = Math.log(1 + (fresh.length - df + 0.5) / (df + 0.5));
      score += (idf * tf * (BM25_K1 + 1)) / (tf + BM25_K1 * (1 - BM25_B + (BM25_B * tokens.length) / avgLength));
    }
    if (score === 0) return;
    const recency = Math.pow(0.5, Math.max(0, now - doc.time) / halfLifeMs);
    scored.push({ ...doc, score: score * recency });
  });

  const best = Math.max(0, ...scored.map((doc) => doc.score));
  const seen = new Set<string>();
  return scored
    .filter((doc) => doc.score >= best * relativeCutoff)
    .sort((a, b) => b.score - a.score)
    .filter((doc) => {
      const key = doc.text.trim().toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, k);
};

const QUESTION_START =
  /^(?:what|which|who|whom|whose|where|when|why|how|is|are|was|were|do|does|did|can|could|should|would|will|has|have|any)\b/i;

/**
 * Only real questions get context. Description prompts ("Describe this image…") must reflect the
 * current frame alone; with context, small vision models tend to repeat the earlier captions.
 */
export const isQuestion = (prompt: string): boolean => {
  const text = prompt.trim();
  return text.endsWith('?') || QUESTION_START.test(text);
};

export const describeAge = (ms: number): string => {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 120) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours} h ago` : `${Math.round(hours / 24)} days ago`;
};

/**
 * Pinned answers relevant to the question, with no age limit and no fading with age. The user
 * pinned them as important, so an hour-old pin counts as much as a new one.
 */
export const retrievePinned = (pins: readonly ContextDoc[], query: string, k = 2): RetrievedDoc[] =>
  retrieveContext(pins, query, { k, maxAgeMs: Infinity, halfLifeMs: Infinity }).map((doc) => ({ ...doc, pinned: true }));

/** Pinned answers first, then the other earlier captions, without repeats, at most `k` in all. */
export const mergeContext = (pinned: readonly RetrievedDoc[], recent: readonly RetrievedDoc[], k = 3): RetrievedDoc[] => {
  const seen = new Set<string>();
  return [...pinned, ...recent]
    .filter((doc) => {
      const key = doc.text.trim().toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, k);
};

const truncate = (text: string, max: number): string =>
  text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;

/**
 * Appends retrieved captions to the question. Returns the question unchanged when there is no
 * context, so the model sees exactly what it saw before RAG unless there is something relevant.
 */
export const buildAugmentedPrompt = (
  question: string,
  context: readonly RetrievedDoc[],
  now: number = Date.now(),
  maxContextChars = 700
): string => {
  if (context.length === 0) return question;
  const perDoc = Math.max(80, Math.floor(maxContextChars / context.length));
  const lines = context.map(
    (doc) => `- (${doc.pinned ? 'pinned, ' : ''}${describeAge(now - doc.time)}) ${truncate(doc.text.replace(/\s+/g, ' ').trim(), perDoc)}`
  );
  // Context first and the question last: models answer what comes last, and are less likely to
  // copy a list that is not at the end of the prompt.
  return [
    'Earlier observations from this camera (background only; they may be outdated, do not repeat them):',
    ...lines,
    '',
    `Answer about the current image only: ${question}`
  ].join('\n');
};
