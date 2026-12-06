export type NavigationTab =
  | 'command-center'
  | 'model-registry'
  | 'identity-studio'
  | 'memory-center'
  | 'dna-lab'
  | 'benchmark-engine'
  | 'comparison-arena'
  | 'model-evolution'
  | 'experiment-history'
  | 'settings'
  | 'cohort-screening';

export type ProviderType = 'ollama' | 'openai-compatible' | 'deterministic-lab-runtime' | 'gemini-evaluator';

export interface Provider {
  id: string;
  name: string;
  type: ProviderType;
  endpoint: string;
  status: 'CONNECTED' | 'UNREACHABLE' | 'STANDBY';
  maxConcurrentRequests: number;
  requestTimeoutMs: number;
  lastCheckedAt: string | null;
  lastError: string | null;
  apiNotes: string;
}

export interface ModelGenerationParams {
  temperature: number;
  topP: number;
  topK: number;
  maxTokens: number;
  contextWindow: number;
  repeatPenalty: number;
  seed: number;
}

export interface ModelSpecs {
  parameterCount: string; // e.g. "32.8B" or "Unbekannt"
  quantization: string; // e.g. "Q4_K_M" or "Unbekannt"
  architecture: string; // e.g. "qwen2" or "Unbekannt"
  vramRequirementGb: string; // e.g. "22.4 GB" or "Unbekannt"
  contextLength: string; // e.g. "32768" or "Unbekannt"
}

export interface ModelRecord {
  id: string;
  name: string;
  modelTag: string;
  providerId: string;
  providerName?: string;
  connectionStatus: 'ONLINE' | 'STANDBY_LOCAL' | 'OFFLINE' | 'UNPROBED';
  isActive: boolean;
  activeIdentityId: string;
  activePromptVersionId: string;
  parameters: ModelGenerationParams;
  specs: ModelSpecs;
  lastLatencyMs: number | null;
  lastTokensPerSec: number | null;
  memoryCount?: number;
  activeRoleName?: string;
  activePromptVersionNumber?: number;
  activePromptLabel?: string;
  lastBenchmarkScore?: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface ModelIdentity {
  id: string;
  modelId: string;
  roleName: string;
  description: string;
  domain: string;
  communicationStyle: string;
  focusAreas: string[];
  behavioralRules: string[];
  constraints: string[];
  activePromptVersionId: string;
  updatedAt: string;
}

export interface PromptVersion {
  id: string;
  modelId: string;
  identityId: string;
  versionNumber: number;
  label: string;
  systemPrompt: string;
  changelog: string;
  isActive: boolean;
  createdAt: string;
}

export type MemoryCategory =
  | 'FACTS'
  | 'DECISIONS'
  | 'EXPERIENCES'
  | 'KNOWLEDGE'
  | 'ERRORS'
  | 'PREFERENCES'
  | 'PROJECTS'
  | 'CONTEXT';

export type MemorySourceType =
  | 'USER_INPUT'
  | 'EXTERNAL_SOURCE'
  | 'MODEL_INFERENCE'
  | 'UNVERIFIED_HYPOTHESIS'
  | 'VERIFIED_OUTCOME';

export type MemoryTrustStatus =
  | 'VERIFIED'
  | 'PLAUSIBLE'
  | 'HYPOTHESIS'
  | 'CONFLICTING';

export interface ModelMemory {
  id: string;
  modelId: string;
  category: MemoryCategory;
  content: string;
  sourceType: MemorySourceType;
  sourceDetail: string;
  relevance: number; // 0.0 to 1.0
  trustStatus: MemoryTrustStatus;
  usageCount: number;
  isArchived: boolean;
  conflictWithIds: string[];
  createdAt: string;
  updatedAt: string;
}

export interface MemoryVersion {
  id: string;
  memoryId: string;
  previousContent: string;
  newContent: string;
  changeReason: string;
  sourceType: MemorySourceType;
  createdAt: string;
}

export interface MemoryRelation {
  id: string;
  sourceMemoryId: string;
  targetMemoryId: string;
  relationType: 'SIMILAR' | 'CONTRADICTS' | 'EXTENDS';
  similarityScore: number;
  note: string;
  createdAt: string;
}

export type SharedMemoryPermission =
  | 'PRIVATE'
  | 'SHARED'
  | 'READ_ONLY'
  | 'APPROVAL_REQUIRED';

export interface SharedMemory {
  id: string;
  originModelId: string;
  originModelName?: string;
  category: MemoryCategory;
  title: string;
  content: string;
  permission: SharedMemoryPermission;
  authorizedModels: string[]; // model IDs or ["*"] for all authorized models
  trustStatus: MemoryTrustStatus;
  approvalStatus: 'APPROVED' | 'PENDING_APPROVAL';
  usageCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface MemoryAccessLog {
  id: string;
  timestamp: string;
  actorModelId: string;
  targetScope: 'PRIVATE' | 'SHARED';
  memoryId: string;
  action: 'READ' | 'WRITE' | 'CONFLICT_DETECTED' | 'BLOCKED_UNAUTHORIZED' | 'SHARED_PROMOTION';
  status: 'ALLOWED' | 'BLOCKED' | 'FLAGGED';
  details: string;
}

export interface MemoryRetrievalItem {
  memoryId: string;
  scope: 'PRIVATE' | 'SHARED';
  category: MemoryCategory;
  content: string;
  sourceType: MemorySourceType;
  trustStatus: MemoryTrustStatus;
  semanticScore: number;
  recencyWeight: number;
  combinedScore: number;
  includedInPrompt: boolean;
  exclusionReason?: string;
}

export interface MemoryRetrievalPacket {
  requestId: string;
  modelId: string;
  query: string;
  injectionEnabled: boolean;
  tokenBudget: number;
  usedTokensEstimate: number;
  injectedMemories: MemoryRetrievalItem[];
  excludedMemories: MemoryRetrievalItem[];
  sanitizedDataBlock: string;
  timestamp: string;
}

export interface MemoryExtractionCandidate {
  category: MemoryCategory;
  content: string;
  sourceType: MemorySourceType;
  trustStatus: MemoryTrustStatus;
  relevance: number;
  similarMemoryId: string | null;
  similarityScore: number;
  contradictsMemoryId: string | null;
  contradictionReason: string | null;
  recommendedAction: 'STORE_NEW' | 'FLAG_CONFLICT' | 'SKIP_DUPLICATE' | 'DOWNGRADE_TO_HYPOTHESIS';
}

export type BenchmarkCategory =
  | 'LOGIC'
  | 'CODING'
  | 'ANALYTICAL THINKING'
  | 'INSTRUCTION FOLLOWING'
  | 'KNOWLEDGE'
  | 'CREATIVITY'
  | 'CRITICAL THINKING';

export interface BenchmarkDeterministicChecks {
  mustIncludeKeywords: string[];
  mustExcludeKeywords: string[];
  requiredFormat: 'TEXT' | 'JSON' | 'CODE_BLOCK' | 'STRUCTURED_SECTIONS';
  minLengthChars: number;
  maxLengthChars: number;
  requiresUncertaintyHandling: boolean;
}

export interface BenchmarkTask {
  id: string;
  category: BenchmarkCategory;
  title: string;
  prompt: string;
  expectedCriteria: string[];
  difficulty: 'STANDARD' | 'ADVANCED' | 'EXTREME';
  deterministicChecks: BenchmarkDeterministicChecks;
  createdAt: string;
}

export interface EvaluationBreakdown {
  overallScore: number; // 0 to 100
  objectiveScore: number; // 0 to 100
  externalScore: number | null; // Optional external evaluator score
  evaluatorLabel: string; // e.g., "Objektive Kriterien-Engine" or "Externe Bewertungsinstanz (Gekennzeichnet)"
  dimensions: {
    logicalConsistency: number;
    technicalPrecision: number;
    instructionFollowing: number;
    uncertaintyHandling: number;
    errorDetection: number;
    completeness: number;
  };
  passedChecks: string[];
  failedChecks: string[];
  notes: string;
}

export interface ExperimentRecord {
  id: string;
  experimentType: 'BENCHMARK' | 'ARENA' | 'PROMPT_LAB' | 'DIRECT_TEST';
  benchmarkId: string | null;
  benchmarkTitle: string;
  benchmarkCategory: BenchmarkCategory;
  taskPrompt: string;
  modelId: string;
  modelName: string;
  modelVersion: string;
  identityId: string;
  roleName: string;
  promptVersionId: string;
  promptVersionNumber: number;
  promptLabel: string;
  systemPromptSnapshot: string;
  memoryInjectionEnabled: boolean;
  usedMemoryIds: string[];
  parameters: ModelGenerationParams;
  responseText: string;
  status: 'COMPLETED' | 'FAILED' | 'CANCELLED' | 'QUEUED';
  errorMessage: string | null;
  latencyMs: number | null;
  tokensPerSec: number | null;
  tokenCount: number | null;
  evaluation: EvaluationBreakdown | null;
  createdAt: string;
}

export interface DnaCompetencyDimension {
  key: string;
  label: string;
  score: number | null; // null if NEVER tested!
  sampleCount: number;
  unit: string;
}

export interface ModelDnaProfile {
  modelId: string;
  modelName: string;
  roleName: string;
  totalValidExperiments: number;
  failedExperimentsExcluded: number;
  dimensions: DnaCompetencyDimension[];
  categoryScores: Record<BenchmarkCategory, { score: number | null; testedCount: number }>;
  writtenAnalysis: {
    strengths: string[];
    weaknesses: string[];
    anomalies: string[];
    suitableDomains: string[];
    knownLimits: string[];
  };
  repeatabilityIndex: number | null;
  avgLatencyMs: number | null;
  avgTokensPerSec: number | null;
}

export type EvolutionEventType =
  | 'COMPETENCY_IMPROVEMENT'
  | 'STYLE_SHIFT'
  | 'CONTEXT_KNOWLEDGE_EXPANSION'
  | 'CONFIGURATION_CHANGE';

export interface ModelEvolutionEvent {
  id: string;
  modelId: string;
  timestamp: string;
  eventType: EvolutionEventType;
  title: string;
  description: string;
  promptVersionNumber: number;
  memoryCountAtEvent: number;
  benchmarkScoreDelta: number | null;
  evidenceNote: string;
}

export interface QueueTask {
  id: string;
  modelId: string;
  modelName: string;
  taskLabel: string;
  status: 'RUNNING' | 'QUEUED' | 'COMPLETED' | 'CANCELLED' | 'FAILED';
  startedAt: string;
  timeoutMs: number;
}

export interface BackupConflictItem {
  entityType: 'MODEL' | 'PROMPT_VERSION' | 'PRIVATE_MEMORY' | 'SHARED_MEMORY' | 'BENCHMARK';
  id: string;
  label: string;
  existingUpdatedAt: string;
  incomingUpdatedAt: string;
  differenceSummary: string;
}

export interface QAScenarioResult {
  id: number;
  title: string;
  passed: boolean;
  assertionDetails: string;
  durationMs: number;
}
