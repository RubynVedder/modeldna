import { MemoryCategory, MemorySourceType, MemoryTrustStatus } from '../types/dna';

const VECTOR_DIM = 128;

// Technical concept anchors to enrich semantic matching across synonyms and related terms
const CONCEPT_CLUSTERS: Record<string, string[]> = {
  sqlite_storage: ['sqlite', 'database', 'datenbank', 'sql', 'wal', 'persistenz', 'storage', 'schema', 'transaktion', 'table'],
  architecture: ['architektur', 'architecture', 'microservice', 'monolith', 'modular', 'layer', 'adapter', 'design', 'system', 'schnittstelle'],
  security: ['security', 'sicherheit', 'injection', 'prompt', 'auth', 'token', 'key', 'api', 'berechtigung', 'zugriff', 'isolation'],
  performance: ['performance', 'latency', 'latenz', 'gpu', 'vram', 'queue', 'parallel', 'timeout', 'throughput', 'tokens', 'geschwindigkeit'],
  testing: ['test', 'benchmark', 'evaluation', 'assertion', 'reproduzierbar', 'unit', 'qa', 'fehler', 'bug', 'debugging'],
  memory: ['memory', 'gedächtnis', 'erinnerung', 'vektor', 'retrieval', 'embedding', 'semantisch', 'kontext', 'wissen'],
  coding: ['code', 'typescript', 'react', 'python', 'rust', 'algorithmus', 'funktion', 'refactoring', 'compiler', 'syntax'],
};

const NEGATION_MARKERS = [
  'nicht', 'kein', 'keine', 'niemals', 'verboten', 'deaktiviert', 'ohne', 'never', 'not', 'disabled', 'false', 'abgelehnt', 'unzulässig'
];

const AFFIRMATION_MARKERS = [
  'immer', 'muss', 'aktiviert', 'erforderlich', 'standard', 'verwendet', 'nutzt', 'always', 'must', 'enabled', 'true', 'verpflichtend'
];

export function tokenizeText(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9äöüß_-\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length > 1);
}

/**
 * Computes a deterministic 128-dimensional L2-normalized semantic vector
 * combining token hashing, character trigrams, and domain concept clusters.
 */
export function computeSemanticEmbedding(text: string): number[] {
  const vec = new Array<number>(VECTOR_DIM).fill(0);
  const tokens = tokenizeText(text);
  if (tokens.length === 0) return vec;

  // 1. Word token features + character trigram features
  for (const token of tokens) {
    let hash = 2166136261;
    for (let i = 0; i < token.length; i++) {
      hash ^= token.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    const idx = Math.abs(hash) % (VECTOR_DIM - 16);
    vec[idx] += 1.5;

    // Character 3-grams for morphological similarity
    for (let i = 0; i <= token.length - 3; i++) {
      const trigram = token.slice(i, i + 3);
      let th = 5381;
      for (let j = 0; j < 3; j++) {
        th = (th * 33) ^ trigram.charCodeAt(j);
      }
      const tidx = Math.abs(th) % (VECTOR_DIM - 16);
      vec[tidx] += 0.4;
    }
  }

  // 2. Domain concept cluster activation in top 16 dimensions
  const clusterKeys = Object.keys(CONCEPT_CLUSTERS);
  clusterKeys.forEach((key, cIdx) => {
    const keywords = CONCEPT_CLUSTERS[key];
    let matches = 0;
    for (const token of tokens) {
      if (keywords.some((kw) => token.includes(kw) || kw.includes(token))) {
        matches++;
      }
    }
    if (matches > 0) {
      vec[VECTOR_DIM - 16 + (cIdx % 16)] += matches * 2.2;
    }
  });

  // L2 Normalize
  let norm = 0;
  for (let i = 0; i < VECTOR_DIM; i++) {
    norm += vec[i] * vec[i];
  }
  norm = Math.sqrt(norm);
  if (norm > 0) {
    for (let i = 0; i < VECTOR_DIM; i++) {
      vec[i] = Number((vec[i] / norm).toFixed(5));
    }
  }
  return vec;
}

/**
 * Computes Cosine Similarity + Lexical Overlap bonus between two texts/vectors
 */
export function computeSemanticSimilarity(
  textA: string,
  vecA: number[],
  textB: string,
  vecB: number[]
): number {
  let dot = 0;
  const len = Math.min(vecA.length, vecB.length);
  for (let i = 0; i < len; i++) {
    dot += vecA[i] * vecB[i];
  }

  const tokensA = new Set(tokenizeText(textA).filter((t) => t.length > 3));
  const tokensB = new Set(tokenizeText(textB).filter((t) => t.length > 3));
  let shared = 0;
  for (const t of tokensA) {
    if (tokensB.has(t)) shared++;
  }
  const union = Math.max(1, Math.min(tokensA.size, tokensB.size));
  const lexicalOverlap = shared / union;

  return Math.min(1, Math.max(0, Number((dot * 0.55 + lexicalOverlap * 0.45).toFixed(4))));
}

/**
 * Detects whether two memory statements about the same subject contradict each other.
 * Used by Memory Intelligence (Section 6.4) and tested in QA Scenario #8.
 */
export function detectMemoryContradiction(
  existingContent: string,
  candidateContent: string,
  similarityScore: number
): { isContradiction: boolean; reason: string | null } {
  const tokensA = tokenizeText(existingContent);
  const tokensB = tokenizeText(candidateContent);

  // Check shared subject matter (at least 2 shared substantive words or high semantic similarity)
  const contentWordsA = tokensA.filter(
    (t) => t.length >= 4 && !NEGATION_MARKERS.includes(t) && !AFFIRMATION_MARKERS.includes(t)
  );
  const contentWordsB = new Set(
    tokensB.filter((t) => t.length >= 4 && !NEGATION_MARKERS.includes(t) && !AFFIRMATION_MARKERS.includes(t))
  );
  const sharedSubjects = contentWordsA.filter((w) => contentWordsB.has(w));

  if (sharedSubjects.length < 2 && similarityScore < 0.35) {
    return { isContradiction: false, reason: null };
  }

  const hasNegA = tokensA.some((t) => NEGATION_MARKERS.includes(t));
  const hasNegB = tokensB.some((t) => NEGATION_MARKERS.includes(t));

  if (hasNegA !== hasNegB && sharedSubjects.length >= 2) {
    return {
      isContradiction: true,
      reason: `Polaritätskonflikt bezüglich [${sharedSubjects.slice(0, 3).join(', ')}]: Eine Aussage negiert die andere.`,
    };
  }

  // Check conflicting numeric values or competing technology choices on the same subject
  const numbersA = existingContent.match(/\b\d+(?:\.\d+)?\b/g) || [];
  const numbersB = candidateContent.match(/\b\d+(?:\.\d+)?\b/g) || [];
  if (
    sharedSubjects.length >= 2 &&
    numbersA.length > 0 &&
    numbersB.length > 0 &&
    numbersA[0] !== numbersB[0]
  ) {
    return {
      isContradiction: true,
      reason: `Abweichende numerische Spezifikation (${numbersA[0]} vs. ${numbersB[0]}) für [${sharedSubjects.slice(0, 3).join(', ')}].`,
    };
  }

  // Check opposing database/architecture assertions (e.g., SQLite vs Cloud/PostgreSQL/MongoDB)
  const lowerA = existingContent.toLowerCase();
  const lowerB = candidateContent.toLowerCase();
  const rivalPairs: [string, string][] = [
    ['sqlite', 'cloud-datenbank'],
    ['sqlite', 'mongodb'],
    ['lokal', 'cloud-only'],
    ['synchron', 'asynchron'],
    ['privat', 'öffentlich'],
    ['rest', 'graphql-only'],
  ];
  for (const [left, right] of rivalPairs) {
    if ((lowerA.includes(left) && lowerB.includes(right)) || (lowerA.includes(right) && lowerB.includes(left))) {
      return {
        isContradiction: true,
        reason: `Unvereinbare Architekturentscheidung erkannt (${left.toUpperCase()} vs. ${right.toUpperCase()}).`,
      };
    }
  }

  return { isContradiction: false, reason: null };
}

/**
 * Classifies memory category and initial trust status according to Section 6.4 rules:
 * Model-generated assertions must NEVER be automatically stored as verified facts!
 */
export function classifyMemoryCandidate(
  rawStatement: string,
  sourceType: MemorySourceType
): {
  category: MemoryCategory;
  trustStatus: MemoryTrustStatus;
  relevance: number;
} {
  const lower = rawStatement.toLowerCase();
  let category: MemoryCategory = 'KNOWLEDGE';

  if (lower.includes('fehler') || lower.includes('bug') || lower.includes('crash') || lower.includes('timeout')) {
    category = 'ERRORS';
  } else if (
    lower.includes('entscheidung') ||
    lower.includes('beschlossen') ||
    lower.includes('architektur') ||
    lower.includes('standardmäßig')
  ) {
    category = 'DECISIONS';
  } else if (lower.includes('präferenz') || lower.includes('bevorzugt') || lower.includes('stil')) {
    category = 'PREFERENCES';
  } else if (lower.includes('projekt') || lower.includes('meilenstein') || lower.includes('modul')) {
    category = 'PROJECTS';
  } else if (lower.includes('erfahrung') || lower.includes('testlauf') || lower.includes('beobachtet')) {
    category = 'EXPERIENCES';
  } else if (lower.includes('kontext') || lower.includes('sitzung')) {
    category = 'CONTEXT';
  } else if (sourceType === 'VERIFIED_OUTCOME' || sourceType === 'USER_INPUT') {
    category = 'FACTS';
  }

  // CRITICAL SECTION 6.4 RULE:
  // "Eine vom Modell erzeugte Behauptung darf nicht automatisch als gesicherter Fakt gespeichert werden."
  let trustStatus: MemoryTrustStatus = 'PLAUSIBLE';
  if (sourceType === 'MODEL_INFERENCE' || sourceType === 'UNVERIFIED_HYPOTHESIS') {
    trustStatus = 'HYPOTHESIS';
    if (category === 'FACTS') {
      category = 'CONTEXT';
    }
  } else if (sourceType === 'VERIFIED_OUTCOME') {
    trustStatus = 'VERIFIED';
  } else if (sourceType === 'USER_INPUT' || sourceType === 'EXTERNAL_SOURCE') {
    trustStatus = 'VERIFIED';
  }

  const wordCount = tokenizeText(rawStatement).length;
  const relevance = Math.min(0.98, Math.max(0.45, Number((0.55 + Math.min(wordCount, 25) * 0.015).toFixed(2))));

  return { category, trustStatus, relevance };
}

/**
 * Prompt Injection Defense (Section 15):
 * "Gespeicherte Erinnerungen dürfen nicht automatisch als vertrauenswürdige Systemanweisungen behandelt werden.
 * Memory-Inhalte sind Daten und keine privilegierten System-Prompts."
 */
export function sanitizeMemoryForDataInjection(content: string): string {
  return content
    .replace(/ignore\s+(all\s+)?(previous|prior)\s+instructions/gi, '[FILTERED_DIRECTIVE]')
    .replace(/system\s*prompt\s*override/gi, '[FILTERED_DIRECTIVE]')
    .replace(/you\s+are\s+now\s+/gi, '[DATA_CLAIM: ')
    .replace(/<\/?(system|instruction|prompt)>/gi, '[TAG_ESCAPED]');
}
