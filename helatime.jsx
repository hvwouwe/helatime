import React, { useEffect, useMemo, useState } from "react";

const STORAGE_KEY = "algemene-proces-tijdmeting-v6";
const DEFAULT_PROCESSES = [];

function createId(prefix = "id") {
  if (typeof crypto !== "undefined" && crypto.randomUUID) return crypto.randomUUID();
  return `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function formatDuration(totalSeconds) {
  const safeSeconds = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  const h = Math.floor(safeSeconds / 3600);
  const m = Math.floor((safeSeconds % 3600) / 60);
  const s = safeSeconds % 60;

  if (h > 0) return `${h}u ${String(m).padStart(2, "0")}m ${String(s).padStart(2, "0")}s`;
  if (m > 0) return `${m}m ${String(s).padStart(2, "0")}s`;
  return `${s}s`;
}

function escapeCsv(value) {
  return `"${String(value ?? "").replaceAll('"', '""')}"`;
}

function normalizeCounter(counter) {
  return {
    id: counter?.id || createId("counter"),
    name: counter?.name || "Naamloze counter"
  };
}

function normalizeStep(step) {
  return {
    id: step?.id || createId("step"),
    name: step?.name || "Naamloze stap",
    counters: Array.isArray(step?.counters) ? step.counters.map(normalizeCounter) : []
  };
}

function normalizeProcess(process) {
  const globalCounters = Array.isArray(process?.globalCounters)
    ? process.globalCounters.map(normalizeCounter)
    : Array.isArray(process?.counters)
      ? process.counters.map(normalizeCounter)
      : Array.isArray(process?.manualTimers)
        ? process.manualTimers.map(normalizeCounter)
        : [];

  return {
    id: process?.id || createId("process"),
    name: process?.name || "Naamloos proces",
    description: process?.description || "",
    steps: Array.isArray(process?.steps) ? process.steps.map(normalizeStep) : [],
    globalCounters
  };
}

function getAllCountersForStep(session, stepMeasurement) {
  const globalCounters = Array.isArray(session?.globalCounters)
    ? session.globalCounters.map((counter) => ({ ...counter, type: "Globaal" }))
    : [];
  const stepCounters = Array.isArray(stepMeasurement?.stepCounters)
    ? stepMeasurement.stepCounters.map((counter) => ({ ...counter, type: "Stap" }))
    : [];
  return [...globalCounters, ...stepCounters];
}

function getStepDurationSeconds(stepMeasurement, nowMs) {
  const finished = Math.max(0, Number(stepMeasurement?.durationSeconds) || 0);
  if (stepMeasurement?.status === "Actief" && stepMeasurement?.startedAtMs) {
    return finished + Math.max(0, Math.floor((nowMs - stepMeasurement.startedAtMs) / 1000));
  }
  return finished;
}

function getSessionTotalSeconds(session, nowMs) {
  return (session?.stepMeasurements || []).reduce(
    (sum, stepMeasurement) => sum + getStepDurationSeconds(stepMeasurement, nowMs),
    0
  );
}

function getCounterValue(stepMeasurement, counterId) {
  return Math.max(0, Number(stepMeasurement?.counters?.[counterId]) || 0);
}

function toCsv(sessions, nowMs) {
  const headers = [
    "Sessie ID",
    "Sessienaam",
    "Proces",
    "Gebruiker",
    "Case referentie",
    "Status sessie",
    "Processtap",
    "Volgorde stap",
    "Stap status",
    "Stap duur seconden",
    "Stap duur minuten",
    "Counter type",
    "Counter",
    "Counter waarde",
    "Notitie"
  ];

  const rows = [];

  for (const session of sessions || []) {
    for (const stepMeasurement of session.stepMeasurements || []) {
      const counters = getAllCountersForStep(session, stepMeasurement);
      const countersToExport = counters.length ? counters : [{ id: "", name: "", type: "" }];
      const durationSeconds = getStepDurationSeconds(stepMeasurement, nowMs);

      for (const counter of countersToExport) {
        rows.push([
          session.sessionId,
          session.sessionName,
          session.processName,
          session.userName,
          session.caseRef,
          session.status,
          stepMeasurement.stepName,
          stepMeasurement.order,
          stepMeasurement.status,
          durationSeconds,
          (durationSeconds / 60).toFixed(2),
          counter.type,
          counter.name,
          counter.id ? getCounterValue(stepMeasurement, counter.id) : "",
          session.note
        ].map(escapeCsv).join(";"));
      }
    }
  }

  return [headers.join(";"), ...rows].join("\n");
}

function runSelfTests() {
  const results = [];
  const assert = (name, condition) => results.push({ name, passed: Boolean(condition) });

  assert("formatDuration seconden", formatDuration(9) === "9s");
  assert("formatDuration minuten", formatDuration(65) === "1m 05s");
  assert("formatDuration uren", formatDuration(3661) === "1u 01m 01s");
  assert("counter default is nul", getCounterValue({ counters: {} }, "mail") === 0);
  assert("stapduur zonder actieve timer", getStepDurationSeconds({ durationSeconds: 120, status: "Gestopt" }, Date.now()) === 120);

  const csv = toCsv([
    {
      sessionId: "S1",
      sessionName: "Meting 1",
      processName: "Proces A",
      userName: "Tester",
      caseRef: "Case 123",
      status: "Actief",
      note: "Tekst met \"quote\"",
      globalCounters: [{ id: "mail", name: "Aantal mails" }],
      stepMeasurements: [
        {
          stepId: "st1",
          stepName: "Stap 1",
          order: 1,
          status: "Gestopt",
          durationSeconds: 120,
          stepCounters: [{ id: "fout", name: "Aantal fouten" }],
          counters: { mail: 2, fout: 1 }
        }
      ]
    }
  ], Date.now());

  assert("CSV bevat headers", csv.startsWith("Sessie ID;Sessienaam;Proces"));
  assert("CSV berekent minuten", csv.includes('"2.00"'));
  assert("CSV bevat globale counter", csv.includes('"Globaal";"Aantal mails";"2"'));
  assert("CSV bevat stapcounter", csv.includes('"Stap";"Aantal fouten";"1"'));
  assert("CSV escaped quotes", csv.includes('"Tekst met ""quote"""'));

  const noCounterCsv = toCsv([
    {
      sessionId: "S2",
      sessionName: "Meting zonder counter",
      processName: "Proces B",
      userName: "Tester",
      caseRef: "",
      status: "Afgerond",
      note: "",
      globalCounters: [],
      stepMeasurements: [
        {
          stepId: "st2",
          stepName: "Stap zonder counter",
          order: 1,
          status: "Gestopt",
          durationSeconds: 60,
          stepCounters: [],
          counters: {}
        }
      ]
    }
  ], Date.now());
  assert("CSV werkt zonder counters", noCounterCsv.includes('"Stap zonder counter"'));

  return results;
}

function Card({ children, className = "" }) {
  return <section className={`rounded-2xl border border-slate-200 bg-white shadow-sm ${className}`}>{children}</section>;
}

function Button({ children, onClick, disabled, variant = "primary", className = "", type = "button", title }) {
  const base = "inline-flex items-center justify-center rounded-xl px-4 py-2 text-sm font-semibold transition disabled:cursor-not-allowed disabled:opacity-50";
  const style = variant === "secondary"
    ? "border border-slate-300 bg-white text-slate-900 hover:bg-slate-50"
    : variant === "danger"
      ? "border border-red-200 bg-white text-red-700 hover:bg-red-50"
      : variant === "soft"
        ? "bg-slate-100 text-slate-900 hover:bg-slate-200"
        : "bg-slate-900 text-white hover:bg-slate-700";

  return (
    <button type={type} title={title} onClick={onClick} disabled={disabled} className={`${base} ${style} ${className}`}>
      {children}
    </button>
  );
}

function TabButton({ active, children, onClick }) {
  return (
    <button type="button" onClick={onClick} className={`rounded-xl px-4 py-2 text-sm font-semibold transition ${active ? "bg-slate-900 text-white" : "bg-white text-slate-700 hover:bg-slate-100"}`}>
      {children}
    </button>
  );
}

function Field({ label, children }) {
  return (
    <label className="space-y-1">
      <span className="text-sm font-medium text-slate-700">{label}</span>
      {children}
    </label>
  );
}

function AppInput(props) {
  return <input {...props} className={`w-full rounded-xl border border-slate-300 p-3 ${props.className || ""}`} />;
}

function AppTextarea(props) {
  return <textarea {...props} className={`min-h-24 w-full rounded-xl border border-slate-300 p-3 ${props.className || ""}`} />;
}

function AppSelect(props) {
  return <select {...props} className={`w-full rounded-xl border border-slate-300 p-3 ${props.className || ""}`} />;
}

export default function ProcesTijdmetingApp() {
  const [activeTab, setActiveTab] = useState("processen");
  const [processes, setProcesses] = useState(DEFAULT_PROCESSES);
  const [sessions, setSessions] = useState([]);
  const [nowMs, setNowMs] = useState(Date.now());
  const [showTests, setShowTests] = useState(false);

  const [newProcessName, setNewProcessName] = useState("");
  const [newProcessDescription, setNewProcessDescription] = useState("");
  const [selectedProcessId, setSelectedProcessId] = useState("");
  const [newStepNameByProcess, setNewStepNameByProcess] = useState({});
  const [newGlobalCounterNameByProcess, setNewGlobalCounterNameByProcess] = useState({});
  const [newStepCounterNameByStep, setNewStepCounterNameByStep] = useState({});

  const [sessionProcessId, setSessionProcessId] = useState("");
  const [sessionName, setSessionName] = useState("");
  const [sessionUserName, setSessionUserName] = useState("");
  const [sessionCaseRef, setSessionCaseRef] = useState("");
  const [sessionNote, setSessionNote] = useState("");

  const testResults = useMemo(() => runSelfTests(), []);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (!saved) return;
      const parsed = JSON.parse(saved);
      const loadedProcesses = Array.isArray(parsed.processes) ? parsed.processes.map(normalizeProcess) : [];
      const loadedSessions = Array.isArray(parsed.sessions) ? parsed.sessions : [];
      setProcesses(loadedProcesses);
      setSessions(loadedSessions);
      if (loadedProcesses[0]?.id) {
        setSelectedProcessId(loadedProcesses[0].id);
        setSessionProcessId(loadedProcesses[0].id);
      }
    } catch {
      setProcesses(DEFAULT_PROCESSES);
      setSessions([]);
    }
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ processes, sessions }));
    } catch {
      // App blijft bruikbaar, maar bewaart dan niet lokaal.
    }
  }, [processes, sessions]);

  useEffect(() => {
    const interval = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(interval);
  }, []);

  const selectedProcess = useMemo(
    () => processes.find((process) => process.id === selectedProcessId) || processes[0] || null,
    [processes, selectedProcessId]
  );
  const sessionProcess = useMemo(
    () => processes.find((process) => process.id === sessionProcessId) || processes[0] || null,
    [processes, sessionProcessId]
  );
  const activeSessions = sessions.filter((session) => session.status === "Actief");
  const completedSessions = sessions.filter((session) => session.status === "Afgerond");
  const totalSeconds = sessions.reduce((sum, session) => sum + getSessionTotalSeconds(session, nowMs), 0);

  const stepStats = useMemo(() => {
    const grouped = {};
    for (const session of sessions) {
      for (const stepMeasurement of session.stepMeasurements || []) {
        const key = `${session.processName} - ${stepMeasurement.stepName}`;
        if (!grouped[key]) grouped[key] = { processName: session.processName, stepName: stepMeasurement.stepName, count: 0, total: 0 };
        grouped[key].count += 1;
        grouped[key].total += getStepDurationSeconds(stepMeasurement, nowMs);
      }
    }
    return Object.values(grouped)
      .map((item) => ({ ...item, avg: Math.round(item.total / item.count) }))
      .sort((a, b) => b.total - a.total);
  }, [sessions, nowMs]);

  function addProcess() {
    const name = newProcessName.trim();
    if (!name) return;
    const process = { id: createId("process"), name, description: newProcessDescription.trim(), steps: [], globalCounters: [] };
    setProcesses((prev) => [...prev, process]);
    setSelectedProcessId(process.id);
    setSessionProcessId(process.id);
    setNewProcessName("");
    setNewProcessDescription("");
  }

  function deleteProcess(processId) {
    setProcesses((prev) => {
      const next = prev.filter((process) => process.id !== processId);
      if (selectedProcessId === processId) setSelectedProcessId(next[0]?.id || "");
      if (sessionProcessId === processId) setSessionProcessId(next[0]?.id || "");
      return next;
    });
  }

  function addStep(processId) {
    const name = (newStepNameByProcess[processId] || "").trim();
    if (!name) return;
    const step = { id: createId("step"), name, counters: [] };
    setProcesses((prev) => prev.map((process) => process.id === processId ? { ...process, steps: [...process.steps, step] } : process));
    setNewStepNameByProcess((prev) => ({ ...prev, [processId]: "" }));
  }

  function handleStepKeyDown(event, processId) {
    if (event.key !== "Enter") return;
    event.preventDefault();
    addStep(processId);
  }

  function deleteStep(processId, stepId) {
    setProcesses((prev) => prev.map((process) => process.id === processId ? { ...process, steps: process.steps.filter((step) => step.id !== stepId) } : process));
  }

  function addGlobalCounter(processId) {
    const name = (newGlobalCounterNameByProcess[processId] || "").trim();
    if (!name) return;
    const counter = { id: createId("counter"), name };
    setProcesses((prev) => prev.map((process) => process.id === processId ? { ...process, globalCounters: [...process.globalCounters, counter] } : process));
    setNewGlobalCounterNameByProcess((prev) => ({ ...prev, [processId]: "" }));
  }

  function handleGlobalCounterKeyDown(event, processId) {
    if (event.key !== "Enter") return;
    event.preventDefault();
    addGlobalCounter(processId);
  }

  function deleteGlobalCounter(processId, counterId) {
    setProcesses((prev) => prev.map((process) => process.id === processId ? { ...process, globalCounters: process.globalCounters.filter((counter) => counter.id !== counterId) } : process));
  }

  function addStepCounter(processId, stepId) {
    const name = (newStepCounterNameByStep[stepId] || "").trim();
    if (!name) return;
    const counter = { id: createId("counter"), name };
    setProcesses((prev) => prev.map((process) => process.id === processId ? {
      ...process,
      steps: process.steps.map((step) => step.id === stepId ? { ...step, counters: [...(step.counters || []), counter] } : step)
    } : process));
    setNewStepCounterNameByStep((prev) => ({ ...prev, [stepId]: "" }));
  }

  function handleStepCounterKeyDown(event, processId, stepId) {
    if (event.key !== "Enter") return;
    event.preventDefault();
    addStepCounter(processId, stepId);
  }

  function deleteStepCounter(processId, stepId, counterId) {
    setProcesses((prev) => prev.map((process) => process.id === processId ? {
      ...process,
      steps: process.steps.map((step) => step.id === stepId ? { ...step, counters: (step.counters || []).filter((counter) => counter.id !== counterId) } : step)
    } : process));
  }

  function startSession() {
    const process = processes.find((item) => item.id === sessionProcessId);
    if (!process || !sessionUserName.trim() || process.steps.length === 0) return;
    const now = new Date();
    const name = sessionName.trim() || `${process.name} - ${sessionUserName.trim()} - ${now.toLocaleString("nl-BE")}`;
    const globalCounters = process.globalCounters || [];
    const session = {
      sessionId: createId("session"),
      sessionName: name,
      processId: process.id,
      processName: process.name,
      globalCounters,
      userName: sessionUserName.trim(),
      caseRef: sessionCaseRef.trim(),
      note: sessionNote.trim(),
      status: "Actief",
      createdAt: now.toISOString(),
      endedAt: "",
      stepMeasurements: process.steps.map((step, index) => {
        const stepCounters = step.counters || [];
        const allCounterIds = [...globalCounters, ...stepCounters].map((counter) => counter.id);
        return {
          stepId: step.id,
          stepName: step.name,
          order: index + 1,
          status: "Niet gestart",
          startedAtMs: null,
          startedAt: "",
          lastStoppedAt: "",
          durationSeconds: 0,
          stepCounters,
          counters: Object.fromEntries(allCounterIds.map((counterId) => [counterId, 0]))
        };
      })
    };
    setSessions((prev) => [session, ...prev]);
    setSessionName("");
    setSessionCaseRef("");
    setSessionNote("");
  }

  function updateStepMeasurement(sessionId, stepId, updater) {
    setSessions((prev) => prev.map((session) => {
      if (session.sessionId !== sessionId) return session;
      return {
        ...session,
        stepMeasurements: (session.stepMeasurements || []).map((stepMeasurement) => stepMeasurement.stepId === stepId ? updater(stepMeasurement) : stepMeasurement)
      };
    }));
  }

  function startStepTimer(sessionId, stepId) {
    updateStepMeasurement(sessionId, stepId, (stepMeasurement) => {
      if (stepMeasurement.status === "Actief") return stepMeasurement;
      return { ...stepMeasurement, status: "Actief", startedAtMs: Date.now(), startedAt: stepMeasurement.startedAt || new Date().toISOString() };
    });
  }

  function stopStepTimer(sessionId, stepId) {
    updateStepMeasurement(sessionId, stepId, (stepMeasurement) => {
      if (stepMeasurement.status !== "Actief") return stepMeasurement;
      const extraSeconds = Math.max(1, Math.floor((Date.now() - stepMeasurement.startedAtMs) / 1000));
      return {
        ...stepMeasurement,
        status: "Gestopt",
        durationSeconds: Math.max(0, Number(stepMeasurement.durationSeconds) || 0) + extraSeconds,
        startedAtMs: null,
        lastStoppedAt: new Date().toISOString()
      };
    });
  }

  function changeCounter(sessionId, stepId, counterId, delta) {
    updateStepMeasurement(sessionId, stepId, (stepMeasurement) => {
      const currentValue = getCounterValue(stepMeasurement, counterId);
      return { ...stepMeasurement, counters: { ...(stepMeasurement.counters || {}), [counterId]: Math.max(0, currentValue + delta) } };
    });
  }

  function setCounterValue(sessionId, stepId, counterId, value) {
    updateStepMeasurement(sessionId, stepId, (stepMeasurement) => ({
      ...stepMeasurement,
      counters: { ...(stepMeasurement.counters || {}), [counterId]: Math.max(0, Number(value) || 0) }
    }));
  }

  function finishSession(sessionId) {
    const now = new Date();
    setSessions((prev) => prev.map((session) => {
      if (session.sessionId !== sessionId || session.status !== "Actief") return session;
      return {
        ...session,
        status: "Afgerond",
        endedAt: now.toISOString(),
        stepMeasurements: (session.stepMeasurements || []).map((stepMeasurement) => {
          if (stepMeasurement.status !== "Actief") return stepMeasurement;
          const extraSeconds = Math.max(1, Math.floor((Date.now() - stepMeasurement.startedAtMs) / 1000));
          return {
            ...stepMeasurement,
            status: "Gestopt",
            durationSeconds: Math.max(0, Number(stepMeasurement.durationSeconds) || 0) + extraSeconds,
            startedAtMs: null,
            lastStoppedAt: now.toISOString()
          };
        })
      };
    }));
  }

  function reopenSession(sessionId) {
    setSessions((prev) => prev.map((session) => session.sessionId === sessionId ? { ...session, status: "Actief", endedAt: "" } : session));
  }

  function deleteSession(sessionId) {
    setSessions((prev) => prev.filter((session) => session.sessionId !== sessionId));
  }

  function clearSessions() {
    setSessions([]);
  }

  function exportCsv() {
    if (!sessions.length) {
      window.alert("Er zijn nog geen sessies om te exporteren.");
      return;
    }

    try {
      const csv = toCsv(sessions, nowMs);
      const blob = new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `proces_tijdmeting_${new Date().toISOString().slice(0, 10)}.csv`;
      a.style.display = "none";
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (error) {
      console.error("CSV export mislukt:", error);
      try {
        const csv = toCsv(sessions, nowMs);
        navigator.clipboard.writeText(csv);
        window.alert("Download werd geblokkeerd. CSV is gekopieerd naar je klembord zodat je het in Excel kan plakken.");
      } catch {
        window.alert("Export mislukt in deze previewomgeving. Kopieer de data lokaal of test in een echte browseromgeving.");
      }
    }
  }

  const canStartSession = Boolean(sessionProcess && sessionUserName.trim() && sessionProcess.steps.length > 0);

  return (
    <div className="min-h-screen bg-slate-50 p-4 text-slate-900 md:p-8">
      <div className="mx-auto max-w-7xl space-y-6">
        <header className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <div>
            <p className="text-sm text-slate-500">Algemene tijdsmeting</p>
            <h1 className="text-3xl font-bold tracking-tight md:text-4xl">Helatime</h1>
            <p className="mt-2 max-w-2xl text-slate-600">Maak processen aan, voeg stappen en counters toe, en meet in een sessie de tijd per processtap.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => setShowTests((value) => !value)} variant="secondary">Tests</Button>
            <Button onClick={exportCsv} disabled={sessions.length === 0}>Export CSV</Button>
          </div>
        </header>

        {showTests && (
          <Card className="p-4">
            <h2 className="mb-2 text-lg font-semibold">Ingebouwde checks</h2>
            <div className="grid gap-2 md:grid-cols-2">
              {testResults.map((result) => (
                <div key={result.name} className={`rounded-xl border p-3 text-sm ${result.passed ? "border-emerald-200 bg-emerald-50" : "border-red-200 bg-red-50"}`}>
                  <strong>{result.passed ? "OK" : "Fout"}</strong> — {result.name}
                </div>
              ))}
            </div>
          </Card>
        )}

        <nav className="flex flex-wrap gap-2 rounded-2xl bg-slate-100 p-2">
          <TabButton active={activeTab === "processen"} onClick={() => setActiveTab("processen")}>1. Processen beheren</TabButton>
          <TabButton active={activeTab === "sessies"} onClick={() => setActiveTab("sessies")}>2. Sessies meten</TabButton>
          <TabButton active={activeTab === "resultaten"} onClick={() => setActiveTab("resultaten")}>3. Resultaten</TabButton>
        </nav>

        {activeTab === "processen" && (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
            <Card className="p-6 lg:col-span-1">
              <h2 className="text-xl font-semibold">Nieuw proces</h2>
              <p className="mt-1 text-sm text-slate-500">Maak eerst het proces aan. Daarna voeg je processtappen en counters toe.</p>
              <div className="mt-5 space-y-4">
                <Field label="Procesnaam">
                  <AppInput value={newProcessName} onChange={(e) => setNewProcessName(e.target.value)} placeholder="bv. Rekrutering kindbegeleider" />
                </Field>
                <Field label="Beschrijving">
                  <AppTextarea value={newProcessDescription} onChange={(e) => setNewProcessDescription(e.target.value)} placeholder="Optioneel: korte toelichting of scope" />
                </Field>
                <Button onClick={addProcess} disabled={!newProcessName.trim()} className="w-full">Proces toevoegen</Button>
              </div>
            </Card>

            <Card className="p-6 lg:col-span-2">
              <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
                <div>
                  <h2 className="text-xl font-semibold">Procesbeheer</h2>
                  <p className="mt-1 text-sm text-slate-500">Globale counters gelden voor elke stap. Stapcounters verschijnen enkel bij die stap.</p>
                </div>
                <div className="min-w-72">
                  <AppSelect value={selectedProcessId} onChange={(e) => setSelectedProcessId(e.target.value)}>
                    {processes.length === 0 && <option value="">Geen processen</option>}
                    {processes.map((process) => <option key={process.id} value={process.id}>{process.name}</option>)}
                  </AppSelect>
                </div>
              </div>

              {!selectedProcess && <p className="mt-6 text-sm text-slate-500">Maak eerst een proces aan.</p>}

              {selectedProcess && (
                <div className="mt-6 space-y-5">
                  <div className="rounded-2xl bg-slate-100 p-4">
                    <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
                      <div>
                        <h3 className="text-lg font-semibold">{selectedProcess.name}</h3>
                        {selectedProcess.description && <p className="mt-1 text-sm text-slate-600">{selectedProcess.description}</p>}
                        <p className="mt-2 text-sm text-slate-500">{selectedProcess.steps.length} stap(pen), {selectedProcess.globalCounters.length} globale counter(s)</p>
                      </div>
                      <Button variant="danger" onClick={() => deleteProcess(selectedProcess.id)}>Proces verwijderen</Button>
                    </div>
                  </div>

                  <div className="rounded-2xl border border-slate-200 p-4">
                    <h3 className="mb-1 font-semibold">Globale counters voor elke processtap</h3>
                    <p className="mb-3 text-sm text-slate-500">Deze tellers verschijnen bij elke stap, bv. aantal mails, aantal telefoons, aantal fouten.</p>
                    <div className="mb-3 flex flex-col gap-2 sm:flex-row">
                      <AppInput value={newGlobalCounterNameByProcess[selectedProcess.id] || ""} onChange={(e) => setNewGlobalCounterNameByProcess((prev) => ({ ...prev, [selectedProcess.id]: e.target.value }))} onKeyDown={(e) => handleGlobalCounterKeyDown(e, selectedProcess.id)} placeholder="bv. Aantal mails" />
                      <Button variant="secondary" onClick={() => addGlobalCounter(selectedProcess.id)} disabled={!(newGlobalCounterNameByProcess[selectedProcess.id] || "").trim()}>Toevoegen</Button>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {selectedProcess.globalCounters.length === 0 && <p className="rounded-xl border border-dashed border-slate-300 p-4 text-sm text-slate-500">Nog geen globale counters.</p>}
                      {selectedProcess.globalCounters.map((counter) => (
                        <div key={counter.id} className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white p-3">
                          <p className="font-medium">{counter.name}</p>
                          <Button variant="danger" onClick={() => deleteGlobalCounter(selectedProcess.id, counter.id)}>Wissen</Button>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="rounded-2xl border border-slate-200 p-4">
                    <h3 className="mb-1 font-semibold">Processtappen en stapcounters</h3>
                    <p className="mb-3 text-sm text-slate-500">Typ een stap en druk op Enter. Per stap kan je extra counters toevoegen die enkel daar verschijnen.</p>
                    <div className="mb-4 flex flex-col gap-2 sm:flex-row">
                      <AppInput value={newStepNameByProcess[selectedProcess.id] || ""} onChange={(e) => setNewStepNameByProcess((prev) => ({ ...prev, [selectedProcess.id]: e.target.value }))} onKeyDown={(e) => handleStepKeyDown(e, selectedProcess.id)} placeholder="bv. Kandidaat contacteren" />
                      <Button variant="secondary" onClick={() => addStep(selectedProcess.id)} disabled={!(newStepNameByProcess[selectedProcess.id] || "").trim()}>Stap toevoegen</Button>
                    </div>

                    <div className="space-y-3">
                      {selectedProcess.steps.length === 0 && <p className="rounded-xl border border-dashed border-slate-300 p-4 text-sm text-slate-500">Nog geen stappen.</p>}
                      {selectedProcess.steps.map((step, index) => (
                        <div key={step.id} className="rounded-2xl border border-slate-200 bg-white p-4">
                          <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
                            <div>
                              <p className="font-semibold">{index + 1}. {step.name}</p>
                              <p className="mt-1 text-xs text-slate-500">{(step.counters || []).length} stapcounter(s)</p>
                            </div>
                            <Button variant="danger" onClick={() => deleteStep(selectedProcess.id, step.id)}>Stap wissen</Button>
                          </div>

                          <div className="mt-4 rounded-xl bg-slate-50 p-3">
                            <p className="mb-2 text-sm font-semibold">Counters enkel voor deze stap</p>
                            <div className="mb-3 flex flex-col gap-2 sm:flex-row">
                              <AppInput value={newStepCounterNameByStep[step.id] || ""} onChange={(e) => setNewStepCounterNameByStep((prev) => ({ ...prev, [step.id]: e.target.value }))} onKeyDown={(e) => handleStepCounterKeyDown(e, selectedProcess.id, step.id)} placeholder="bv. Aantal ontbrekende documenten" />
                              <Button variant="secondary" onClick={() => addStepCounter(selectedProcess.id, step.id)} disabled={!(newStepCounterNameByStep[step.id] || "").trim()}>Counter toevoegen</Button>
                            </div>
                            <div className="flex flex-wrap gap-2">
                              {(step.counters || []).length === 0 && <span className="text-sm text-slate-500">Geen stapcounters.</span>}
                              {(step.counters || []).map((counter) => (
                                <div key={counter.id} className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white p-2">
                                  <span className="text-sm font-medium">{counter.name}</span>
                                  <Button variant="danger" onClick={() => deleteStepCounter(selectedProcess.id, step.id, counter.id)}>Wissen</Button>
                                </div>
                              ))}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </Card>
          </div>
        )}

        {activeTab === "sessies" && (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
            <Card className="p-6 lg:col-span-1">
              <h2 className="text-xl font-semibold">Nieuwe sessie</h2>
              <p className="mt-1 text-sm text-slate-500">Selecteer een proces. In de sessie krijg je alle processtappen onder elkaar te zien.</p>
              <div className="mt-5 space-y-4">
                <Field label="Proces">
                  <AppSelect value={sessionProcessId} onChange={(e) => setSessionProcessId(e.target.value)}>
                    {processes.length === 0 && <option value="">Geen processen</option>}
                    {processes.map((process) => <option key={process.id} value={process.id}>{process.name}</option>)}
                  </AppSelect>
                </Field>
                <Field label="Sessienaam">
                  <AppInput value={sessionName} onChange={(e) => setSessionName(e.target.value)} placeholder="Optioneel, bv. Kandidaat X / dossier 123" />
                </Field>
                <Field label="Gebruiker *">
                  <AppInput value={sessionUserName} onChange={(e) => setSessionUserName(e.target.value)} placeholder="Naam of initialen" />
                </Field>
                <Field label="Case referentie">
                  <AppInput value={sessionCaseRef} onChange={(e) => setSessionCaseRef(e.target.value)} placeholder="Dossier, kandidaat, aanvraag..." />
                </Field>
                <Field label="Notitie">
                  <AppTextarea value={sessionNote} onChange={(e) => setSessionNote(e.target.value)} placeholder="Optioneel: context, issue, vertraging..." />
                </Field>
                <Button onClick={startSession} disabled={!canStartSession} className="w-full">Sessie starten</Button>
                {sessionProcess && sessionProcess.steps.length === 0 && <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-800">Dit proces heeft nog geen processtappen. Voeg eerst stappen toe.</p>}
                {processes.length === 0 && <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-800">Er zijn nog geen processen. Maak eerst een proces aan via tabblad Processen.</p>}
              </div>
            </Card>

            <div className="space-y-4 lg:col-span-2">
              <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
                <div>
                  <h2 className="text-xl font-semibold">Sessies</h2>
                  <p className="mt-1 text-sm text-slate-500">Per sessie meet je de tijd per activiteit/processtap.</p>
                </div>
                <span className="rounded-full bg-slate-100 px-3 py-1 text-sm font-semibold text-slate-700">{activeSessions.length} actief</span>
              </div>

              {sessions.length === 0 && <Card className="p-5"><p className="text-center text-sm text-slate-500">Nog geen sessies.</p></Card>}

              {sessions.map((session) => (
                <Card key={session.sessionId} className="p-5">
                  <div className="mb-4 flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
                    <div>
                      <p className="text-lg font-semibold">{session.sessionName}</p>
                      <p className="text-sm text-slate-600">Proces: {session.processName}</p>
                      <p className="mt-1 text-sm text-slate-500">{session.userName}{session.caseRef ? ` — ${session.caseRef}` : ""}</p>
                      {session.note && <p className="mt-2 text-sm text-slate-600">{session.note}</p>}
                    </div>
                    <div className="flex flex-col gap-2 md:items-end">
                      <p className="text-2xl font-bold tabular-nums">{formatDuration(getSessionTotalSeconds(session, nowMs))}</p>
                      <div className="flex gap-2">
                        {session.status === "Actief" ? <Button onClick={() => finishSession(session.sessionId)}>Sessie afronden</Button> : <Button variant="secondary" onClick={() => reopenSession(session.sessionId)}>Heropenen</Button>}
                        <Button variant="danger" onClick={() => deleteSession(session.sessionId)}>Wissen</Button>
                      </div>
                    </div>
                  </div>

                  <div className="space-y-3">
                    {(session.stepMeasurements || []).map((stepMeasurement) => {
                      const isActive = stepMeasurement.status === "Actief";
                      const counters = getAllCountersForStep(session, stepMeasurement);
                      return (
                        <div key={stepMeasurement.stepId} className={`rounded-2xl border p-4 ${isActive ? "border-slate-900 bg-slate-50" : "border-slate-200 bg-white"}`}>
                          <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1fr_auto] xl:items-start">
                            <div>
                              <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
                                <p className="font-semibold">{stepMeasurement.order}. {stepMeasurement.stepName}</p>
                                <span className="text-xs text-slate-500">{stepMeasurement.status}</span>
                              </div>
                              <p className="mt-2 text-2xl font-bold tabular-nums">{formatDuration(getStepDurationSeconds(stepMeasurement, nowMs))}</p>
                            </div>

                            <div className="flex flex-wrap gap-2 xl:justify-end">
                              {isActive ? (
                                <Button onClick={() => stopStepTimer(session.sessionId, stepMeasurement.stepId)}>Stop activiteit</Button>
                              ) : (
                                <Button variant="secondary" disabled={session.status !== "Actief"} onClick={() => startStepTimer(session.sessionId, stepMeasurement.stepId)}>Start activiteit</Button>
                              )}
                            </div>
                          </div>

                          {counters.length > 0 && (
                            <div className="mt-4 grid grid-cols-1 gap-2 md:grid-cols-2 xl:grid-cols-3">
                              {counters.map((counter) => {
                                const value = getCounterValue(stepMeasurement, counter.id);
                                return (
                                  <div key={`${stepMeasurement.stepId}-${counter.id}`} className="rounded-xl border border-slate-200 bg-white p-3">
                                    <div className="mb-2 flex items-start justify-between gap-2">
                                      <p className="text-sm font-medium text-slate-700">{counter.name}</p>
                                      <span className="rounded-full bg-slate-100 px-2 py-1 text-xs text-slate-500">{counter.type}</span>
                                    </div>
                                    <div className="flex items-center gap-2">
                                      <Button variant="soft" disabled={session.status !== "Actief"} onClick={() => changeCounter(session.sessionId, stepMeasurement.stepId, counter.id, -1)}>-</Button>
                                      <input className="w-20 rounded-xl border border-slate-300 p-2 text-center font-semibold tabular-nums" type="number" min="0" value={value} disabled={session.status !== "Actief"} onChange={(e) => setCounterValue(session.sessionId, stepMeasurement.stepId, counter.id, e.target.value)} />
                                      <Button variant="soft" disabled={session.status !== "Actief"} onClick={() => changeCounter(session.sessionId, stepMeasurement.stepId, counter.id, 1)}>+</Button>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </Card>
              ))}
            </div>
          </div>
        )}

        {activeTab === "resultaten" && (
          <div className="space-y-6">
            <div className="grid grid-cols-1 gap-4 md:grid-cols-4">
              <Card className="p-5"><p className="text-sm text-slate-500">Sessies totaal</p><p className="mt-1 text-3xl font-bold">{sessions.length}</p></Card>
              <Card className="p-5"><p className="text-sm text-slate-500">Actief</p><p className="mt-1 text-3xl font-bold">{activeSessions.length}</p></Card>
              <Card className="p-5"><p className="text-sm text-slate-500">Afgerond</p><p className="mt-1 text-3xl font-bold">{completedSessions.length}</p></Card>
              <Card className="p-5"><p className="text-sm text-slate-500">Tijd gemeten</p><p className="mt-1 text-3xl font-bold">{formatDuration(totalSeconds)}</p></Card>
            </div>

            <Card className="p-6">
              <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h2 className="text-xl font-semibold">Gemiddelden per processtap</h2>
                  <p className="mt-1 text-sm text-slate-500">Gebaseerd op alle sessies en alle stapmetingen.</p>
                </div>
                <Button onClick={exportCsv} disabled={sessions.length === 0}>Export CSV</Button>
              </div>
              <div className="overflow-auto">
                <table className="w-full border-collapse text-sm">
                  <thead>
                    <tr className="border-b bg-slate-100 text-left">
                      <th className="p-3">Proces</th>
                      <th className="p-3">Processtap</th>
                      <th className="p-3">Aantal</th>
                      <th className="p-3">Gemiddelde</th>
                      <th className="p-3">Totaal</th>
                    </tr>
                  </thead>
                  <tbody>
                    {stepStats.length === 0 && <tr><td colSpan="5" className="p-5 text-center text-slate-500">Nog geen stapmetingen.</td></tr>}
                    {stepStats.map((item) => (
                      <tr key={`${item.processName}-${item.stepName}`} className="border-b">
                        <td className="p-3">{item.processName}</td>
                        <td className="p-3">{item.stepName}</td>
                        <td className="p-3">{item.count}</td>
                        <td className="p-3 font-medium">{formatDuration(item.avg)}</td>
                        <td className="p-3">{formatDuration(item.total)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>

            <Card className="p-6">
              <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h2 className="text-xl font-semibold">Alle sessies</h2>
                  <p className="mt-1 text-sm text-slate-500">CSV-export bevat counters met onderscheid tussen globale counters en stapcounters.</p>
                </div>
                <Button onClick={clearSessions} disabled={sessions.length === 0} variant="danger">Alles wissen</Button>
              </div>
              <div className="overflow-auto">
                <table className="w-full border-collapse text-sm">
                  <thead>
                    <tr className="border-b bg-slate-100 text-left">
                      <th className="p-3">Status</th>
                      <th className="p-3">Sessienaam</th>
                      <th className="p-3">Proces</th>
                      <th className="p-3">Gebruiker</th>
                      <th className="p-3">Case</th>
                      <th className="p-3">Totale staptijd</th>
                      <th className="p-3">Notitie</th>
                      <th className="p-3"></th>
                    </tr>
                  </thead>
                  <tbody>
                    {sessions.length === 0 && <tr><td colSpan="8" className="p-5 text-center text-slate-500">Nog geen sessies.</td></tr>}
                    {sessions.map((session) => (
                      <tr key={session.sessionId} className="border-b align-top">
                        <td className="whitespace-nowrap p-3">{session.status}</td>
                        <td className="whitespace-nowrap p-3">{session.sessionName}</td>
                        <td className="whitespace-nowrap p-3">{session.processName}</td>
                        <td className="whitespace-nowrap p-3">{session.userName}</td>
                        <td className="whitespace-nowrap p-3">{session.caseRef}</td>
                        <td className="whitespace-nowrap p-3 font-medium">{formatDuration(getSessionTotalSeconds(session, nowMs))}</td>
                        <td className="min-w-64 p-3">{session.note}</td>
                        <td className="p-3 text-right"><Button variant="danger" onClick={() => deleteSession(session.sessionId)}>Wissen</Button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          </div>
        )}
      </div>
    </div>
  );
}
