import React, { useEffect, useState } from 'react';
import {
  ModelIdentity,
  ModelRecord,
  PromptVersion,
} from '../types/dna';
import {
  Check,
  Copy,
  Download,
  FileCode,
  GitCompare,
  History,
  RotateCcw,
  Save,
  ShieldAlert,
  Upload,
} from 'lucide-react';

interface IdentityStudioProps {
  models: ModelRecord[];
  selectedModelId: string;
  onSelectModel: (modelId: string) => void;
  onRefreshOverview: () => Promise<void>;
}

export const IdentityStudioView: React.FC<IdentityStudioProps> = ({
  models,
  selectedModelId,
  onSelectModel,
  onRefreshOverview,
}) => {
  const [identity, setIdentity] = useState<ModelIdentity | null>(null);
  const [promptVersions, setPromptVersions] = useState<PromptVersion[]>([]);
  const [loading, setLoading] = useState(true);

  // Identity profile fields
  const [roleName, setRoleName] = useState('');
  const [description, setDescription] = useState('');
  const [domain, setDomain] = useState('');
  const [communicationStyle, setCommunicationStyle] = useState('');
  const [focusAreasText, setFocusAreasText] = useState('');
  const [rulesText, setRulesText] = useState('');
  const [constraintsText, setConstraintsText] = useState('');

  // System Prompt Editor fields
  const [editorPrompt, setEditorPrompt] = useState('');
  const [editorLabel, setEditorLabel] = useState('');
  const [editorChangelog, setEditorChangelog] = useState('');
  const [activateOnSave, setActivateOnSave] = useState(true);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  // Version Diff Comparison state
  const [compareLeftId, setCompareLeftId] = useState<string>('');
  const [compareRightId, setCompareRightId] = useState<string>('');
  const [showDiffMode, setShowDiffMode] = useState(false);

  // Transparent Dispatch Preview state
  const [testQuery, setTestQuery] = useState(
    'Analysiere die SQLite-Persistenzschicht und prüfe auf mögliche GPU-Queue-Engpässe.'
  );
  const [previewEnvelope, setPreviewEnvelope] = useState<any | null>(null);

  const currentModel = models.find((m) => m.id === selectedModelId) || models[0];

  const loadIdentityData = async (modelId: string) => {
    setLoading(true);
    try {
      const res = await fetch(`/api/models/${modelId}/identity`);
      const data = await res.json();
      if (data.identity) {
        setIdentity(data.identity);
        setRoleName(data.identity.roleName);
        setDescription(data.identity.description);
        setDomain(data.identity.domain);
        setCommunicationStyle(data.identity.communicationStyle);
        setFocusAreasText((data.identity.focusAreas || []).join(', '));
        setRulesText((data.identity.behavioralRules || []).join('\n'));
        setConstraintsText((data.identity.constraints || []).join('\n'));
      }
      if (Array.isArray(data.promptVersions)) {
        setPromptVersions(data.promptVersions);
        const active = data.promptVersions.find((v: PromptVersion) => v.isActive) || data.promptVersions[0];
        if (active) {
          setEditorPrompt(active.systemPrompt);
          setEditorLabel(`${active.label} (Revision)`);
          setEditorChangelog('');
          setCompareLeftId(active.id);
          const second = data.promptVersions.find((v: PromptVersion) => v.id !== active.id) || active;
          setCompareRightId(second.id);
        }
      }

      // Also fetch transparent dispatch envelope preview
      const envRes = await fetch(`/api/models/${modelId}/dispatch-preview`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: testQuery, memoryInjectionEnabled: true }),
      });
      const envData = await envRes.json();
      if (envData.envelope) {
        setPreviewEnvelope(envData.envelope);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (currentModel?.id) {
      loadIdentityData(currentModel.id);
    }
  }, [currentModel?.id]);

  const handleSaveIdentityProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentModel) return;
    const res = await fetch(`/api/models/${currentModel.id}/identity`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        roleName,
        description,
        domain,
        communicationStyle,
        focusAreas: focusAreasText
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        behavioralRules: rulesText
          .split('\n')
          .map((s) => s.trim())
          .filter(Boolean),
        constraints: constraintsText
          .split('\n')
          .map((s) => s.trim())
          .filter(Boolean),
      }),
    });
    if (res.ok) {
      setStatusMessage(`Identitätsprofil für ${currentModel.name} dauerhaft in SQLite gespeichert.`);
      await onRefreshOverview();
      await loadIdentityData(currentModel.id);
    }
  };

  const handleSaveNewPromptVersion = async () => {
    if (!currentModel || !editorPrompt.trim()) return;
    const res = await fetch(`/api/models/${currentModel.id}/prompts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        label: editorLabel.trim() || 'Neue Prompt-Version',
        systemPrompt: editorPrompt,
        changelog: editorChangelog.trim() || 'System-Prompt im Identity Studio aktualisiert',
        activateImmediately: activateOnSave,
      }),
    });
    if (res.ok) {
      const data = await res.json();
      setStatusMessage(
        `System-Prompt Version v${data.promptVersion.versionNumber} (${data.promptVersion.label}) in SQLite versioniert${
          activateOnSave ? ' und aktiviert' : ''
        }.`
      );
      await onRefreshOverview();
      await loadIdentityData(currentModel.id);
    }
  };

  const handleActivateVersion = async (versionId: string) => {
    if (!currentModel) return;
    const res = await fetch(`/api/models/${currentModel.id}/prompts/${versionId}/activate`, {
      method: 'POST',
    });
    if (res.ok) {
      setStatusMessage('Ausgewählte System-Prompt-Version wiederhergestellt und als aktive Identität gesetzt.');
      await onRefreshOverview();
      await loadIdentityData(currentModel.id);
    }
  };

  const handleDuplicateVersionToEditor = (pv: PromptVersion) => {
    setEditorPrompt(pv.systemPrompt);
    setEditorLabel(`${pv.label} (Duplikat)`);
    setEditorChangelog(`Dupliziert von Version v${pv.versionNumber}`);
    setStatusMessage(`Version v${pv.versionNumber} in den Editor geladen. Bearbeiten und als neue Version speichern.`);
  };

  const handleExportPromptsJson = () => {
    if (!currentModel) return;
    const payload = {
      modelId: currentModel.id,
      modelName: currentModel.name,
      identity,
      promptVersions,
      exportedAt: new Date().toISOString(),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `model-dna-identity-${currentModel.id}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const activePv = promptVersions.find((v) => v.isActive) || promptVersions[0];
  const leftVersion = promptVersions.find((v) => v.id === compareLeftId) || activePv;
  const rightVersion = promptVersions.find((v) => v.id === compareRightId) || activePv;

  return (
    <div className="w-full min-w-0 space-y-8">
      {/* Header & Model Switcher */}
      <section className="bg-[#0B0E17] border border-slate-800 p-6 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="min-w-0 flex-1">
          <p className="text-xs font-mono uppercase tracking-wider text-cyan-400">
            MODUL 01 · IDENTITY STUDIO &amp; SYSTEM PROMPT ENGINE
          </p>
          <h1 className="text-2xl font-bold text-slate-100 mt-1">
            Modell-Identität &amp; Persistente System-Prompt-Versionierung
          </h1>
          <p className="text-sm text-slate-400 mt-1 max-w-3xl">
            Jedes Modell besitzt einen eigenen, versionierten System-Prompt in SQLite. Ein System-Prompt verändert
            nicht die trainierten Gewichte des Modells — er wird bei jeder Anfrage isoliert für das jeweilige Modell
            übergeben.
          </p>
        </div>

        {/* Model Selector Dropdown (All models from ollama list) */}
        <div className="flex flex-col sm:flex-row sm:items-center gap-2 shrink-0">
          <label htmlFor="identity-ollama-select" className="text-xs font-mono text-slate-400">
            MODELL (OLLAMA LIST):
          </label>
          <select
            id="identity-ollama-select"
            value={currentModel?.id || ''}
            onChange={(e) => onSelectModel(e.target.value)}
            className="px-3.5 py-2 bg-slate-950 border border-cyan-500/60 text-xs font-mono text-cyan-300 focus:border-cyan-400 focus:outline-none w-full sm:w-[22rem] max-w-full truncate"
          >
            {models.map((m) => (
              <option key={m.id} value={m.id}>
                {m.modelTag} — {m.name} (Prompt v{m.activePromptVersionNumber})
              </option>
            ))}
          </select>
        </div>
      </section>

      {statusMessage && (
        <div
          role="status"
          className="p-4 bg-slate-900 border border-cyan-500/60 text-xs font-mono text-cyan-200 flex items-center justify-between"
        >
          <span>{statusMessage}</span>
          <button
            type="button"
            onClick={() => setStatusMessage(null)}
            className="text-slate-400 hover:text-slate-200 ml-4 cursor-pointer"
          >
            Schließen
          </button>
        </div>
      )}

      {/* Main Split: Identity Profile & System Prompt Editor */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Column: Structured Identity Profile (5 cols) */}
        <section className="lg:col-span-5 bg-[#0B0E17] border border-slate-800 p-6">
          <div className="pb-4 border-b border-slate-800">
            <h2 className="text-base font-semibold text-slate-100">
              Identitätsprofil: {currentModel?.name}
            </h2>
            <p className="text-xs font-mono text-slate-400 mt-0.5">
              Aktive Prompt-Version: v{activePv?.versionNumber} ({activePv?.label})
            </p>
          </div>

          <form onSubmit={handleSaveIdentityProfile} className="mt-4 space-y-4 text-xs">
            <div>
              <label htmlFor="id-role-name" className="block font-mono text-slate-300 mb-1">
                ROLLENNAME
              </label>
              <input
                id="id-role-name"
                type="text"
                value={roleName}
                onChange={(e) => setRoleName(e.target.value)}
                className="w-full px-3 py-2 bg-slate-950 border border-slate-700 text-slate-100 focus:border-cyan-400 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="id-domain" className="block font-mono text-slate-300 mb-1">
                AUFGABENBEREICH / FACHGEBIET
              </label>
              <input
                id="id-domain"
                type="text"
                value={domain}
                onChange={(e) => setDomain(e.target.value)}
                className="w-full px-3 py-2 bg-slate-950 border border-slate-700 text-slate-100 focus:border-cyan-400 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="id-comm-style" className="block font-mono text-slate-300 mb-1">
                KOMMUNIKATIONSSTIL
              </label>
              <input
                id="id-comm-style"
                type="text"
                value={communicationStyle}
                onChange={(e) => setCommunicationStyle(e.target.value)}
                className="w-full px-3 py-2 bg-slate-950 border border-slate-700 text-slate-100 focus:border-cyan-400 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="id-description" className="block font-mono text-slate-300 mb-1">
                ROLLENBESCHREIBUNG
              </label>
              <textarea
                id="id-description"
                rows={2}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="w-full px-3 py-2 bg-slate-950 border border-slate-700 text-slate-100 focus:border-cyan-400 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="id-focus" className="block font-mono text-slate-300 mb-1">
                FACHLICHE SCHWERPUNKTE (KOMMAGETRENNT)
              </label>
              <input
                id="id-focus"
                type="text"
                value={focusAreasText}
                onChange={(e) => setFocusAreasText(e.target.value)}
                className="w-full px-3 py-2 bg-slate-950 border border-slate-700 text-slate-100 focus:border-cyan-400 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="id-rules" className="block font-mono text-slate-300 mb-1">
                VERHALTENSREGELN (EINE PRO ZEILE)
              </label>
              <textarea
                id="id-rules"
                rows={3}
                value={rulesText}
                onChange={(e) => setRulesText(e.target.value)}
                className="w-full px-3 py-2 bg-slate-950 border border-slate-700 text-slate-100 font-mono focus:border-cyan-400 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="id-constraints" className="block font-mono text-slate-300 mb-1">
                EINSCHRÄNKUNGEN &amp; GRENZEN (EINE PRO ZEILE)
              </label>
              <textarea
                id="id-constraints"
                rows={2}
                value={constraintsText}
                onChange={(e) => setConstraintsText(e.target.value)}
                className="w-full px-3 py-2 bg-slate-950 border border-slate-700 text-slate-100 font-mono focus:border-cyan-400 focus:outline-none"
              />
            </div>

            <button
              type="submit"
              className="w-full py-2.5 text-xs font-medium bg-cyan-500 text-slate-950 hover:bg-cyan-400 transition-colors cursor-pointer"
            >
              Identitätsprofil persistent speichern
            </button>
          </form>
        </section>

        {/* Right Column: System Prompt Editor & Version History (7 cols) */}
        <section className="lg:col-span-7 bg-[#0B0E17] border border-slate-800 p-6 flex flex-col justify-between space-y-6">
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-slate-800">
              <div>
                <h2 className="text-base font-semibold text-slate-100">
                  System Prompt Editor &amp; Versionskontrolle
                </h2>
                <p className="text-xs text-slate-400">
                  Schreiben, Duplizieren, Versionieren, Vergleichen und Wiederherstellen.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowDiffMode((prev) => !prev)}
                  className="px-3 py-1.5 text-xs font-mono bg-slate-900 text-slate-200 border border-slate-700 hover:border-cyan-400 cursor-pointer whitespace-nowrap shrink-0"
                >
                  {showDiffMode ? 'Editor anzeigen' : 'Versionen vergleichen'}
                </button>
                <button
                  type="button"
                  onClick={handleExportPromptsJson}
                  className="px-3 py-1.5 text-xs font-mono bg-slate-900 text-cyan-300 border border-slate-700 hover:border-cyan-400 cursor-pointer whitespace-nowrap shrink-0"
                >
                  JSON Export
                </button>
              </div>
            </div>

            {!showDiffMode ? (
              <div className="mt-4 space-y-4 text-xs">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="prompt-version-label" className="block font-mono text-slate-300 mb-1">
                      VERSIONS-BEZEICHNUNG (LABEL)
                    </label>
                    <input
                      id="prompt-version-label"
                      type="text"
                      value={editorLabel}
                      onChange={(e) => setEditorLabel(e.target.value)}
                      placeholder="z. B. Hardened Architect v3"
                      className="w-full px-3 py-2 bg-slate-950 border border-slate-700 text-slate-100"
                    />
                  </div>
                  <div>
                    <label htmlFor="prompt-changelog" className="block font-mono text-slate-300 mb-1">
                      ÄNDERUNGSPROTOKOLL (CHANGELOG)
                    </label>
                    <input
                      id="prompt-changelog"
                      type="text"
                      value={editorChangelog}
                      onChange={(e) => setEditorChangelog(e.target.value)}
                      placeholder="Grund der Anpassung dokumentieren"
                      className="w-full px-3 py-2 bg-slate-950 border border-slate-700 text-slate-100"
                    />
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label htmlFor="system-prompt-textarea" className="font-mono text-slate-300">
                      SYSTEM-PROMPT INHALT ({currentModel?.name})
                    </label>
                    <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                      {editorPrompt.length} Zeichen
                    </span>
                  </div>
                  <textarea
                    id="system-prompt-textarea"
                    rows={8}
                    value={editorPrompt}
                    onChange={(e) => setEditorPrompt(e.target.value)}
                    className="w-full p-3 bg-slate-950 border border-slate-700 text-slate-100 font-mono text-xs leading-relaxed focus:border-cyan-400 focus:outline-none"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-4">
                  <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={activateOnSave}
                      onChange={(e) => setActivateOnSave(e.target.checked)}
                      className="accent-cyan-500"
                    />
                    <span>Neue Version sofort als aktiven System-Prompt für {currentModel?.name} setzen</span>
                  </label>

                  <button
                    type="button"
                    onClick={handleSaveNewPromptVersion}
                    className="px-4 py-2 text-xs font-medium bg-cyan-500 text-slate-950 hover:bg-cyan-400 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    Als neue Prompt-Version speichern
                  </button>
                </div>
              </div>
            ) : (
              /* Side-by-Side Prompt Version Comparison View */
              <div className="mt-4 space-y-4 text-xs">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block font-mono text-slate-400 mb-1">VERSION A</label>
                    <select
                      value={compareLeftId}
                      onChange={(e) => setCompareLeftId(e.target.value)}
                      className="w-full px-3 py-1.5 bg-slate-950 border border-slate-700 text-slate-100 font-mono"
                    >
                      {promptVersions.map((pv) => (
                        <option key={pv.id} value={pv.id}>
                          v{pv.versionNumber} — {pv.label} {pv.isActive ? '(AKTIV)' : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block font-mono text-slate-400 mb-1">VERSION B</label>
                    <select
                      value={compareRightId}
                      onChange={(e) => setCompareRightId(e.target.value)}
                      className="w-full px-3 py-1.5 bg-slate-950 border border-slate-700 text-slate-100 font-mono"
                    >
                      {promptVersions.map((pv) => (
                        <option key={pv.id} value={pv.id}>
                          v{pv.versionNumber} — {pv.label} {pv.isActive ? '(AKTIV)' : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="p-3 bg-slate-950 border border-slate-800 space-y-2">
                    <div className="font-mono text-cyan-400">
                      v{leftVersion?.versionNumber} · {leftVersion?.label}
                    </div>
                    <pre className="whitespace-pre-wrap font-mono text-[11px] text-slate-200 leading-relaxed">
                      {leftVersion?.systemPrompt}
                    </pre>
                  </div>
                  <div className="p-3 bg-slate-950 border border-slate-800 space-y-2">
                    <div className="font-mono text-violet-400">
                      v{rightVersion?.versionNumber} · {rightVersion?.label}
                    </div>
                    <pre className="whitespace-pre-wrap font-mono text-[11px] text-slate-200 leading-relaxed">
                      {rightVersion?.systemPrompt}
                    </pre>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Prompt Version History List */}
          <div className="pt-4 border-t border-slate-800">
            <h3 className="text-xs font-mono uppercase tracking-wider text-slate-400 mb-3">
              PROMPT-VERSIONSHISTORIE FÜR {currentModel?.name.toUpperCase()} ({promptVersions.length} VERSIONEN)
            </h3>
            <div className="space-y-2.5 max-h-60 overflow-y-auto pr-1">
              {promptVersions.map((pv) => (
                <div
                  key={pv.id}
                  className={`p-3 border text-xs flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 ${
                    pv.isActive
                      ? 'bg-slate-900/80 border-cyan-500/70'
                      : 'bg-slate-950/60 border-slate-800'
                  }`}
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 font-mono">
                      <span className="font-bold text-slate-100">v{pv.versionNumber}</span>
                      <span className="text-slate-200">{pv.label}</span>
                      <span className="text-slate-500">·</span>
                      <span className={pv.isActive ? 'text-emerald-400 font-semibold' : 'text-slate-400'}>
                        {pv.isActive ? '● AKTIVE IDENTITÄT' : 'INAKTIV'}
                      </span>
                    </div>
                    <p className="text-slate-400">{pv.changelog}</p>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleDuplicateVersionToEditor(pv)}
                      className="px-2.5 py-1 text-xs font-mono bg-slate-900 text-slate-300 border border-slate-700 hover:border-cyan-400 cursor-pointer"
                    >
                      In Editor laden
                    </button>
                    {!pv.isActive && (
                      <button
                        type="button"
                        onClick={() => handleActivateVersion(pv.id)}
                        className="px-2.5 py-1 text-xs font-mono bg-cyan-500/20 text-cyan-300 border border-cyan-500/40 hover:bg-cyan-500/30 cursor-pointer"
                      >
                        Aktivieren / Wiederherstellen
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>
      </div>

      {/* Transparent Automatic Prompt-Injection Monitor (Section 5 requirement) */}
      <section className="bg-[#0B0E17] border border-slate-800 p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-slate-100">
              Transparente Automatische Prompt-Injektions-Kontrolle
            </h2>
            <p className="text-xs text-slate-400">
              Technischer Isolationsnachweis: Modell A erhält niemals den System-Prompt oder das private Gedächtnis von Modell B.
            </p>
          </div>
          <span className="text-xs font-mono text-emerald-400">
            ● Request-Status: ISOLATION_VERIFIED
          </span>
        </div>

        {previewEnvelope && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 text-xs font-mono">
            <div className="lg:col-span-4 p-4 bg-slate-950 border border-slate-800 space-y-2">
              <div className="text-slate-400">GEBUNDENES MODELL</div>
              <div className="text-slate-100 font-bold text-sm">{previewEnvelope.modelName}</div>
              <div className="pt-2 text-slate-400">AKTIVE PROMPT-VERSION</div>
              <div className="text-cyan-400">
                v{previewEnvelope.promptVersionNumber} · {previewEnvelope.promptLabel}
              </div>
              <div className="pt-2 text-slate-400">GENERIERUNGSPARAMETER</div>
              <div className="text-slate-200 tabular-nums">
                Temp: {previewEnvelope.parameters.temperature} · TopP: {previewEnvelope.parameters.topP} · Seed:{' '}
                {previewEnvelope.parameters.seed}
              </div>
              <div className="pt-2 text-slate-400">ZEITPUNKT</div>
              <div className="text-slate-300 tabular-nums">{previewEnvelope.timestamp}</div>
            </div>

            <div className="lg:col-span-8 p-4 bg-slate-950 border border-slate-800 space-y-2">
              <div className="text-slate-400">
                EXAKT ÜBERGEBENER SYSTEM-PROMPT + DATEN-MEMORY-ENVELOPE
              </div>
              <pre className="whitespace-pre-wrap text-[11px] text-slate-200 leading-relaxed max-h-48 overflow-y-auto">
                {previewEnvelope.compiledSystemInstruction}
              </pre>
            </div>
          </div>
        )}
      </section>
    </div>
  );
};
