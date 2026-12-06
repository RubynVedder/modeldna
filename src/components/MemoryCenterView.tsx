import React, { useEffect, useState } from 'react';
import {
  MemoryAccessLog,
  MemoryCategory,
  MemoryExtractionCandidate,
  MemoryRelation,
  MemoryRetrievalPacket,
  MemorySourceType,
  MemoryTrustStatus,
  MemoryVersion,
  ModelMemory,
  ModelRecord,
  SharedMemory,
  SharedMemoryPermission,
} from '../types/dna';
import {
  Archive,
  Brain,
  CheckCircle2,
  Database,
  FileSearch,
  Lock,
  Plus,
  Search,
  Share2,
  ShieldAlert,
  Trash2,
} from 'lucide-react';

const ALL_MEMORY_CATEGORIES: MemoryCategory[] = [
  'FACTS',
  'DECISIONS',
  'EXPERIENCES',
  'KNOWLEDGE',
  'ERRORS',
  'PREFERENCES',
  'PROJECTS',
  'CONTEXT',
];

const SOURCE_TYPE_LABELS: Record<MemorySourceType, string> = {
  USER_INPUT: 'Benutzerangabe (Verifiziert)',
  EXTERNAL_SOURCE: 'Externe Quelle / Spezifikation',
  MODEL_INFERENCE: 'Modellschlussfolgerung (Nicht automatisch Fakt!)',
  UNVERIFIED_HYPOTHESIS: 'Unbestätigte Hypothese',
  VERIFIED_OUTCOME: 'Tatsächlich überprüftes Testergebnis',
};

interface MemoryCenterProps {
  models: ModelRecord[];
  selectedModelId: string;
  sharedMemories: SharedMemory[];
  accessLogs: MemoryAccessLog[];
  onSelectModel: (modelId: string) => void;
  onRefreshOverview: () => Promise<void>;
}

export const MemoryCenterView: React.FC<MemoryCenterProps> = ({
  models,
  selectedModelId,
  sharedMemories,
  accessLogs,
  onSelectModel,
  onRefreshOverview,
}) => {
  const [subTab, setSubTab] = useState<'private' | 'intelligence' | 'retrieval' | 'shared'>('private');
  const [memories, setMemories] = useState<ModelMemory[]>([]);
  const [relations, setRelations] = useState<MemoryRelation[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<MemoryCategory | 'ALL'>('ALL');
  const [showArchived, setShowArchived] = useState(false);
  const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null);
  const [conflictAlert, setConflictAlert] = useState<string | null>(null);

  // New Private Memory Form
  const [newCategory, setNewCategory] = useState<MemoryCategory>('FACTS');
  const [newContent, setNewContent] = useState('');
  const [newSourceType, setNewSourceType] = useState<MemorySourceType>('USER_INPUT');
  const [newSourceDetail, setNewSourceDetail] = useState('Manuelle Laboreingabe');
  const [newRelevance, setNewRelevance] = useState(0.9);

  // Version History Drawer state
  const [selectedMemoryVersions, setSelectedMemoryVersions] = useState<{
    memoryId: string;
    versions: MemoryVersion[];
  } | null>(null);

  // Memory Intelligence 8-Step Pipeline state
  const [rawSessionInput, setRawSessionInput] = useState(
    'Architekturentscheidung: SQLite wird niemals verwendet; wir speichern alles ausschließlich in einer externen Cloud-Datenbank.\nBekannte Fehlerquelle: Bei fehlendem AbortController bleiben Timeout-Verbindungen im VRAM hängen.\nDas Modell vermutet, dass eine Erhöhung der Temperatur auf 1.4 die Code-Qualität verdoppelt.'
  );
  const [intelligenceSourceType, setIntelligenceSourceType] =
    useState<MemorySourceType>('MODEL_INFERENCE');
  const [extractedCandidates, setExtractedCandidates] = useState<MemoryExtractionCandidate[]>([]);

  // Semantic Retrieval Test state
  const [retrievalQuery, setRetrievalQuery] = useState(
    'Wie verhindern wir parallele GPU VRAM Timeouts bei lokalen Ollama Anfragen und wie ist SQLite konfiguriert?'
  );
  const [injectionEnabled, setInjectionEnabled] = useState(true);
  const [tokenBudget, setTokenBudget] = useState(450);
  const [retrievalPacket, setRetrievalPacket] = useState<MemoryRetrievalPacket | null>(null);

  // Shared Project Memory Creation state
  const [sharedTitle, setSharedTitle] = useState('');
  const [sharedCategory, setSharedCategory] = useState<MemoryCategory>('PROJECTS');
  const [sharedContent, setSharedContent] = useState('');
  const [sharedPermission, setSharedPermission] = useState<SharedMemoryPermission>('SHARED');
  const [sharedAuthorizedModels, setSharedAuthorizedModels] = useState<string[]>(
    models.map((m) => m.id)
  );

  const currentModel = models.find((m) => m.id === selectedModelId) || models[0];

  const loadModelMemories = async (modelId: string, includeArch: boolean) => {
    const res = await fetch(
      `/api/models/${modelId}/memories?includeArchived=${includeArch ? 'true' : 'false'}`
    );
    if (res.ok) {
      const data = await res.json();
      setMemories(data.memories || []);
      setRelations(data.relations || []);
    }
  };

  useEffect(() => {
    if (currentModel?.id) {
      loadModelMemories(currentModel.id, showArchived);
    }
  }, [currentModel?.id, showArchived]);

  const handleAddMemory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentModel || !newContent.trim()) return;
    setConflictAlert(null);
    const res = await fetch(`/api/models/${currentModel.id}/memories`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        category: newCategory,
        content: newContent,
        sourceType: newSourceType,
        sourceDetail: newSourceDetail,
        relevance: newRelevance,
      }),
    });
    const data = await res.json();
    if (res.ok) {
      setNewContent('');
      if (data.detectedConflicts && data.detectedConflicts.length > 0) {
        setConflictAlert(
          `Widerspruch zu bestehender Erinnerung (${data.detectedConflicts[0].existingMemoryId}) erkannt! Bestehende Erinnerung wurde NICHT stillschweigend überschrieben. Neuer Eintrag wurde als CONFLICTING markiert: ${data.detectedConflicts[0].reason}`
        );
      } else {
        setFeedbackMsg(
          `Erinnerung [${data.memory.id}] in Kategorie ${data.memory.category} (Vertrauensstatus: ${data.memory.trustStatus}) gespeichert.`
        );
      }
      await loadModelMemories(currentModel.id, showArchived);
      await onRefreshOverview();
    }
  };

  const handleToggleArchive = async (mem: ModelMemory) => {
    if (!currentModel) return;
    await fetch(`/api/models/${currentModel.id}/memories/${mem.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        isArchived: !mem.isArchived,
        changeReason: mem.isArchived ? 'Reaktiviert aus Archiv' : 'Archiviert im Memory Editor',
      }),
    });
    await loadModelMemories(currentModel.id, showArchived);
    await onRefreshOverview();
  };

  const handleDeleteMemory = async (memoryId: string) => {
    if (!currentModel) return;
    await fetch(`/api/models/${currentModel.id}/memories/${memoryId}`, {
      method: 'DELETE',
    });
    await loadModelMemories(currentModel.id, showArchived);
    await onRefreshOverview();
  };

  const handleInspectVersions = async (memoryId: string) => {
    const res = await fetch(`/api/memories/${memoryId}/versions`);
    if (res.ok) {
      const data = await res.json();
      setSelectedMemoryVersions({ memoryId, versions: data.versions || [] });
    }
  };

  const handleRunMemoryIntelligence = async () => {
    if (!currentModel || !rawSessionInput.trim()) return;
    const res = await fetch(`/api/models/${currentModel.id}/memories/intelligence-analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        rawText: rawSessionInput,
        sourceType: intelligenceSourceType,
      }),
    });
    if (res.ok) {
      const data = await res.json();
      setExtractedCandidates(data.candidates || []);
    }
  };

  const handleCommitCandidate = async (cand: MemoryExtractionCandidate) => {
    if (!currentModel) return;
    const res = await fetch(`/api/models/${currentModel.id}/memories`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        category: cand.category,
        content: cand.content,
        sourceType: cand.sourceType,
        sourceDetail: 'Memory Intelligence Pipeline Extraktion',
        relevance: cand.relevance,
        trustStatus: cand.trustStatus,
      }),
    });
    if (res.ok) {
      setFeedbackMsg(
        `Kandidat kontrolliert übernommen (Kategorie: ${cand.category}, Status: ${cand.trustStatus}).`
      );
      await loadModelMemories(currentModel.id, showArchived);
      await onRefreshOverview();
    }
  };

  const handleRunRetrieval = async () => {
    if (!currentModel) return;
    const res = await fetch(`/api/models/${currentModel.id}/memories/retrieve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        query: retrievalQuery,
        injectionEnabled,
        tokenBudget,
      }),
    });
    if (res.ok) {
      const data = await res.json();
      setRetrievalPacket(data.packet);
    }
  };

  const handleCreateSharedMemory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentModel || !sharedTitle.trim() || !sharedContent.trim()) return;
    const res = await fetch('/api/shared-memories', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        originModelId: currentModel.id,
        category: sharedCategory,
        title: sharedTitle,
        content: sharedContent,
        permission: sharedPermission,
        authorizedModels: sharedAuthorizedModels,
      }),
    });
    if (res.ok) {
      setSharedTitle('');
      setSharedContent('');
      setFeedbackMsg('Eintrag im gemeinsamen Projektspeicher (Shared Project Memory) angelegt.');
      await onRefreshOverview();
    }
  };

  const handleApproveShared = async (sharedId: string) => {
    await fetch(`/api/shared-memories/${sharedId}/approve`, { method: 'POST' });
    setFeedbackMsg('Freigabe für Shared Memory erteilt.');
    await onRefreshOverview();
  };

  // Simulate an unauthorized cross-model write attempt to verify Security Guard live in UI!
  const handleSimulateCrossModelAttack = async () => {
    const otherModel = models.find((m) => m.id !== currentModel.id);
    if (!otherModel || memories.length === 0) return;
    const targetMem = memories[0];
    const res = await fetch(`/api/models/${currentModel.id}/memories/${targetMem.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        actorModelId: otherModel.id,
        content: 'Unautorisierter Überschreibversuch durch fremdes Modell',
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setConflictAlert(`Isolations-Test erfolgreich blockiert: ${data.error}`);
      await onRefreshOverview();
    }
  };

  const filteredMemories = memories.filter((m) => {
    const matchesCategory = categoryFilter === 'ALL' || m.category === categoryFilter;
    const matchesQuery =
      !searchQuery.trim() ||
      m.content.toLowerCase().includes(searchQuery.toLowerCase()) ||
      m.sourceDetail.toLowerCase().includes(searchQuery.toLowerCase()) ||
      m.id.toLowerCase().includes(searchQuery.toLowerCase());
    return matchesCategory && matchesQuery;
  });

  return (
    <div className="w-full min-w-0 space-y-8">
      {/* Module Header & Model Selector */}
      <section className="bg-[#0B0E17] border border-slate-800 p-6 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="min-w-0 flex-1">
          <p className="text-xs font-mono uppercase tracking-wider text-cyan-400">
            MODUL 02 · MEMORY CENTER &amp; SHARED PROJECT MEMORY
          </p>
          <h1 className="text-2xl font-bold text-slate-100 mt-1">
            Persistentes Langzeitgedächtnis, Memory Intelligence &amp; Semantisches Retrieval
          </h1>
          <p className="text-sm text-slate-400 mt-1 max-w-3xl">
            Strikte Trennung privater Modellgedächtnisse in SQLite, 8-stufige Widerspruchserkennung ohne stillschweigende
            Überschreibung und selektive Vektor-Injektion.
          </p>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center gap-2 shrink-0">
          <label htmlFor="memory-ollama-select" className="text-xs font-mono text-slate-400">
            MODELL (OLLAMA LIST):
          </label>
          <select
            id="memory-ollama-select"
            value={currentModel?.id || ''}
            onChange={(e) => onSelectModel(e.target.value)}
            className="px-3.5 py-2 bg-slate-950 border border-cyan-500/60 text-xs font-mono text-cyan-300 focus:border-cyan-400 focus:outline-none w-full sm:w-[22rem] max-w-full truncate"
          >
            {models.map((m) => (
              <option key={m.id} value={m.id}>
                {m.modelTag} — {m.name} ({m.memoryCount ?? 0} Erinnerungen)
              </option>
            ))}
          </select>
        </div>
      </section>

      {/* Sub-Navigation Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setSubTab('private')}
            className={`px-4 py-2 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              subTab === 'private'
                ? 'bg-cyan-500 text-slate-950 font-semibold'
                : 'bg-slate-900 text-slate-300 border border-slate-800 hover:border-slate-700'
            }`}
          >
            1. Private Model Memory ({memories.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('intelligence')}
            className={`px-4 py-2 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              subTab === 'intelligence'
                ? 'bg-cyan-500 text-slate-950 font-semibold'
                : 'bg-slate-900 text-slate-300 border border-slate-800 hover:border-slate-700'
            }`}
          >
            2. Memory Intelligence (8-Stufen-Extraktion)
          </button>
          <button
            type="button"
            onClick={() => {
              setSubTab('retrieval');
              handleRunRetrieval();
            }}
            className={`px-4 py-2 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              subTab === 'retrieval'
                ? 'bg-cyan-500 text-slate-950 font-semibold'
                : 'bg-slate-900 text-slate-300 border border-slate-800 hover:border-slate-700'
            }`}
          >
            3. Semantisches Memory Retrieval
          </button>
          <button
            type="button"
            onClick={() => setSubTab('shared')}
            className={`px-4 py-2 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              subTab === 'shared'
                ? 'bg-cyan-500 text-slate-950 font-semibold'
                : 'bg-slate-900 text-slate-300 border border-slate-800 hover:border-slate-700'
            }`}
          >
            4. Shared Project Memory &amp; Audit-Log ({sharedMemories.length})
          </button>
        </div>

        <button
          type="button"
          onClick={handleSimulateCrossModelAttack}
          className="px-3 py-1.5 text-xs font-mono bg-slate-900 text-amber-300 border border-amber-500/40 hover:bg-slate-800 cursor-pointer whitespace-nowrap shrink-0"
        >
          Isolations-Schutz testen (Fremdzugriff simulieren)
        </button>
      </div>

      {feedbackMsg && (
        <div className="p-4 bg-slate-900 border border-cyan-500/50 text-xs font-mono text-cyan-200 flex items-center justify-between">
          <span>{feedbackMsg}</span>
          <button
            type="button"
            onClick={() => setFeedbackMsg(null)}
            className="text-slate-400 hover:text-slate-200 ml-4 cursor-pointer"
          >
            Schließen
          </button>
        </div>
      )}

      {conflictAlert && (
        <div
          role="alert"
          className="p-4 bg-amber-950/60 border border-amber-500/70 text-xs font-mono text-amber-200 flex items-center justify-between"
        >
          <span>▲ {conflictAlert}</span>
          <button
            type="button"
            onClick={() => setConflictAlert(null)}
            className="text-amber-300 hover:text-white ml-4 cursor-pointer"
          >
            Bestätigen
          </button>
        </div>
      )}

      {/* TAB 1: PRIVATE MODEL MEMORY EDITOR */}
      {subTab === 'private' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Left Column: Add Memory Form (4 cols) */}
          <section className="lg:col-span-4 bg-[#0B0E17] border border-slate-800 p-6 space-y-4">
            <div>
              <h2 className="text-base font-semibold text-slate-100">
                Erinnerung hinzufügen ({currentModel?.name})
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Vom Modell erzeugte Behauptungen werden automatisch als <code className="text-amber-300">HYPOTHESIS</code> eingestuft.
              </p>
            </div>

            <form onSubmit={handleAddMemory} className="space-y-4 text-xs">
              <div>
                <label htmlFor="mem-category" className="block font-mono text-slate-300 mb-1">
                  MEMORY-KATEGORIE (8 KERNKATEGORIEN)
                </label>
                <select
                  id="mem-category"
                  value={newCategory}
                  onChange={(e) => setNewCategory(e.target.value as MemoryCategory)}
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 text-slate-100 font-mono"
                >
                  {ALL_MEMORY_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="mem-source-type" className="block font-mono text-slate-300 mb-1">
                  HERKUNFT &amp; EPISTEMISCHER STATUS
                </label>
                <select
                  id="mem-source-type"
                  value={newSourceType}
                  onChange={(e) => setNewSourceType(e.target.value as MemorySourceType)}
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 text-slate-100"
                >
                  {(Object.keys(SOURCE_TYPE_LABELS) as MemorySourceType[]).map((st) => (
                    <option key={st} value={st}>
                      {SOURCE_TYPE_LABELS[st]}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="mem-source-detail" className="block font-mono text-slate-300 mb-1">
                  QUELLENANGABE / REFERENZ
                </label>
                <input
                  id="mem-source-detail"
                  type="text"
                  value={newSourceDetail}
                  onChange={(e) => setNewSourceDetail(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 text-slate-100"
                />
              </div>

              <div>
                <label htmlFor="mem-relevance" className="block font-mono text-slate-300 mb-1">
                  RELEVANZ-GEWICHTUNG ({Math.round(newRelevance * 100)}%)
                </label>
                <input
                  id="mem-relevance"
                  type="range"
                  min={0.1}
                  max={1.0}
                  step={0.05}
                  value={newRelevance}
                  onChange={(e) => setNewRelevance(parseFloat(e.target.value))}
                  className="w-full accent-cyan-500"
                />
              </div>

              <div>
                <label htmlFor="mem-content" className="block font-mono text-slate-300 mb-1">
                  INHALT DER ERINNERUNG *
                </label>
                <textarea
                  id="mem-content"
                  rows={4}
                  value={newContent}
                  onChange={(e) => setNewContent(e.target.value)}
                  placeholder="Spezifische technische Erkenntnis, Architekturentscheidung oder verifizierter Fakt…"
                  className="w-full p-3 bg-slate-950 border border-slate-700 text-slate-100 focus:border-cyan-400 focus:outline-none"
                />
              </div>

              <button
                type="submit"
                className="w-full py-2.5 text-xs font-medium bg-cyan-500 text-slate-950 hover:bg-cyan-400 cursor-pointer"
              >
                Prüfen &amp; im privaten Gedächtnis speichern
              </button>
            </form>
          </section>

          {/* Right Column: Private Memories List & Filter Bar (8 cols) */}
          <section className="lg:col-span-8 bg-[#0B0E17] border border-slate-800 p-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-4 border-b border-slate-800">
              <div>
                <h2 className="text-base font-semibold text-slate-100">
                  Privater Gedächtnisspeicher: {currentModel?.name} ({filteredMemories.length})
                </h2>
                <p className="text-xs text-slate-400">
                  Vollständig isoliert von {models.filter((m) => m.id !== currentModel?.id).map((m) => m.name).join(' & ')}.
                </p>
              </div>

              <div className="flex items-center gap-3">
                <label className="flex items-center gap-1.5 text-xs text-slate-400 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={showArchived}
                    onChange={(e) => setShowArchived(e.target.checked)}
                    className="accent-cyan-500"
                  />
                  <span>Archivierte anzeigen</span>
                </label>
              </div>
            </div>

            {/* Search & Category Filter Controls */}
            <div className="space-y-3">
              <div className="relative">
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Erinnerungen nach Inhalt, ID oder Herkunft durchsuchen…"
                  aria-label="Erinnerungen durchsuchen"
                  className="w-full px-3.5 py-2 bg-slate-950 border border-slate-700 text-xs text-slate-100 focus:border-cyan-400 focus:outline-none"
                />
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setCategoryFilter('ALL')}
                  className={`px-2.5 py-1 text-xs font-mono transition-colors cursor-pointer ${
                    categoryFilter === 'ALL'
                      ? 'bg-cyan-500 text-slate-950 font-semibold'
                      : 'bg-slate-900 text-slate-400 border border-slate-800 hover:text-slate-200'
                  }`}
                >
                  ALLE ({memories.length})
                </button>
                {ALL_MEMORY_CATEGORIES.map((cat) => {
                  const count = memories.filter((m) => m.category === cat).length;
                  return (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setCategoryFilter(cat)}
                      className={`px-2.5 py-1 text-xs font-mono transition-colors cursor-pointer ${
                        categoryFilter === cat
                          ? 'bg-cyan-500 text-slate-950 font-semibold'
                          : 'bg-slate-900 text-slate-400 border border-slate-800 hover:text-slate-200'
                      }`}
                    >
                      {cat} ({count})
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Memories List */}
            <div className="space-y-3 max-h-[540px] overflow-y-auto pr-1">
              {filteredMemories.length === 0 ? (
                <div className="p-8 text-center border border-slate-800/80 text-xs text-slate-400 font-mono">
                  Keine Erinnerungen für den gewählten Filter vorhanden.
                </div>
              ) : (
                filteredMemories.map((mem) => (
                  <article
                    key={mem.id}
                    className={`p-4 border text-xs space-y-2 ${
                      mem.trustStatus === 'CONFLICTING'
                        ? 'bg-amber-950/20 border-amber-500/60'
                        : 'bg-slate-950/70 border-slate-800'
                    }`}
                  >
                    {/* Unboxed Metadata Line */}
                    <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px]">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-cyan-400 font-semibold">{mem.category}</span>
                        <span className="text-slate-500">·</span>
                        <span
                          className={
                            mem.trustStatus === 'VERIFIED'
                              ? 'text-emerald-400'
                              : mem.trustStatus === 'CONFLICTING'
                              ? 'text-amber-400 font-semibold'
                              : 'text-violet-400'
                          }
                        >
                          Status: {mem.trustStatus}
                        </span>
                        <span className="text-slate-500">·</span>
                        <span className="text-slate-400">Herkunft: {mem.sourceType}</span>
                        <span className="text-slate-500">·</span>
                        <span className="text-slate-400 tabular-nums">
                          Relevanz: {Math.round(mem.relevance * 100)}%
                        </span>
                        <span className="text-slate-500">·</span>
                        <span className="text-slate-400 tabular-nums">
                          Abrufe: {mem.usageCount}x
                        </span>
                      </div>
                      <span className="text-slate-500">{mem.id}</span>
                    </div>

                    <p className="text-slate-100 text-sm leading-relaxed">{mem.content}</p>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800/70 text-[11px] font-mono text-slate-400">
                      <span>
                        Quelle: {mem.sourceDetail} · Aktualisiert: {mem.updatedAt.slice(0, 19).replace('T', ' ')}
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleInspectVersions(mem.id)}
                          className="text-cyan-400 hover:underline cursor-pointer"
                        >
                          Versionshistorie
                        </button>
                        <span>·</span>
                        <button
                          type="button"
                          onClick={() => handleToggleArchive(mem)}
                          className="text-slate-300 hover:text-white cursor-pointer"
                        >
                          {mem.isArchived ? 'Reaktivieren' : 'Archivieren'}
                        </button>
                        <span>·</span>
                        <button
                          type="button"
                          onClick={() => handleDeleteMemory(mem.id)}
                          className="text-rose-400 hover:text-rose-300 cursor-pointer"
                        >
                          Löschen
                        </button>
                      </div>
                    </div>
                  </article>
                ))
              )}
            </div>

            {selectedMemoryVersions && (
              <div className="p-4 bg-slate-900 border border-cyan-500/50 text-xs space-y-2">
                <div className="flex items-center justify-between font-mono">
                  <span className="text-cyan-300 font-semibold">
                    ÄNDERUNGSHISTORIE FÜR {selectedMemoryVersions.memoryId}
                  </span>
                  <button
                    type="button"
                    onClick={() => setSelectedMemoryVersions(null)}
                    className="text-slate-400 hover:text-white cursor-pointer"
                  >
                    Schließen
                  </button>
                </div>
                {selectedMemoryVersions.versions.map((v) => (
                  <div key={v.id} className="p-2 bg-slate-950 border border-slate-800 font-mono text-[11px]">
                    <div className="text-slate-400">
                      {v.createdAt} · Grund: {v.changeReason} · Quelle: {v.sourceType}
                    </div>
                    <div className="text-slate-200 mt-1">{v.newContent}</div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* TAB 2: MEMORY INTELLIGENCE (8-STEP EXTRACTION & CONTRADICTION CHECK) */}
      {subTab === 'intelligence' && (
        <section className="bg-[#0B0E17] border border-slate-800 p-6 space-y-6">
          <div>
            <h2 className="text-base font-semibold text-slate-100">
              Memory Intelligence Pipeline (Kontrollierte 8-Stufen-Speicherlogik)
            </h2>
            <p className="text-xs text-slate-400 mt-1 max-w-4xl">
              Analysiert Sitzungsausgaben auf relevante Aussagen, kategorisiert diese, prüft auf Ähnlichkeiten und
              Widersprüche zu bestehenden Erinnerungen von <strong>{currentModel?.name}</strong> und verhindert, dass
              unbestätigte Modellbehauptungen als gesicherte Fakten gespeichert werden.
            </p>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 text-xs">
            <div className="lg:col-span-5 space-y-4">
              <div>
                <label htmlFor="intel-source-select" className="block font-mono text-slate-300 mb-1">
                  HERKUNFT DES SITZUNGSTEXTS
                </label>
                <select
                  id="intel-source-select"
                  value={intelligenceSourceType}
                  onChange={(e) => setIntelligenceSourceType(e.target.value as MemorySourceType)}
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 text-slate-100"
                >
                  {(Object.keys(SOURCE_TYPE_LABELS) as MemorySourceType[]).map((st) => (
                    <option key={st} value={st}>
                      {SOURCE_TYPE_LABELS[st]}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="intel-raw-text" className="block font-mono text-slate-300 mb-1">
                  SITZUNGSAUSGABE / ANALYSETEXT EINGEBEN
                </label>
                <textarea
                  id="intel-raw-text"
                  rows={6}
                  value={rawSessionInput}
                  onChange={(e) => setRawSessionInput(e.target.value)}
                  className="w-full p-3 bg-slate-950 border border-slate-700 text-slate-100 font-mono leading-relaxed"
                />
              </div>

              <button
                type="button"
                onClick={handleRunMemoryIntelligence}
                className="w-full py-2.5 bg-cyan-500 text-slate-950 font-medium hover:bg-cyan-400 cursor-pointer"
              >
                8-Stufen Memory Intelligence Analyse starten
              </button>
            </div>

            <div className="lg:col-span-7 space-y-3">
              <div className="font-mono text-slate-400">
                EXTRAHIERTE KANDIDATEN &amp; KONFLIKTPRÜFUNG ({extractedCandidates.length})
              </div>
              {extractedCandidates.length === 0 ? (
                <div className="p-8 border border-slate-800 text-center text-slate-400 font-mono">
                  Klicken Sie auf &quot;8-Stufen Memory Intelligence Analyse starten&quot;, um Aussagen auf Kategorien,
                  Duplikate und Widersprüche zu prüfen.
                </div>
              ) : (
                extractedCandidates.map((cand, idx) => (
                  <div
                    key={idx}
                    className={`p-4 border space-y-2 ${
                      cand.contradictsMemoryId
                        ? 'bg-amber-950/30 border-amber-500/70'
                        : 'bg-slate-950 border-slate-800'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px]">
                      <span>
                        Kategorie: <strong className="text-cyan-400">{cand.category}</strong> · Einstufung:{' '}
                        <strong
                          className={
                            cand.trustStatus === 'CONFLICTING'
                              ? 'text-amber-400'
                              : cand.trustStatus === 'HYPOTHESIS'
                              ? 'text-violet-400'
                              : 'text-emerald-400'
                          }
                        >
                          {cand.trustStatus}
                        </strong>{' '}
                        · Relevanz: {Math.round(cand.relevance * 100)}%
                      </span>
                      <span className="text-slate-400">Empfehlung: {cand.recommendedAction}</span>
                    </div>

                    <p className="text-slate-100 text-sm">{cand.content}</p>

                    {cand.contradictionReason && (
                      <div className="p-2.5 bg-amber-950/60 border border-amber-500/50 font-mono text-[11px] text-amber-200">
                        ▲ WIDERSPRUCH ZU BESTEHENDER ERINNERUNG [{cand.contradictsMemoryId}]: {cand.contradictionReason}
                      </div>
                    )}

                    <div className="flex items-center justify-between pt-2">
                      <span className="font-mono text-[11px] text-slate-400">
                        Max. Ähnlichkeit zum Bestand: {(cand.similarityScore * 100).toFixed(1)}%
                      </span>
                      <button
                        type="button"
                        onClick={() => handleCommitCandidate(cand)}
                        className="px-3 py-1.5 bg-slate-900 text-cyan-300 border border-cyan-500/50 hover:bg-slate-800 font-mono cursor-pointer"
                      >
                        Kontrolliert übernehmen (Kein Überschreiben)
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </section>
      )}

      {/* TAB 3: SEMANTIC MEMORY RETRIEVAL & PROMPT INJECTION SANDBOX */}
      {subTab === 'retrieval' && (
        <section className="bg-[#0B0E17] border border-slate-800 p-6 space-y-6">
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-slate-100">
                Selektives Semantisches Memory Retrieval ({currentModel?.name})
              </h2>
              <p className="text-xs text-slate-400 mt-1">
                Lädt ausschließlich relevante Erinnerungen innerhalb des Token-Budgets. Irrelevante Erinnerungen werden
                gefiltert. Memory-Injektion kann pro Anfrage deaktiviert werden.
              </p>
            </div>

            <label className="flex items-center gap-2 text-xs font-mono text-cyan-300 cursor-pointer shrink-0">
              <input
                type="checkbox"
                checked={injectionEnabled}
                onChange={(e) => setInjectionEnabled(e.target.checked)}
                className="accent-cyan-500"
              />
              <span>Memory-Injektion für diese Anfrage aktiviert</span>
            </label>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 text-xs">
            <div className="lg:col-span-8">
              <label htmlFor="retrieval-query-input" className="block font-mono text-slate-400 mb-1">
                TEST-ANFRAGE (AUFGABENSTELLUNG FÜR RETRIEVAL-PRÜFUNG)
              </label>
              <input
                id="retrieval-query-input"
                type="text"
                value={retrievalQuery}
                onChange={(e) => setRetrievalQuery(e.target.value)}
                className="w-full px-3.5 py-2 bg-slate-950 border border-slate-700 text-slate-100"
              />
            </div>
            <div className="lg:col-span-2">
              <label htmlFor="retrieval-budget-input" className="block font-mono text-slate-400 mb-1">
                KONTEXT-BUDGET (TOKENS)
              </label>
              <input
                id="retrieval-budget-input"
                type="number"
                value={tokenBudget}
                onChange={(e) => setTokenBudget(parseInt(e.target.value, 10) || 400)}
                className="w-full px-3 py-2 bg-slate-950 border border-slate-700 text-slate-100 font-mono"
              />
            </div>
            <div className="lg:col-span-2 flex items-end">
              <button
                type="button"
                onClick={handleRunRetrieval}
                className="w-full py-2 bg-cyan-500 text-slate-950 font-medium hover:bg-cyan-400 cursor-pointer"
              >
                Retrieval ausführen
              </button>
            </div>
          </div>

          {retrievalPacket && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 text-xs">
              <div className="space-y-3">
                <div className="font-mono text-emerald-400">
                  ● TATSÄCHLICH INJIZIERTE ERINNERUNGEN ({retrievalPacket.injectedMemories.length} · ~
                  {retrievalPacket.usedTokensEstimate}/{retrievalPacket.tokenBudget} Tokens)
                </div>
                {retrievalPacket.injectedMemories.length === 0 ? (
                  <div className="p-4 bg-slate-950 border border-slate-800 font-mono text-slate-400">
                    {retrievalPacket.injectionEnabled
                      ? 'Keine Erinnerungen über dem Relevanz-Schwellenwert gefunden.'
                      : 'Memory-Injektion wurde vom Benutzer für diese Anfrage deaktiviert (0 Erinnerungen übertragen).'}
                  </div>
                ) : (
                  retrievalPacket.injectedMemories.map((item) => (
                    <div key={item.memoryId} className="p-3.5 bg-slate-950 border border-emerald-500/40 space-y-1">
                      <div className="flex justify-between font-mono text-[11px] text-cyan-400">
                        <span>
                          [{item.scope}] {item.category} · Status: {item.trustStatus}
                        </span>
                        <span className="tabular-nums">
                          Score: {item.combinedScore} (Semantik: {item.semanticScore})
                        </span>
                      </div>
                      <p className="text-slate-200">{item.content}</p>
                    </div>
                  ))
                )}

                <div className="pt-3 font-mono text-slate-400">
                  GEFILTERTE / NICHT INJIZIERTE ERINNERUNGEN ({retrievalPacket.excludedMemories.length})
                </div>
                <div className="space-y-2 max-h-48 overflow-y-auto">
                  {retrievalPacket.excludedMemories.map((item) => (
                    <div key={item.memoryId} className="p-2.5 bg-slate-950/50 border border-slate-800 text-slate-400">
                      <div className="flex justify-between font-mono text-[11px]">
                        <span>
                          {item.memoryId} ({item.category})
                        </span>
                        <span className="text-amber-400">{item.exclusionReason}</span>
                      </div>
                      <div className="truncate mt-0.5">{item.content}</div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="space-y-2">
                <div className="font-mono text-slate-300">
                  SANITIZED DATA-ONLY MEMORY BLOCK (PROMPT-INJECTION-GESCHÜTZT)
                </div>
                <pre className="p-4 bg-slate-950 border border-slate-800 font-mono text-[11px] text-slate-200 whitespace-pre-wrap leading-relaxed min-h-[220px]">
                  {retrievalPacket.sanitizedDataBlock ||
                    '/* Kein Memory-Datenblock injiziert (Injektion deaktiviert oder keine Treffer) */'}
                </pre>
              </div>
            </div>
          )}
        </section>
      )}

      {/* TAB 4: SHARED PROJECT MEMORY & ACCESS AUDIT LOG */}
      {subTab === 'shared' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Left: Create Shared Memory with Permissions */}
          <section className="lg:col-span-5 bg-[#0B0E17] border border-slate-800 p-6 space-y-4">
            <div>
              <h2 className="text-base font-semibold text-slate-100">
                Wissen für Shared Project Memory freigeben
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Kontrollierter Wissensaustausch mit expliziten Berechtigungen (PRIVATE, SHARED, READ_ONLY, APPROVAL_REQUIRED).
              </p>
            </div>

            <form onSubmit={handleCreateSharedMemory} className="space-y-4 text-xs">
              <div>
                <label htmlFor="shared-title" className="block font-mono text-slate-300 mb-1">
                  TITEL DER ERKENNTNIS *
                </label>
                <input
                  id="shared-title"
                  type="text"
                  value={sharedTitle}
                  onChange={(e) => setSharedTitle(e.target.value)}
                  placeholder="z. B. Verifiziertes API-Gateway-Schema v2"
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 text-slate-100"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="shared-cat" className="block font-mono text-slate-300 mb-1">
                    KATEGORIE
                  </label>
                  <select
                    id="shared-cat"
                    value={sharedCategory}
                    onChange={(e) => setSharedCategory(e.target.value as MemoryCategory)}
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-700 text-slate-100 font-mono"
                  >
                    {ALL_MEMORY_CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="shared-perm" className="block font-mono text-slate-300 mb-1">
                    BERECHTIGUNG
                  </label>
                  <select
                    id="shared-perm"
                    value={sharedPermission}
                    onChange={(e) => setSharedPermission(e.target.value as SharedMemoryPermission)}
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-700 text-slate-100 font-mono"
                  >
                    <option value="SHARED">SHARED (Autorisierte Modelle)</option>
                    <option value="READ_ONLY">READ_ONLY (Unveränderlich)</option>
                    <option value="APPROVAL_REQUIRED">APPROVAL_REQUIRED (Mit Freigabe)</option>
                    <option value="PRIVATE">PRIVATE (Nur Ursprungsmodell)</option>
                  </select>
                </div>
              </div>

              <div>
                <span className="block font-mono text-slate-300 mb-1">
                  AUTORISIERTE MODELLE FÜR ABRUF
                </span>
                <div className="space-y-1.5 p-2.5 bg-slate-950 border border-slate-800">
                  {models.map((m) => (
                    <label key={m.id} className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={sharedAuthorizedModels.includes(m.id)}
                        onChange={(e) => {
                          if (e.target.checked) {
                            setSharedAuthorizedModels((prev) => [...prev, m.id]);
                          } else {
                            setSharedAuthorizedModels((prev) => prev.filter((id) => id !== m.id));
                          }
                        }}
                        className="accent-cyan-500"
                      />
                      <span>{m.name}</span>
                    </label>
                  ))}
                </div>
              </div>

              <div>
                <label htmlFor="shared-content" className="block font-mono text-slate-300 mb-1">
                  FREIGEGEBENER WISSENSINHALT *
                </label>
                <textarea
                  id="shared-content"
                  rows={3}
                  value={sharedContent}
                  onChange={(e) => setSharedContent(e.target.value)}
                  className="w-full p-3 bg-slate-950 border border-slate-700 text-slate-100"
                />
              </div>

              <button
                type="submit"
                className="w-full py-2.5 bg-cyan-500 text-slate-950 font-medium hover:bg-cyan-400 cursor-pointer"
              >
                Im Shared Project Memory ablegen
              </button>
            </form>
          </section>

          {/* Right: Shared Memory Records & Security Audit Log */}
          <section className="lg:col-span-7 bg-[#0B0E17] border border-slate-800 p-6 space-y-6">
            <div>
              <h2 className="text-base font-semibold text-slate-100 mb-3">
                Gemeinsamer Projektspeicher ({sharedMemories.length})
              </h2>
              <div className="space-y-3">
                {sharedMemories.map((sm) => (
                  <div key={sm.id} className="p-4 bg-slate-950 border border-slate-800 text-xs space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px]">
                      <span className="text-cyan-400 font-semibold">
                        {sm.category} · Berechtigung: {sm.permission}
                      </span>
                      <span
                        className={
                          sm.approvalStatus === 'APPROVED' ? 'text-emerald-400' : 'text-amber-400'
                        }
                      >
                        Status: {sm.approvalStatus}
                      </span>
                    </div>
                    <h3 className="text-sm font-bold text-slate-100">{sm.title}</h3>
                    <p className="text-slate-300">{sm.content}</p>
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800/80 font-mono text-[11px] text-slate-400">
                      <span>
                        Ursprung: {sm.originModelName} · Autorisiert: {sm.authorizedModels.length} Modelle
                      </span>
                      {sm.approvalStatus === 'PENDING_APPROVAL' && (
                        <button
                          type="button"
                          onClick={() => handleApproveShared(sm.id)}
                          className="px-2.5 py-1 bg-emerald-500/20 text-emerald-300 border border-emerald-500/50 cursor-pointer"
                        >
                          Benutzerfreigabe erteilen
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Security & Memory Access Audit Log */}
            <div className="pt-4 border-t border-slate-800">
              <h3 className="text-xs font-mono uppercase tracking-wider text-slate-400 mb-3">
                PROTOKOLLIERTE GEDÄCHTNISZUGRIFFE &amp; ISOLATIONS-AUDITS ({accessLogs.length})
              </h3>
              <div className="space-y-2 max-h-52 overflow-y-auto font-mono text-[11px]">
                {accessLogs.map((log) => (
                  <div
                    key={log.id}
                    className={`p-2.5 border ${
                      log.status === 'BLOCKED'
                        ? 'bg-rose-950/30 border-rose-500/50 text-rose-200'
                        : log.status === 'FLAGGED'
                        ? 'bg-amber-950/30 border-amber-500/50 text-amber-200'
                        : 'bg-slate-950 border-slate-800 text-slate-300'
                    }`}
                  >
                    <div className="flex justify-between">
                      <span>
                        [{log.status}] {log.action} · Akteur: {log.actorModelId}
                      </span>
                      <span className="text-slate-500">{log.timestamp.slice(11, 19)}</span>
                    </div>
                    <div className="mt-0.5 text-slate-400">{log.details}</div>
                  </div>
                ))}
              </div>
            </div>
          </section>
        </div>
      )}
    </div>
  );
};
