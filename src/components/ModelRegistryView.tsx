import React, { useState } from 'react';
import {
  ModelGenerationParams,
  ModelRecord,
  ModelSpecs,
  NavigationTab,
  Provider,
  QueueTask,
} from '../types/dna';
import {
  CheckCircle2,
  Cpu,
  Plus,
  RefreshCw,
  Server,
  Sliders,
  Trash2,
  XCircle,
} from 'lucide-react';

interface ModelRegistryProps {
  models: ModelRecord[];
  activeModelId: string;
  providers: Provider[];
  queueState: {
    maxConcurrentGpuTasks: number;
    defaultTimeoutMs: number;
    activeTasks: QueueTask[];
    recentTasks: QueueTask[];
  };
  onAddModel: (input: {
    name: string;
    modelTag: string;
    providerId: string;
    roleName: string;
    description: string;
    domain: string;
    systemPrompt: string;
    specs: Partial<ModelSpecs>;
  }) => Promise<void>;
  onUpdateModel: (
    modelId: string,
    updates: {
      name?: string;
      modelTag?: string;
      providerId?: string;
      parameters?: Partial<ModelGenerationParams>;
      specs?: Partial<ModelSpecs>;
    }
  ) => Promise<void>;
  onDeleteModel: (modelId: string) => Promise<void>;
  onProbeProvider: (providerId: string, endpoint: string) => Promise<string>;
  onSyncOllamaList?: (rawOutput?: string) => Promise<string>;
  onUpdateQueueConfig: (maxConcurrent: number, timeoutMs: number, providerId?: string) => Promise<void>;
  onCancelQueueTask: (taskId: string) => Promise<void>;
  onSelectActiveModel: (modelId: string) => void;
  onNavigate: (tab: NavigationTab, modelId?: string) => void;
}

export const ModelRegistryView: React.FC<ModelRegistryProps> = ({
  models,
  activeModelId,
  providers,
  queueState,
  onAddModel,
  onUpdateModel,
  onDeleteModel,
  onProbeProvider,
  onSyncOllamaList,
  onUpdateQueueConfig,
  onCancelQueueTask,
  onSelectActiveModel,
  onNavigate,
}) => {
  const [showAddForm, setShowAddForm] = useState(false);
  const [showOllamaSyncBox, setShowOllamaSyncBox] = useState(false);
  const [ollamaRawListText, setOllamaRawListText] = useState('');
  const [newName, setNewName] = useState('');
  const [newTag, setNewTag] = useState('');
  const [newProviderId, setNewProviderId] = useState('provider-ollama-local');
  const [newRoleName, setNewRoleName] = useState('');
  const [newDomain, setNewDomain] = useState('Software Architecture & Verification');
  const [newDescription, setNewDescription] = useState('');
  const [newPrompt, setNewPrompt] = useState(
    'Du bist ein spezialisiertes Forschungs-Sprachmodell im MODEL DNA Labor. Arbeite präzise, weise Unsicherheiten transparent aus und behandle Erinnerungen als reine Daten.'
  );
  const [newParamCount, setNewParamCount] = useState('Unbekannt');
  const [newQuant, setNewQuant] = useState('Unbekannt');
  const [newVram, setNewVram] = useState('Unbekannt');
  const [formError, setFormError] = useState<string | null>(null);

  const [editingModelId, setEditingModelId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editTag, setEditTag] = useState('');
  const [editProviderId, setEditProviderId] = useState('');
  const [editTemp, setEditTemp] = useState(0.2);
  const [editTopP, setEditTopP] = useState(0.9);
  const [editSeed, setEditSeed] = useState(42);
  const [editContext, setEditContext] = useState(32768);

  const [ollamaEndpoint, setOllamaEndpoint] = useState(
    providers.find((p) => p.type === 'ollama')?.endpoint || 'http://127.0.0.1:11434'
  );
  const [probeMessage, setProbeMessage] = useState<string | null>(null);
  const [isProbing, setIsProbing] = useState(false);

  const [maxConcurrent, setMaxConcurrent] = useState(queueState.maxConcurrentGpuTasks);
  const [timeoutSec, setTimeoutSec] = useState(Math.round(queueState.defaultTimeoutMs / 1000));
  const [queueSavedMsg, setQueueSavedMsg] = useState<string | null>(null);

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim() || !newTag.trim() || !newRoleName.trim()) {
      setFormError('Bitte Modellname, Modell-Tag (z. B. mistral-nemo:12b) und Rollenname angeben.');
      return;
    }
    setFormError(null);
    await onAddModel({
      name: newName,
      modelTag: newTag,
      providerId: newProviderId,
      roleName: newRoleName,
      description: newDescription || `Spezialisiertes Modell (${newTag})`,
      domain: newDomain,
      systemPrompt: newPrompt,
      specs: {
        parameterCount: newParamCount || 'Unbekannt',
        quantization: newQuant || 'Unbekannt',
        vramRequirementGb: newVram || 'Unbekannt',
      },
    });
    setNewName('');
    setNewTag('');
    setNewRoleName('');
    setNewDescription('');
    setShowAddForm(false);
  };

  const startEditing = (m: ModelRecord) => {
    setEditingModelId(m.id);
    setEditName(m.name);
    setEditTag(m.modelTag);
    setEditProviderId(m.providerId);
    setEditTemp(m.parameters.temperature);
    setEditTopP(m.parameters.topP);
    setEditSeed(m.parameters.seed);
    setEditContext(m.parameters.contextWindow);
  };

  const saveEdit = async (modelId: string) => {
    if (!editName.trim() || !editTag.trim()) return;
    await onUpdateModel(modelId, {
      name: editName,
      modelTag: editTag,
      providerId: editProviderId,
      parameters: {
        temperature: Number(editTemp),
        topP: Number(editTopP),
        seed: Number(editSeed),
        contextWindow: Number(editContext),
      },
    });
    setEditingModelId(null);
  };

  const handleOllamaDiscovery = async () => {
    setIsProbing(true);
    setProbeMessage(null);
    try {
      if (onSyncOllamaList) {
        const msg = await onSyncOllamaList();
        setProbeMessage(msg);
      } else {
        const msg = await onProbeProvider('provider-ollama-local', ollamaEndpoint);
        setProbeMessage(msg);
      }
    } finally {
      setIsProbing(false);
    }
  };

  const handleOllamaPasteSync = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onSyncOllamaList) return;
    setIsProbing(true);
    setProbeMessage(null);
    try {
      const msg = await onSyncOllamaList(ollamaRawListText);
      setProbeMessage(msg);
      setOllamaRawListText('');
      setShowOllamaSyncBox(false);
    } finally {
      setIsProbing(false);
    }
  };

  const handleSaveQueue = async () => {
    await onUpdateQueueConfig(maxConcurrent, timeoutSec * 1000, 'provider-ollama-local');
    setQueueSavedMsg(
      `GPU-Queue aktualisiert: Max. ${maxConcurrent} parallele Anfrage(n), Timeout ${timeoutSec}s.`
    );
    setTimeout(() => setQueueSavedMsg(null), 4000);
  };

  return (
    <div className="w-full min-w-0 space-y-8">
      {/* Section Header */}
      <section className="bg-[#0B0E17] border border-slate-800 p-6 flex flex-col gap-4">
        <div className="min-w-0 flex-1">
          <p className="text-xs font-mono uppercase tracking-wider text-cyan-400">
            MODUL 02 · MODEL REGISTRY &amp; PROVIDER LAYER
          </p>
          <h1 className="text-2xl font-bold text-slate-100 mt-1">
            Modellverwaltung, <code className="text-cyan-400">ollama list</code> Dropdown &amp; GPU-Ressourcensteuerung
          </h1>
          <p className="text-sm text-slate-400 mt-1 max-w-3xl">
            Alle Modelle aus <code className="font-mono text-slate-200">ollama list</code> sind direkt im Dropdown-Menü verfügbar.
            Automatische Erkennung über <span className="font-mono">http://127.0.0.1:11434/api/tags</span> oder direkter Terminal-Import aus <code className="font-mono">ollama list</code>.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={handleOllamaDiscovery}
            disabled={isProbing}
            className="px-4 py-2 text-xs font-medium bg-slate-900 text-cyan-300 border border-cyan-500/50 hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap shrink-0 flex items-center gap-2"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isProbing ? 'animate-spin' : ''}`} />
            <span>{isProbing ? 'Synchronisiere ollama list…' : 'ollama list synchronisieren'}</span>
          </button>
          <button
            type="button"
            onClick={() => setShowOllamaSyncBox((prev) => !prev)}
            className="px-4 py-2 text-xs font-medium bg-slate-900 text-slate-200 border border-slate-700 hover:border-cyan-400 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            ollama list Ausgabe einfügen
          </button>
          <button
            type="button"
            onClick={() => setShowAddForm((prev) => !prev)}
            className="px-4 py-2 text-xs font-medium bg-cyan-500 text-slate-950 hover:bg-cyan-400 transition-colors cursor-pointer whitespace-nowrap shrink-0 flex items-center gap-1.5"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Modell manuell hinzufügen</span>
          </button>
        </div>
      </section>

      {/* Prominent ollama list Dropdown Selector Bar */}
      <section className="bg-[#0B0E17] border border-cyan-500/40 p-5 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div className="space-y-1">
          <label
            htmlFor="registry-ollama-list-dropdown"
            className="block text-xs font-mono uppercase tracking-wider text-cyan-400"
          >
            OLLAMA LIST DROPDOWN-MENÜ ({models.length} REGISTRIERTE MODELLE)
          </label>
          <p className="text-xs text-slate-400">
            Wählen Sie ein beliebiges Modell aus <code className="font-mono text-slate-200">ollama list</code> als aktives Labormodell aus oder öffnen Sie direkt dessen Identität &amp; System-Prompt.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <select
            id="registry-ollama-list-dropdown"
            value={activeModelId}
            onChange={(e) => onSelectActiveModel(e.target.value)}
            className="px-3.5 py-2 bg-slate-950 border border-cyan-500/60 text-xs font-mono text-cyan-300 focus:border-cyan-400 focus:outline-none w-full sm:w-[22rem] max-w-full truncate"
          >
            {models.map((m) => (
              <option key={m.id} value={m.id}>
                {m.modelTag} — {m.name} ({m.specs.parameterCount} · Prompt v{m.activePromptVersionNumber})
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => onNavigate('identity-studio', activeModelId)}
            className="px-3.5 py-2 text-xs font-mono bg-cyan-500 text-slate-950 font-semibold hover:bg-cyan-400 cursor-pointer whitespace-nowrap shrink-0"
          >
            System-Prompt öffnen
          </button>
        </div>
      </section>

      {showOllamaSyncBox && (
        <section className="bg-[#0B0E17] border border-cyan-500/60 p-6 space-y-4 text-xs">
          <div>
            <h2 className="text-base font-semibold text-slate-100">
              Terminal-Ausgabe von <code className="text-cyan-400">ollama list</code> direkt importieren
            </h2>
            <p className="text-slate-400 mt-1">
              Kopieren Sie die Ausgabe von <code className="font-mono text-slate-200">ollama list</code> aus Ihrem Terminal hier hinein. Jedes Modell wird sofort in SQLite registriert und in alle Dropdown-Menüs übernommen.
            </p>
          </div>
          <form onSubmit={handleOllamaPasteSync} className="space-y-3">
            <textarea
              rows={6}
              value={ollamaRawListText}
              onChange={(e) => setOllamaRawListText(e.target.value)}
              placeholder={`NAME                        ID              SIZE      MODIFIED\nqwen3.6:35b-a3b             <ollama-digest>  <size>    <modified>\ndeepseek-r1:32b             <ollama-digest>  <size>    <modified>\nhermes3:8b                  <ollama-digest>  <size>    <modified>`}
              className="w-full p-3 bg-slate-950 border border-slate-700 text-slate-100 font-mono text-xs focus:border-cyan-400 focus:outline-none"
            />
            <div className="flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setShowOllamaSyncBox(false)}
                className="px-4 py-2 bg-slate-900 text-slate-300 border border-slate-700 cursor-pointer"
              >
                Abbrechen
              </button>
              <button
                type="submit"
                disabled={isProbing}
                className="px-4 py-2 bg-cyan-500 text-slate-950 font-semibold hover:bg-cyan-400 cursor-pointer"
              >
                Alle Modelle in Dropdown-Menü übernehmen
              </button>
            </div>
          </form>
        </section>
      )}

      {probeMessage && (
        <div
          role="status"
          className="p-4 bg-slate-900 border border-cyan-500/50 text-xs font-mono text-cyan-200 flex items-center justify-between"
        >
          <span>{probeMessage}</span>
          <button
            type="button"
            onClick={() => setProbeMessage(null)}
            className="text-slate-400 hover:text-slate-200 ml-4 cursor-pointer"
          >
            Schließen
          </button>
        </div>
      )}

      {/* Manual Model Registration Form */}
      {showAddForm && (
        <section className="bg-[#0B0E17] border border-cyan-500/60 p-6">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-4 pb-3 border-b border-slate-800">
            <h2 className="text-base font-semibold text-slate-100">
              Neues Sprachmodell registrieren &amp; Initiale Identität zuweisen
            </h2>
            <div className="flex items-center gap-2 text-xs">
              <label htmlFor="ollama-preset-dropdown" className="font-mono text-slate-400">
                Vorlage aus ollama list:
              </label>
              <select
                id="ollama-preset-dropdown"
                onChange={(e) => {
                  const found = models.find((m) => m.modelTag === e.target.value);
                  if (found) {
                    setNewName(`${found.name} (Custom)`);
                    setNewTag(found.modelTag);
                    setNewRoleName(found.activeRoleName || 'Specialized Research Agent');
                    setNewParamCount(found.specs.parameterCount);
                    setNewQuant(found.specs.quantization);
                  }
                }}
                defaultValue=""
                className="px-3 py-1.5 bg-slate-950 border border-slate-700 text-cyan-300 font-mono"
              >
                <option value="" disabled>
                  -- ollama list Modell als Vorlage wählen --
                </option>
                {models.map((m) => (
                  <option key={m.id} value={m.modelTag}>
                    {m.modelTag} ({m.name})
                  </option>
                ))}
              </select>
            </div>
          </div>
          {formError && (
            <div className="mb-4 p-3 bg-rose-950/50 border border-rose-500/50 text-xs text-rose-200 font-mono">
              {formError}
            </div>
          )}
          <form onSubmit={handleCreateSubmit} className="space-y-4 text-xs">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label htmlFor="new-model-name" className="block font-mono text-slate-300 mb-1">
                  ANZEIGENAME DES MODELLS *
                </label>
                <input
                  id="new-model-name"
                  type="text"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="z. B. Mistral Nemo 12B Instruct"
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 text-slate-100 focus:border-cyan-400 focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="new-model-tag" className="block font-mono text-slate-300 mb-1">
                  TECHNISCHER MODELL-TAG (OLLAMA / API) *
                </label>
                <input
                  id="new-model-tag"
                  type="text"
                  value={newTag}
                  onChange={(e) => setNewTag(e.target.value)}
                  placeholder="z. B. mistral-nemo:12b"
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 text-slate-100 font-mono focus:border-cyan-400 focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="new-model-provider" className="block font-mono text-slate-300 mb-1">
                  PROVIDER-ADAPTER *
                </label>
                <select
                  id="new-model-provider"
                  value={newProviderId}
                  onChange={(e) => setNewProviderId(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 text-slate-100 focus:border-cyan-400 focus:outline-none"
                >
                  {providers.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.endpoint})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label htmlFor="new-role-name" className="block font-mono text-slate-300 mb-1">
                  INITIALER ROLLENNAME (IDENTITY) *
                </label>
                <input
                  id="new-role-name"
                  type="text"
                  value={newRoleName}
                  onChange={(e) => setNewRoleName(e.target.value)}
                  placeholder="z. B. Algorithmic Optimization Specialist"
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 text-slate-100 focus:border-cyan-400 focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="new-domain" className="block font-mono text-slate-300 mb-1">
                  AUFGABENBEREICH / DOMÄNE
                </label>
                <input
                  id="new-domain"
                  type="text"
                  value={newDomain}
                  onChange={(e) => setNewDomain(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 text-slate-100 focus:border-cyan-400 focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="new-desc" className="block font-mono text-slate-300 mb-1">
                  KURZBESCHREIBUNG
                </label>
                <input
                  id="new-desc"
                  type="text"
                  value={newDescription}
                  onChange={(e) => setNewDescription(e.target.value)}
                  placeholder="Fokus und Einsatzgebiet des Modells"
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 text-slate-100 focus:border-cyan-400 focus:outline-none"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label htmlFor="new-param-count" className="block font-mono text-slate-400 mb-1">
                  PARAMETERANZAHL (SONST &quot;Unbekannt&quot;)
                </label>
                <input
                  id="new-param-count"
                  type="text"
                  value={newParamCount}
                  onChange={(e) => setNewParamCount(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-800 text-slate-200 font-mono"
                />
              </div>
              <div>
                <label htmlFor="new-quant" className="block font-mono text-slate-400 mb-1">
                  QUANTISIERUNG (SONST &quot;Unbekannt&quot;)
                </label>
                <input
                  id="new-quant"
                  type="text"
                  value={newQuant}
                  onChange={(e) => setNewQuant(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-800 text-slate-200 font-mono"
                />
              </div>
              <div>
                <label htmlFor="new-vram" className="block font-mono text-slate-400 mb-1">
                  VRAM-BEDARF (SONST &quot;Unbekannt&quot;)
                </label>
                <input
                  id="new-vram"
                  type="text"
                  value={newVram}
                  onChange={(e) => setNewVram(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-800 text-slate-200 font-mono"
                />
              </div>
            </div>

            <div>
              <label htmlFor="new-sys-prompt" className="block font-mono text-slate-300 mb-1">
                INITIALER SYSTEM-PROMPT (VERSION v1) *
              </label>
              <textarea
                id="new-sys-prompt"
                rows={3}
                value={newPrompt}
                onChange={(e) => setNewPrompt(e.target.value)}
                className="w-full px-3 py-2 bg-slate-950 border border-slate-700 text-slate-100 font-mono focus:border-cyan-400 focus:outline-none"
              />
            </div>

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setShowAddForm(false)}
                className="px-4 py-2 text-xs font-medium bg-slate-900 text-slate-300 border border-slate-700 cursor-pointer"
              >
                Abbrechen
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-medium bg-cyan-500 text-slate-950 hover:bg-cyan-400 cursor-pointer"
              >
                Modell in SQLite registrieren
              </button>
            </div>
          </form>
        </section>
      )}

      {/* Registered Models Table & Inline Parameter Configurator */}
      <section className="bg-[#0B0E17] border border-slate-800 p-6">
        <h2 className="text-base font-semibold text-slate-100 mb-4">
          Registrierte Sprachmodelle ({models.length})
        </h2>

        <div className="space-y-4">
          {models.map((m) => {
            const isEditing = editingModelId === m.id;
            const isActive = m.id === activeModelId;

            return (
              <div
                key={m.id}
                className={`p-5 border transition-colors ${
                  isActive ? 'bg-slate-900/50 border-cyan-500/70' : 'bg-slate-950/60 border-slate-800'
                }`}
              >
                {!isEditing ? (
                  <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
                    <div className="space-y-1 min-w-0 flex-1">
                      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                        <h3 className="text-lg font-bold text-slate-100 break-words">{m.name}</h3>
                        <span className="text-xs font-mono text-cyan-400 break-all">
                          {m.modelTag}
                        </span>
                        <span className="text-xs font-mono text-slate-400 whitespace-nowrap">
                          · {m.providerName}
                        </span>
                      </div>
                      <p className="text-xs text-slate-300">
                        Aktive Identität: <strong className="text-slate-100">{m.activeRoleName}</strong> · Prompt-Version:{' '}
                        <span className="font-mono text-cyan-400">v{m.activePromptVersionNumber} ({m.activePromptLabel})</span> ·
                        Privates Gedächtnis: <span className="font-mono">{m.memoryCount ?? 0} Einträge</span>
                      </p>
                      <div className="text-xs font-mono text-slate-400 pt-1">
                        Parameter: Temp <span className="text-slate-200">{m.parameters.temperature}</span> · TopP{' '}
                        <span className="text-slate-200">{m.parameters.topP}</span> · Seed{' '}
                        <span className="text-slate-200">{m.parameters.seed}</span> · Context{' '}
                        <span className="text-slate-200">{m.parameters.contextWindow}</span> · Architektur:{' '}
                        <span className="text-slate-200">{m.specs.architecture}</span> · Quantisierung:{' '}
                        <span className="text-slate-200">{m.specs.quantization}</span> · VRAM:{' '}
                        <span className="text-slate-200">{m.specs.vramRequirementGb}</span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => startEditing(m)}
                        className="px-3 py-1.5 text-xs font-medium bg-slate-900 text-slate-200 border border-slate-700 hover:border-cyan-400 cursor-pointer whitespace-nowrap shrink-0"
                      >
                        Umbenennen &amp; Parameter
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onSelectActiveModel(m.id);
                          onNavigate('identity-studio', m.id);
                        }}
                        className="px-3 py-1.5 text-xs font-medium bg-slate-900 text-cyan-300 border border-slate-700 hover:border-cyan-400 cursor-pointer whitespace-nowrap shrink-0"
                      >
                        Modellprofil öffnen
                      </button>
                      {models.length > 1 && (
                        <button
                          type="button"
                          onClick={() => onDeleteModel(m.id)}
                          aria-label={`Modell ${m.name} entfernen`}
                          className="px-2.5 py-1.5 text-xs font-medium bg-slate-900 text-rose-400 border border-slate-800 hover:border-rose-500/60 cursor-pointer whitespace-nowrap shrink-0"
                        >
                          Entfernen
                        </button>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="space-y-4 text-xs">
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      <div>
                        <label className="block font-mono text-slate-400 mb-1">MODELLNAME</label>
                        <input
                          type="text"
                          value={editName}
                          onChange={(e) => setEditName(e.target.value)}
                          className="w-full px-3 py-1.5 bg-slate-950 border border-slate-700 text-slate-100"
                        />
                      </div>
                      <div>
                        <label className="block font-mono text-slate-400 mb-1">MODELL-TAG</label>
                        <input
                          type="text"
                          value={editTag}
                          onChange={(e) => setEditTag(e.target.value)}
                          className="w-full px-3 py-1.5 bg-slate-950 border border-slate-700 text-slate-100 font-mono"
                        />
                      </div>
                      <div>
                        <label className="block font-mono text-slate-400 mb-1">PROVIDER</label>
                        <select
                          value={editProviderId}
                          onChange={(e) => setEditProviderId(e.target.value)}
                          className="w-full px-3 py-1.5 bg-slate-950 border border-slate-700 text-slate-100"
                        >
                          {providers.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                      <div>
                        <label className="block font-mono text-slate-400 mb-1">TEMPERATURE</label>
                        <input
                          type="number"
                          step="0.05"
                          min="0"
                          max="2"
                          value={editTemp}
                          onChange={(e) => setEditTemp(parseFloat(e.target.value) || 0)}
                          className="w-full px-3 py-1.5 bg-slate-950 border border-slate-700 text-slate-100 font-mono"
                        />
                      </div>
                      <div>
                        <label className="block font-mono text-slate-400 mb-1">TOP_P</label>
                        <input
                          type="number"
                          step="0.05"
                          min="0.1"
                          max="1"
                          value={editTopP}
                          onChange={(e) => setEditTopP(parseFloat(e.target.value) || 0.9)}
                          className="w-full px-3 py-1.5 bg-slate-950 border border-slate-700 text-slate-100 font-mono"
                        />
                      </div>
                      <div>
                        <label className="block font-mono text-slate-400 mb-1">SEED (REPRODUZIERBAR)</label>
                        <input
                          type="number"
                          value={editSeed}
                          onChange={(e) => setEditSeed(parseInt(e.target.value, 10) || 42)}
                          className="w-full px-3 py-1.5 bg-slate-950 border border-slate-700 text-slate-100 font-mono"
                        />
                      </div>
                      <div>
                        <label className="block font-mono text-slate-400 mb-1">CONTEXT WINDOW</label>
                        <input
                          type="number"
                          step="1024"
                          value={editContext}
                          onChange={(e) => setEditContext(parseInt(e.target.value, 10) || 16384)}
                          className="w-full px-3 py-1.5 bg-slate-950 border border-slate-700 text-slate-100 font-mono"
                        />
                      </div>
                    </div>

                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setEditingModelId(null)}
                        className="px-3 py-1.5 bg-slate-900 text-slate-300 border border-slate-700 cursor-pointer"
                      >
                        Abbrechen
                      </button>
                      <button
                        type="button"
                        onClick={() => saveEdit(m.id)}
                        className="px-4 py-1.5 bg-cyan-500 text-slate-950 font-medium cursor-pointer"
                      >
                        Änderungen speichern
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Split Panel: Ollama API Architecture & Hardware Request Queue */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Ollama API Integration & Endpoint Specification */}
        <section className="bg-[#0B0E17] border border-slate-800 p-6 space-y-4">
          <div>
            <h2 className="text-base font-semibold text-slate-100">
              Ollama-Integration &amp; Endpunkt-Architektur
            </h2>
            <p className="text-xs text-slate-400 mt-1">
              Primärer lokaler Provider mit Berücksichtigung der Unterschiede zwischen den offiziellen Ollama-REST-Endpunkten.
            </p>
          </div>

          <div className="flex items-center gap-2 text-xs">
            <label htmlFor="ollama-endpoint-input" className="font-mono text-slate-400 shrink-0">
              Endpunkt:
            </label>
            <input
              id="ollama-endpoint-input"
              type="text"
              value={ollamaEndpoint}
              onChange={(e) => setOllamaEndpoint(e.target.value)}
              className="flex-1 px-3 py-1.5 bg-slate-950 border border-slate-700 text-slate-100 font-mono"
            />
            <button
              type="button"
              onClick={handleOllamaDiscovery}
              disabled={isProbing}
              className="px-3 py-1.5 bg-cyan-500 text-slate-950 font-medium cursor-pointer whitespace-nowrap shrink-0"
            >
              Verbindung testen
            </button>
          </div>

          <div className="border border-slate-800 divide-y divide-slate-800 text-xs font-mono">
            <div className="p-3 bg-slate-950/60">
              <div className="text-cyan-400 font-semibold">GET /api/tags</div>
              <div className="text-slate-400 font-sans mt-0.5">
                Listet lokal installierte Modelle inkl. Digest, Dateigröße und Basis-Quantisierungsfamilie auf.
              </div>
            </div>
            <div className="p-3 bg-slate-950/60">
              <div className="text-cyan-400 font-semibold">POST /api/show</div>
              <div className="text-slate-400 font-sans mt-0.5">
                Liefert tiefe Modelfile-Details, Template-Struktur, Kontextfensterlänge und Architektur-Parameter eines spezifischen Modells.
              </div>
            </div>
            <div className="p-3 bg-slate-950/60">
              <div className="text-cyan-400 font-semibold">GET /api/ps</div>
              <div className="text-slate-400 font-sans mt-0.5">
                Zeigt ausschließlich die aktuell im GPU-VRAM gehaltenen Modelle und deren tatsächliche Speicherauslastung zur Laufzeit.
              </div>
            </div>
            <div className="p-3 bg-slate-950/60">
              <div className="text-cyan-400 font-semibold">POST /api/chat</div>
              <div className="text-slate-400 font-sans mt-0.5">
                Führt strukturierte Chat-Anfragen mit expliziter <code className="text-slate-200">role: &quot;system&quot;</code> Prompt-Injektion und <code className="text-slate-200">options</code> (temperature, top_p, seed) aus.
              </div>
            </div>
          </div>
        </section>

        {/* Hardware & GPU Resource Management Queue (Section 4) */}
        <section className="bg-[#0B0E17] border border-slate-800 p-6 space-y-4">
          <div>
            <h2 className="text-base font-semibold text-slate-100">
              Hardware- &amp; GPU-Ressourcenmanagement (Request-Queue)
            </h2>
            <p className="text-xs text-slate-400 mt-1">
              Mehrere 32B-Modelle können auf derselben GPU nicht unkontrolliert parallel ausgeführt werden. Diese Queue begrenzt parallele Anfragen, erzwingt Timeouts und erlaubt den sofortigen Abbruch.
            </p>
          </div>

          {queueSavedMsg && (
            <div className="p-3 bg-emerald-950/50 border border-emerald-500/50 text-xs font-mono text-emerald-300">
              {queueSavedMsg}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
            <div>
              <label htmlFor="queue-concurrency" className="block font-mono text-slate-300 mb-1">
                MAX. PARALLELE GPU-ANFRAGEN
              </label>
              <input
                id="queue-concurrency"
                type="number"
                min={1}
                max={4}
                value={maxConcurrent}
                onChange={(e) => setMaxConcurrent(Math.max(1, parseInt(e.target.value, 10) || 1))}
                className="w-full px-3 py-2 bg-slate-950 border border-slate-700 text-slate-100 font-mono"
              />
              <p className="text-[11px] text-slate-400 mt-1">
                Empfohlen: 1 für Single-GPU (verhindert VRAM-Swapping).
              </p>
            </div>
            <div>
              <label htmlFor="queue-timeout" className="block font-mono text-slate-300 mb-1">
                REQUEST-TIMEOUT (SEKUNDEN)
              </label>
              <input
                id="queue-timeout"
                type="number"
                min={5}
                max={180}
                value={timeoutSec}
                onChange={(e) => setTimeoutSec(Math.max(5, parseInt(e.target.value, 10) || 30))}
                className="w-full px-3 py-2 bg-slate-950 border border-slate-700 text-slate-100 font-mono"
              />
              <p className="text-[11px] text-slate-400 mt-1">
                Bricht hängende Modell-Loads automatisch per AbortController ab.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleSaveQueue}
            className="px-4 py-2 text-xs font-medium bg-cyan-500 text-slate-950 hover:bg-cyan-400 cursor-pointer"
          >
            Queue-Konfiguration anwenden
          </button>

          {/* Active & Recent Queue Tasks */}
          <div className="pt-4 border-t border-slate-800 space-y-2">
            <div className="text-xs font-mono text-slate-400">
              AKTIVE &amp; LETZTE QUEUE-AUFGABEN
            </div>
            {queueState.activeTasks.length === 0 && queueState.recentTasks.length === 0 ? (
              <p className="text-xs text-slate-500 font-mono">Keine laufenden GPU-Tasks in der Warteschlange.</p>
            ) : (
              <div className="space-y-2 max-h-44 overflow-y-auto">
                {queueState.activeTasks.map((t) => (
                  <div
                    key={t.id}
                    className="p-2.5 bg-slate-900 border border-cyan-500/50 flex items-center justify-between text-xs font-mono"
                  >
                    <span>
                      ● RUNNING · {t.modelName} ({t.taskLabel})
                    </span>
                    <button
                      type="button"
                      onClick={() => onCancelQueueTask(t.id)}
                      className="px-2 py-1 bg-rose-500/20 text-rose-300 border border-rose-500/40 hover:bg-rose-500/30 cursor-pointer"
                    >
                      Aufgabe abbrechen
                    </button>
                  </div>
                ))}
                {queueState.recentTasks.slice(0, 5).map((t) => (
                  <div
                    key={t.id}
                    className="p-2 bg-slate-950 border border-slate-800/80 flex items-center justify-between text-xs font-mono text-slate-400"
                  >
                    <span className="truncate">
                      {t.modelName} · {t.taskLabel}
                    </span>
                    <span
                      className={
                        t.status === 'COMPLETED'
                          ? 'text-emerald-400'
                          : t.status === 'CANCELLED'
                          ? 'text-amber-400'
                          : 'text-rose-400'
                      }
                    >
                      {t.status}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
};
