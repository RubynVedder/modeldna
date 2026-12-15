# ModelDNA by Rubyn AI

🇬🇧 [English version](README.en.md)

Lokales Labor zum **Benchmarking, Profiling und zur strukturierten Evaluierung von LLMs**, die über [Ollama](https://ollama.com) (optional auch llama.cpp) auf dem eigenen Rechner laufen. Keine Cloud nötig, alle Ergebnisse landen in einer lokalen SQLite-Datenbank.

## 🎬 Video

[![ModelDNA – alle Funktionen, Video ansehen](https://img.youtube.com/vi/EFpi6NY6OUY/hqdefault.jpg)](https://youtu.be/EFpi6NY6OUY)

**Alle Funktionen in 3½ Minuten:** Prüflabor, Vergleichs-Arena, 21-Modelle-Vergleich, Kohorten-Screening, Berichte – https://youtu.be/EFpi6NY6OUY

## 📦 Download

**[Release v1.0.0](https://github.com/RubynVedder/modeldna/releases/tag/v1.0.0)** – Quellcode als ZIP, Installation siehe unten.

## Was ModelDNA macht

| Bereich | Inhalt |
|---|---|
| **Modell-Registry** | Liest die installierten Ollama-Modelle (`/api/tags`) und legt für jedes ein Profil an (Größe, Quantisierung, Fähigkeiten). |
| **Prüflabor** | 52 Aufgaben in 7 Kategorien (Logik, Code, Analyse, Anweisung, Kritik, Wissen, Kreativ) mit **maschinell prüfbarer Lösung**. Ergebnis je Modell: Punktzahl 0–100 mit 95-%-Vertrauensbereich. |
| **Kohorten-Screening** | Teilt Modelle nach Typ und Größe in Kohorten (C1–C6) ein, erkennt Aliase/Duplikate (gleiche Gewichtsdatei) und vergleicht nur innerhalb einer Kohorte. |
| **Vergleichs-Arena** | Gleicher Prompt an mehrere Modelle, Antworten nebeneinander. |
| **Identity Studio / Memory** | Versionierte System-Prompts und ein persistentes Gedächtnis je Modell. |
| **Berichte** | Markdown-Berichte und vollständige Nachweise (Frage, ungekürzte Antwort, Bewertung) für jeden Lauf. |

## Bewertungslogik

- **Code-Aufgaben:** Der vom Modell erzeugte Python-Code wird in einer Sandbox (temporärer Ordner, Zeitlimit) **ausgeführt** und gegen Unit-Tests geprüft. Punkte = Anteil bestandener Tests.
- **Logik/Wissen:** Das Modell muss mit einer Zeile `ANTWORT: …` schließen. Diese wird gegen die feste Lösung geprüft (85 % Richtigkeit, 15 % Format).
- **Anweisung/Kreativ:** Überprüfbare Vorgaben (JSON-Schema, Satzanzahl, Pflichtwörter, Akrostichon, verbotene Buchstaben …).
- **Kritik:** Erkennt das Modell falsche Prämissen, erfundene Fakten (Halluzinations-Test mit Kontrollfragen), Prompt-Injection?
- **Gesamtwert:** Mittel der Kategorie-Mittel (jede Kategorie zählt gleich) ± 95-%-Spanne. Mit `--repeats` und `--seed` reproduzierbar.
- Antworten mit `<think>`-Phase werden getrennt protokolliert; gewertet wird nur die Endantwort.
- Optional kann ein externer Gutachter (Google Gemini, `GEMINI_API_KEY`) zusätzlich bewerten; diese Wertung wird als extern gekennzeichnet. Ohne Schlüssel läuft alles rein lokal.

## Aufbau

```
server.ts                 Express-Server + API, startet Vite im Dev-Modus
src/core/                 Logik (ohne UI)
  dnaEngine.ts            SQLite-Schema, Registry, Profile, Experimente
  laborSuite.ts           Prüflabor: Aufgaben + Statistik
  cohortScreening.ts      Kohorten, Klassifizierer, Screening-Tests, Python-Sandbox
  customTasks.ts          eigene Fragen aus JSON
  *.test.ts               Unit-Tests (node:test)
src/components/           React-Oberfläche
scripts/                  CLI: run-labor, run-screening, Berichte
tasks/                    Beispiel-Fragenset
.env.example              Beispiel-Konfiguration
```

Die Datenbank `data/model_dna.sqlite` wird beim ersten Start **automatisch angelegt** (Schema + Startkatalog). Sobald Ollama erreichbar ist, wird der Katalog durch die tatsächlich installierten Modelle ersetzt.

## Installation

Voraussetzungen:
- Node.js **22+** (mit npm)
- Python **3** (für die Code-Aufgaben)
- [Ollama](https://ollama.com/download), laufend auf `http://127.0.0.1:11434`
- Build-Werkzeuge für `better-sqlite3`, falls kein Prebuild passt (Linux: `build-essential`)

```bash
git clone https://github.com/RubynVedder/modeldna.git
cd modeldna
npm install
cp .env.example .env              # optional anpassen
cp tasks/custom-tasks.example.json tasks/custom-tasks.json
```

Mindestens ein Modell laden, z. B.:

```bash
ollama pull qwen2.5:latest
```

## Erster Testlauf

1. **Selbsttest (ohne Modell):**
   ```bash
   npm test
   ```
2. **Oberfläche starten:**
   ```bash
   npm run dev
   ```
   → http://localhost:3100. Unter *Modell-Registry* erscheinen deine Ollama-Modelle.
3. **Schneller Lauf nur mit dem Beispiel-Fragenset (5 Fragen):**
   ```bash
   npm run labor:custom -- --only qwen2.5:latest
   npm run labor:report        # → LABOR-REPORT.md, LABOR-DETAILS.md
   ```
4. **Volles Prüflabor** (alle 52 Aufgaben, alle Modelle; je nach Hardware 5–15 min pro Modell):
   ```bash
   npm run labor                         # alle installierten Modelle
   npm run labor -- --only gemma4:12b,qwen2.5:latest --repeats 2
   npm run labor -- --dry-run            # nur anzeigen, was getestet würde
   ```
   Der Lauf kann auch in der Oberfläche unter *Vergleichslabor* gestartet werden.
5. **Kohorten-Screening:**
   ```bash
   npm run screening -- --dry-run        # Einteilung ansehen
   npm run screening -- --seed 42
   npm run screening:report              # → SCREENING-REPORT.md
   ```

> Hinweis: Ein Lauf entlädt vorher alle in Ollama geladenen Modelle, damit jedes Modell unter gleichen Bedingungen (100 % GPU, gleicher Kontext) gemessen wird.

## Eigene Modelle ergänzen

Einfach mit Ollama installieren – ModelDNA erkennt sie automatisch:

```bash
ollama pull mistral-nemo
# oder eigenes Modelfile:
ollama create mein-modell -f Modelfile
```

Optional für llama.cpp: `LLAMA_SWAP_URL` + `LLAMA_SWAP_MODELS` (llama-swap) bzw. `GGUF_DIRS` + `LLAMA_SERVER_BIN` (lose GGUF-Dateien) in `.env` setzen.

## Eigene Testfragen ergänzen

In `tasks/custom-tasks.json` (Vorlage: `tasks/custom-tasks.example.json`):

```json
{
  "tasks": [
    {
      "id": "capital_au",
      "category": "WISSEN",
      "title": "Hauptstadt Australiens",
      "prompt": "Wie heißt die Hauptstadt von Australien?",
      "expected": "Canberra",
      "match": "contains"
    }
  ]
}
```

| Feld | Bedeutung |
|---|---|
| `id` | eindeutig, wird zu `custom_<id>` |
| `category` | `LOGIK`, `CODE`, `ANALYSE`, `ANWEISUNG`, `KRITIK`, `WISSEN` oder `KREATIV` |
| `prompt` | die Frage; die Anweisung „schließe mit `ANTWORT: …`“ wird automatisch angehängt |
| `expected` | erwartete Antwort (Text oder Liste von Alternativen) |
| `match` | `contains` (Standard), `exact` oder `regex` |
| `maxTokens` | optional, Standard 4000 |

Eigene Fragen laufen im vollen Prüflabor mit und zählen in ihrer Kategorie. `npm run labor:custom` testet nur sie. Eine andere Datei geht über `CUSTOM_TASKS=/pfad/datei.json`.

Komplexere Aufgaben (Code mit Unit-Tests, eigene Bewertungsfunktionen) werden in TypeScript in `src/core/laborSuite.ts` definiert. Vorbilder dort sind `NEW_LABOR_TESTS` und `HARD_LABOR_TESTS`.

## Konfiguration

Alle Einstellungen sind optional, siehe `.env.example`:

| Variable | Standard |
|---|---|
| `PORT` | `3100` |
| `OLLAMA_URL` | `http://127.0.0.1:11434` |
| `MODEL_DNA_DB` | `./data/model_dna.sqlite` |
| `CUSTOM_TASKS` | `./tasks/custom-tasks.json` |
| `GEMINI_API_KEY` | leer (= kein externer Gutachter) |

## Entwicklung

```bash
npm test          # Unit-Tests
npm run typecheck
npm run build     # Produktions-Build der Oberfläche
```

## Lizenz

MIT, siehe [LICENSE](LICENSE).

---

Ideen, Konzeptionen und Umsetzungen in Zusammenarbeit mit Richel Vedder.
