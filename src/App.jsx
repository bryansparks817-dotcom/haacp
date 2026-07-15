import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  LayoutDashboard, ClipboardList, BookOpen, Settings as SettingsIcon,
  Plus, X, Trash2, Thermometer, Droplets, Wrench, Tag,
  AlertTriangle, CheckCircle2, Clock, ChevronRight, ChevronLeft,
  Package, Flame, Snowflake, ShieldCheck, Info, Bell, BellOff
} from "lucide-react";

import { STORAGE_KEY, storageGet, storageSet } from "./storage";
import {
  DEFAULT_SETTINGS, STAGE_LABELS, fmtDate, fmtDateTime,
  batchDueInfo, calibrationDueInfo, dryingRoomDueInfo,
} from "./dueStatus";
import {
  notificationsSupported, periodicSyncSupported,
  requestNotificationPermission, registerPeriodicSync,
  markNotificationsEnabled, ensurePeriodicSync, notifyOverdue,
} from "./notifications";

/* ---------------------------------------------------------------
   Charcuterie HACCP Records & Reminders
   A home for the written HACCP plan's critical-control-point logs,
   with due / overdue tracking so nothing gets missed between visits.
---------------------------------------------------------------- */

const PRODUCTS = {
  fermented: { label: "Fermented Sausage", short: "Sausage", icon: Flame },
  wholemuscle: { label: "Whole-Muscle Cure", short: "Whole-Muscle", icon: Snowflake },
};

const STAGES = {
  fermented: ["receiving", "fermenting", "drying", "review", "released"],
  wholemuscle: ["receiving", "curing", "drying", "review", "released"],
};

function uid() {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
}

function nowISO() {
  return new Date().toISOString();
}

const DEFAULT_PLAN_REFERENCE = {
  ccp1f: {
    title: "CCP-1F — Fermentation (fermented sausage only)",
    hazard: "Outgrowth / toxin production by Staphylococcus aureus and other pathogens during the warm, humid fermentation step.",
    limit: "Fermentation room held within [your validated °F range] AND product reaches [your validated pH endpoint] within [your validated maximum time]. Not yet validated — placeholder from the generic draft plan.",
  },
  ccp2: {
    title: "CCP-2 — Drying / Aging (both product families)",
    hazard: "Pathogen survival or growth from insufficient moisture removal — this is what makes the product shelf-stable.",
    limit: "Final water activity (aw) at or below [your validated target] and/or [your validated % weight loss or MPR]. Not yet validated — placeholder from the generic draft plan.",
  },
  ccp3: {
    title: "CCP-3 — Trichinella Control (whole-muscle pork only)",
    hazard: "Survival of Trichinella spiralis in whole-muscle pork that isn't fully cooked.",
    limit: "One validated method selected and documented: cure schedule per 9 CFR 318.10, validated freezing treatment, certified trichinae-safe source, or validated drying endpoint. Not yet validated — placeholder from the generic draft plan.",
  },
  ccp4: {
    title: "CCP-4 — Metal Detection (if applicable)",
    hazard: "Physical hazard — metal fragments from grinding, stuffing, or slicing equipment.",
    limit: "Detector rejects test pieces of [your validated sensitivity] at start of shift, at a set interval, and at end of shift.",
  },
  contacts: [
    { label: "KDA Meat & Poultry Inspection Program", value: "(785) 564-6776 · KDAMeatandPoultry@ks.gov" },
    { label: "KDA Food Safety & Lodging", value: "(785) 564-6767 · KDA.FSL@ks.gov" },
    { label: "Johnson County Community Health Services (Environmental Health)", value: "Local retail food establishment permitting" },
    { label: "K-State Value Added Foods Lab (KVAFL)", value: "pH / water activity / microbiological testing" },
  ],
};

function defaultState() {
  return {
    batches: [],
    facilityLogs: { calibration: [], dryingRoomChecks: [] },
    correctiveActions: [],
    planReference: DEFAULT_PLAN_REFERENCE,
    settings: DEFAULT_SETTINGS,
  };
}

/* ---------------- storage helpers ---------------- */
async function loadState() {
  try {
    const stored = await storageGet(STORAGE_KEY);
    if (stored && typeof stored === "object") {
      return { ...defaultState(), ...stored, settings: { ...DEFAULT_SETTINGS, ...(stored.settings || {}) } };
    }
  } catch (e) {
    console.error("Load failed", e);
  }
  return defaultState();
}

async function saveState(state) {
  try {
    await storageSet(STORAGE_KEY, state);
  } catch (e) {
    console.error("Save failed", e);
  }
}

/* ---------------- small UI atoms ---------------- */
function StatusDot({ state }) {
  const cls = state === "bad" ? "dot-bad" : state === "warn" ? "dot-warn" : "dot-ok";
  return <span className={`status-dot ${cls}`} />;
}

function StatusPill({ state, children }) {
  const cls = state === "bad" ? "pill-bad" : state === "warn" ? "pill-warn" : "pill-ok";
  const Icon = state === "bad" ? AlertTriangle : state === "warn" ? Clock : CheckCircle2;
  return (
    <span className={`status-pill ${cls}`}>
      <Icon size={13} strokeWidth={2.4} />
      {children}
    </span>
  );
}

function Field({ label, children }) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {children}
    </label>
  );
}

function TextInput(props) {
  return <input {...props} className={`input ${props.className || ""}`} />;
}

function TextArea(props) {
  return <textarea {...props} className={`input textarea ${props.className || ""}`} />;
}

function Btn({ children, variant = "primary", ...rest }) {
  return (
    <button {...rest} className={`btn btn-${variant} ${rest.className || ""}`}>
      {children}
    </button>
  );
}

/* ---------------- App ---------------- */
export default function App() {
  const [state, setState] = useState(null);
  const [tab, setTab] = useState("dashboard");
  const [openBatchId, setOpenBatchId] = useState(null);
  const [showNewBatch, setShowNewBatch] = useState(false);
  const loaded = useRef(false);
  const stateRef = useRef(null);
  stateRef.current = state;

  useEffect(() => {
    loadState().then((s) => {
      setState(s);
      loaded.current = true;
      ensurePeriodicSync();
      notifyOverdue(s);
    });
  }, []);

  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === "visible" && stateRef.current) {
        notifyOverdue(stateRef.current);
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, []);

  useEffect(() => {
    if (!loaded.current || !state) return;
    saveState(state);
  }, [state]);

  /* Must stay above the loading-state early return so the hook order is
     identical on every render. */
  const dueList = useMemo(() => {
    if (!state) return [];
    const items = [];
    state.batches.forEach((b) => {
      if (b.stage === "released") return;
      const info = batchDueInfo(b, state.settings);
      if (info.state !== "ok" || b.stage === "review") {
        items.push({ kind: "batch", id: b.id, title: b.name, sub: STAGE_LABELS[b.stage], ...info });
      }
    });
    const cal = calibrationDueInfo(state.facilityLogs, state.settings);
    if (cal.state !== "ok") items.push({ kind: "facility", id: "cal", title: "Instrument calibration", sub: "Thermometers / pH / aw meter / scale", ...cal });
    const room = dryingRoomDueInfo(state.facilityLogs, state.settings);
    if (room.state !== "ok") items.push({ kind: "facility", id: "room", title: "Drying room daily check", sub: "Temperature / relative humidity", ...room });
    const order = { bad: 0, warn: 1, ok: 2 };
    return items.sort((a, c) => order[a.state] - order[c.state]);
  }, [state]);

  if (!state) {
    return (
      <div className="haccp-root loading-shell">
        <Style />
        <div className="loading-tag">Loading records…</div>
      </div>
    );
  }

  function updateBatch(id, fn) {
    setState((s) => ({
      ...s,
      batches: s.batches.map((b) => (b.id === id ? fn(b) : b)),
    }));
  }

  function addBatch(product, name) {
    const b = {
      id: uid(),
      product,
      name: name || `${PRODUCTS[product].short} — ${fmtDate(nowISO())}`,
      stage: "receiving",
      createdAt: nowISO(),
      receiving: null,
      startedFermentingAt: null,
      fermentationEntries: [],
      startedCuringAt: null,
      curingEntries: [],
      startedDryingAt: null,
      dryingEntries: [],
      metalDetectorEntries: [],
      preShipmentReview: null,
    };
    setState((s) => ({ ...s, batches: [b, ...s.batches] }));
    setOpenBatchId(b.id);
    setTab("batches");
    setShowNewBatch(false);
  }

  function deleteBatch(id) {
    setState((s) => ({ ...s, batches: s.batches.filter((b) => b.id !== id) }));
    setOpenBatchId(null);
  }

  const openBatch = state.batches.find((b) => b.id === openBatchId) || null;

  return (
    <div className="haccp-root">
      <Style />
      <TopBar tab={tab} setTab={setTab} dueCount={dueList.filter((d) => d.state === "bad").length} />

      <div className="content">
        {tab === "dashboard" && (
          <Dashboard state={state} dueList={dueList}
            onOpenBatch={(id) => { setOpenBatchId(id); setTab("batches"); }}
            onNewBatch={() => setShowNewBatch(true)}
            onGotoFacility={() => setTab("facility")}
          />
        )}

        {tab === "batches" && !openBatch && (
          <BatchListView batches={state.batches} settings={state.settings}
            onOpen={(id) => setOpenBatchId(id)}
            onNew={() => setShowNewBatch(true)}
          />
        )}

        {tab === "batches" && openBatch && (
          <BatchDetail
            batch={openBatch}
            settings={state.settings}
            onBack={() => setOpenBatchId(null)}
            onUpdate={(fn) => updateBatch(openBatch.id, fn)}
            onDelete={() => deleteBatch(openBatch.id)}
          />
        )}

        {tab === "facility" && (
          <FacilityLogs
            facilityLogs={state.facilityLogs}
            settings={state.settings}
            onChange={(fn) => setState((s) => ({ ...s, facilityLogs: fn(s.facilityLogs) }))}
          />
        )}

        {tab === "plan" && (
          <PlanReference
            planReference={state.planReference}
            onChange={(fn) => setState((s) => ({ ...s, planReference: fn(s.planReference) }))}
          />
        )}

        {tab === "settings" && (
          <SettingsPanel
            settings={state.settings}
            onChange={(fn) => setState((s) => ({ ...s, settings: fn(s.settings) }))}
          />
        )}
      </div>

      {showNewBatch && <NewBatchModal onClose={() => setShowNewBatch(false)} onCreate={addBatch} />}
    </div>
  );
}

/* ---------------- Top bar ---------------- */
function TopBar({ tab, setTab, dueCount }) {
  const items = [
    { id: "dashboard", label: "Dashboard", icon: LayoutDashboard },
    { id: "batches", label: "Batches", icon: Package },
    { id: "facility", label: "Facility Logs", icon: Wrench },
    { id: "plan", label: "Plan", icon: BookOpen },
    { id: "settings", label: "Settings", icon: SettingsIcon },
  ];
  return (
    <div className="topbar">
      <div className="brand">
        <span className="brand-tag">
          <Tag size={16} strokeWidth={2.2} />
        </span>
        <div className="brand-text">
          <span className="brand-title">Curing Room Records</span>
          <span className="brand-sub">HACCP logs · Shawnee, KS</span>
        </div>
      </div>
      <nav className="tabs">
        {items.map((it) => (
          <button key={it.id} className={`tab-btn ${tab === it.id ? "tab-active" : ""}`} onClick={() => setTab(it.id)}>
            <it.icon size={15} strokeWidth={2.2} />
            <span>{it.label}</span>
            {it.id === "dashboard" && dueCount > 0 && <span className="badge">{dueCount}</span>}
          </button>
        ))}
      </nav>
    </div>
  );
}

/* ---------------- Dashboard ---------------- */
function Dashboard({ state, dueList, onOpenBatch, onNewBatch, onGotoFacility }) {
  const active = state.batches.filter((b) => b.stage !== "released");
  const overdue = dueList.filter((d) => d.state === "bad").length;
  const dueSoon = dueList.filter((d) => d.state === "warn").length;

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Today</h1>
          <p className="muted">{new Date().toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })}</p>
        </div>
        <Btn onClick={onNewBatch}><Plus size={15} /> New batch</Btn>
      </div>

      <div className="stat-row">
        <div className={`stat-card ${overdue > 0 ? "stat-bad" : ""}`}>
          <span className="stat-num">{overdue}</span>
          <span className="stat-label">Overdue checks</span>
        </div>
        <div className={`stat-card ${dueSoon > 0 ? "stat-warn" : ""}`}>
          <span className="stat-num">{dueSoon}</span>
          <span className="stat-label">Due soon</span>
        </div>
        <div className="stat-card">
          <span className="stat-num">{active.length}</span>
          <span className="stat-label">Active batches</span>
        </div>
      </div>

      <h2 className="section-title">Needs attention</h2>
      {dueList.length === 0 ? (
        <div className="empty-card">
          <CheckCircle2 size={22} />
          <p>Nothing due right now. New batches and facility checks will show up here as they come due.</p>
        </div>
      ) : (
        <div className="due-list">
          {dueList.map((d) => (
            <button
              key={d.kind + d.id}
              className="due-row"
              onClick={() => (d.kind === "batch" ? onOpenBatch(d.id) : onGotoFacility())}
            >
              <StatusDot state={d.state} />
              <div className="due-row-text">
                <span className="due-row-title">{d.title}</span>
                <span className="due-row-sub">{d.sub}</span>
              </div>
              <span className="due-row-label">{d.label}</span>
              <ChevronRight size={16} className="muted" />
            </button>
          ))}
        </div>
      )}

      <h2 className="section-title">Active batches</h2>
      {active.length === 0 ? (
        <div className="empty-card">
          <Package size={22} />
          <p>No batches in progress. Start one to begin logging its CCPs.</p>
        </div>
      ) : (
        <div className="batch-grid">
          {active.map((b) => {
            const info = batchDueInfo(b, state.settings);
            const Icon = PRODUCTS[b.product].icon;
            return (
              <button key={b.id} className="batch-tag" onClick={() => onOpenBatch(b.id)}>
                <div className="batch-tag-top">
                  <Icon size={16} strokeWidth={2} />
                  <StatusDot state={info.state} />
                </div>
                <span className="batch-tag-name">{b.name}</span>
                <span className="batch-tag-stage">{STAGE_LABELS[b.stage]}</span>
                <span className="batch-tag-string" />
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

/* ---------------- Batch list ---------------- */
function BatchListView({ batches, settings, onOpen, onNew }) {
  return (
    <div className="page">
      <div className="page-head">
        <h1>Batches</h1>
        <Btn onClick={onNew}><Plus size={15} /> New batch</Btn>
      </div>
      {batches.length === 0 ? (
        <div className="empty-card">
          <Package size={22} />
          <p>No batches yet. Every batch keeps its own receiving, fermentation/curing, drying, and review records in one place.</p>
        </div>
      ) : (
        <div className="list-table">
          {batches.map((b) => {
            const info = batchDueInfo(b, settings);
            const Icon = PRODUCTS[b.product].icon;
            return (
              <button key={b.id} className="list-row" onClick={() => onOpen(b.id)}>
                <Icon size={16} strokeWidth={2.2} />
                <div className="list-row-text">
                  <span className="list-row-title">{b.name}</span>
                  <span className="list-row-sub">{PRODUCTS[b.product].label} · started {fmtDate(b.createdAt)}</span>
                </div>
                <StatusPill state={info.state}>{STAGE_LABELS[b.stage]}</StatusPill>
                <ChevronRight size={16} className="muted" />
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

/* ---------------- New batch modal ---------------- */
function NewBatchModal({ onClose, onCreate }) {
  const [product, setProduct] = useState("fermented");
  const [name, setName] = useState("");
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h3>New batch</h3>
          <button className="icon-btn" onClick={onClose}><X size={16} /></button>
        </div>
        <Field label="Product type">
          <div className="seg">
            {Object.entries(PRODUCTS).map(([key, p]) => (
              <button key={key} className={`seg-btn ${product === key ? "seg-active" : ""}`} onClick={() => setProduct(key)}>
                <p.icon size={14} /> {p.label}
              </button>
            ))}
          </div>
        </Field>
        <Field label="Batch name / ID">
          <TextInput placeholder={`e.g. ${PRODUCTS[product].short} — Lot 07`} value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <div className="modal-actions">
          <Btn variant="ghost" onClick={onClose}>Cancel</Btn>
          <Btn onClick={() => onCreate(product, name.trim())}>Create batch</Btn>
        </div>
      </div>
    </div>
  );
}

/* ---------------- Batch detail ---------------- */
function BatchDetail({ batch, settings, onBack, onUpdate, onDelete }) {
  const [confirmDelete, setConfirmDelete] = useState(false);
  const info = batchDueInfo(batch, settings);
  const stages = STAGES[batch.product];
  const stageIdx = stages.indexOf(batch.stage);

  function submitReceiving(data) {
    onUpdate((b) => ({ ...b, receiving: { ...data, at: nowISO() }, stage: batch.product === "fermented" ? "fermenting" : "curing", startedFermentingAt: batch.product === "fermented" ? nowISO() : null, startedCuringAt: batch.product === "wholemuscle" ? nowISO() : null }));
  }

  function addFermentationEntry(data) {
    onUpdate((b) => ({ ...b, fermentationEntries: [...b.fermentationEntries, { ...data, at: nowISO() }] }));
  }
  function finishFermentation() {
    onUpdate((b) => ({ ...b, stage: "drying", startedDryingAt: nowISO() }));
  }

  function addCuringEntry(data) {
    onUpdate((b) => ({ ...b, curingEntries: [...b.curingEntries, { ...data, at: nowISO() }] }));
  }
  function finishCuring() {
    onUpdate((b) => ({ ...b, stage: "drying", startedDryingAt: nowISO() }));
  }

  function addDryingEntry(data) {
    onUpdate((b) => ({ ...b, dryingEntries: [...b.dryingEntries, { ...data, at: nowISO() }] }));
  }
  function finishDrying() {
    onUpdate((b) => ({ ...b, stage: "review" }));
  }

  function addMetalCheck(data) {
    onUpdate((b) => ({ ...b, metalDetectorEntries: [...b.metalDetectorEntries, { ...data, at: nowISO() }] }));
  }

  function submitReview(data) {
    onUpdate((b) => ({ ...b, preShipmentReview: { ...data, at: nowISO() }, stage: "released" }));
  }

  return (
    <div className="page">
      <div className="page-head">
        <button className="back-link" onClick={onBack}><ChevronLeft size={16} /> All batches</button>
      </div>

      <div className="batch-header">
        <div>
          <h1>{batch.name}</h1>
          <p className="muted">{PRODUCTS[batch.product].label} · started {fmtDate(batch.createdAt)}</p>
        </div>
        <StatusPill state={info.state}>{info.label}</StatusPill>
      </div>

      <div className="stage-track">
        {stages.map((s, i) => (
          <div key={s} className={`stage-step ${i < stageIdx ? "step-done" : i === stageIdx ? "step-active" : ""}`}>
            <span className="stage-dot">{i < stageIdx ? <CheckCircle2 size={13} /> : i + 1}</span>
            <span className="stage-label">{STAGE_LABELS[s]}</span>
          </div>
        ))}
      </div>

      {batch.stage === "receiving" && <ReceivingForm onSubmit={submitReceiving} />}

      {batch.receiving && (
        <SectionCard title="Receiving" icon={Package} done>
          <RecordRow cols={[["Source / lot", batch.receiving.source], ["Qty (lb)", batch.receiving.qty], ["Receiving temp (°F)", batch.receiving.temp], ["Logged", fmtDateTime(batch.receiving.at)]]} />
        </SectionCard>
      )}

      {batch.product === "fermented" && (batch.stage === "fermenting" || batch.fermentationEntries.length > 0) && (
        <SectionCard title="Fermentation — CCP-1F" icon={Thermometer} active={batch.stage === "fermenting"}>
          {batch.fermentationEntries.map((e, i) => (
            <RecordRow key={i} cols={[["Room temp (°F)", e.roomTemp], ["Product pH", e.ph], ["Notes", e.notes || "—"], ["Logged", fmtDateTime(e.at)]]} />
          ))}
          {batch.stage === "fermenting" && (
            <>
              <FermentationForm onSubmit={addFermentationEntry} />
              <Btn variant="ghost" onClick={finishFermentation}>Fermentation target reached → move to drying</Btn>
            </>
          )}
        </SectionCard>
      )}

      {batch.product === "wholemuscle" && (batch.stage === "curing" || batch.curingEntries.length > 0) && (
        <SectionCard title="Whole-Muscle Curing — CCP-3" icon={Snowflake} active={batch.stage === "curing"}>
          {batch.curingEntries.map((e, i) => (
            <RecordRow key={i} cols={[["Salt / cure %", e.saltPct], ["Fridge temp (°F)", e.fridgeTemp], ["Method used", e.method], ["Logged", fmtDateTime(e.at)]]} />
          ))}
          {batch.stage === "curing" && (
            <>
              <CuringForm onSubmit={addCuringEntry} />
              <Btn variant="ghost" onClick={finishCuring}>Validated cure schedule complete → move to drying</Btn>
            </>
          )}
        </SectionCard>
      )}

      {(batch.stage === "drying" || batch.dryingEntries.length > 0) && (
        <SectionCard title="Drying / Aging — CCP-2" icon={Droplets} active={batch.stage === "drying"}>
          {batch.dryingEntries.map((e, i) => (
            <RecordRow key={i} cols={[["Weight (g)", e.weight], ["Room temp / RH", `${e.roomTemp}°F / ${e.roomRH}%`], ["Water activity (aw)", e.aw || "—"], ["Logged", fmtDateTime(e.at)]]} />
          ))}
          {batch.stage === "drying" && (
            <>
              <DryingForm onSubmit={addDryingEntry} />
              <Btn variant="ghost" onClick={finishDrying}>Target aw / weight-loss reached → send to review</Btn>
            </>
          )}
        </SectionCard>
      )}

      {(batch.stage === "drying" || batch.stage === "review" || batch.metalDetectorEntries.length > 0) && (
        <SectionCard title="Metal Detector — CCP-4 (if applicable)" icon={ShieldCheck}>
          {batch.metalDetectorEntries.map((e, i) => (
            <RecordRow key={i} cols={[["Result", e.result], ["Notes", e.notes || "—"], ["Logged", fmtDateTime(e.at)]]} />
          ))}
          <MetalCheckForm onSubmit={addMetalCheck} />
        </SectionCard>
      )}

      {batch.stage === "review" && (
        <SectionCard title="Pre-Shipment Review" icon={ClipboardList} active>
          <p className="muted small">Required before release, per 9 CFR 417.5(c): confirm every critical limit above was met and any corrective actions were properly closed out.</p>
          <ReviewForm onSubmit={submitReview} />
        </SectionCard>
      )}

      {batch.preShipmentReview && (
        <SectionCard title="Released" icon={CheckCircle2} done>
          <RecordRow cols={[["Reviewed by", batch.preShipmentReview.reviewer], ["All limits met?", batch.preShipmentReview.allMet], ["Notes", batch.preShipmentReview.notes || "—"], ["Logged", fmtDateTime(batch.preShipmentReview.at)]]} />
        </SectionCard>
      )}

      <div className="danger-zone">
        {!confirmDelete ? (
          <button className="text-danger" onClick={() => setConfirmDelete(true)}><Trash2 size={13} /> Delete this batch's records</button>
        ) : (
          <div className="confirm-row">
            <span>Delete permanently? This can't be undone.</span>
            <Btn variant="danger" onClick={onDelete}>Delete</Btn>
            <Btn variant="ghost" onClick={() => setConfirmDelete(false)}>Cancel</Btn>
          </div>
        )}
      </div>
    </div>
  );
}

function SectionCard({ title, icon: Icon, children, active, done }) {
  return (
    <div className={`section-card ${active ? "card-active" : ""} ${done ? "card-done" : ""}`}>
      <div className="section-card-head">
        <Icon size={16} strokeWidth={2.2} />
        <span>{title}</span>
      </div>
      <div className="section-card-body">{children}</div>
    </div>
  );
}

function RecordRow({ cols }) {
  return (
    <div className="record-row">
      {cols.map(([k, v], i) => (
        <div key={i} className="record-cell">
          <span className="record-k">{k}</span>
          <span className="record-v">{v === "" || v === undefined || v === null ? "—" : String(v)}</span>
        </div>
      ))}
    </div>
  );
}

/* ---------------- Forms ---------------- */
function ReceivingForm({ onSubmit }) {
  const [source, setSource] = useState("");
  const [qty, setQty] = useState("");
  const [temp, setTemp] = useState("");
  return (
    <SectionCard title="Log receiving" icon={Package} active>
      <div className="form-grid">
        <Field label="Source / supplier / lot #"><TextInput value={source} onChange={(e) => setSource(e.target.value)} /></Field>
        <Field label="Quantity (lb)"><TextInput type="number" value={qty} onChange={(e) => setQty(e.target.value)} /></Field>
        <Field label="Receiving temp (°F)"><TextInput type="number" value={temp} onChange={(e) => setTemp(e.target.value)} /></Field>
      </div>
      <Btn onClick={() => onSubmit({ source, qty, temp })} disabled={!source}>Save & start next stage</Btn>
    </SectionCard>
  );
}

function FermentationForm({ onSubmit }) {
  const [roomTemp, setRoomTemp] = useState("");
  const [ph, setPh] = useState("");
  const [notes, setNotes] = useState("");
  return (
    <div className="form-grid">
      <Field label="Room temp (°F)"><TextInput type="number" value={roomTemp} onChange={(e) => setRoomTemp(e.target.value)} /></Field>
      <Field label="Product pH"><TextInput type="number" step="0.01" value={ph} onChange={(e) => setPh(e.target.value)} /></Field>
      <Field label="Notes"><TextInput value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
      <Btn onClick={() => { onSubmit({ roomTemp, ph, notes }); setRoomTemp(""); setPh(""); setNotes(""); }} disabled={!roomTemp && !ph}>Add reading</Btn>
    </div>
  );
}

function CuringForm({ onSubmit }) {
  const [saltPct, setSaltPct] = useState("");
  const [fridgeTemp, setFridgeTemp] = useState("");
  const [method, setMethod] = useState("");
  return (
    <div className="form-grid">
      <Field label="Salt / cure %"><TextInput value={saltPct} onChange={(e) => setSaltPct(e.target.value)} /></Field>
      <Field label="Fridge temp (°F)"><TextInput type="number" value={fridgeTemp} onChange={(e) => setFridgeTemp(e.target.value)} /></Field>
      <Field label="Validated method used"><TextInput placeholder="e.g. 9 CFR 318.10 schedule" value={method} onChange={(e) => setMethod(e.target.value)} /></Field>
      <Btn onClick={() => { onSubmit({ saltPct, fridgeTemp, method }); setSaltPct(""); setFridgeTemp(""); setMethod(""); }} disabled={!fridgeTemp}>Add reading</Btn>
    </div>
  );
}

function DryingForm({ onSubmit }) {
  const [weight, setWeight] = useState("");
  const [roomTemp, setRoomTemp] = useState("");
  const [roomRH, setRoomRH] = useState("");
  const [aw, setAw] = useState("");
  return (
    <div className="form-grid">
      <Field label="Weight (g)"><TextInput type="number" value={weight} onChange={(e) => setWeight(e.target.value)} /></Field>
      <Field label="Room temp (°F)"><TextInput type="number" value={roomTemp} onChange={(e) => setRoomTemp(e.target.value)} /></Field>
      <Field label="Room RH (%)"><TextInput type="number" value={roomRH} onChange={(e) => setRoomRH(e.target.value)} /></Field>
      <Field label="Water activity (aw) — if measured"><TextInput type="number" step="0.01" value={aw} onChange={(e) => setAw(e.target.value)} /></Field>
      <Btn onClick={() => { onSubmit({ weight, roomTemp, roomRH, aw }); setWeight(""); setRoomTemp(""); setRoomRH(""); setAw(""); }} disabled={!weight && !aw}>Add reading</Btn>
    </div>
  );
}

function MetalCheckForm({ onSubmit }) {
  const [result, setResult] = useState("Pass");
  const [notes, setNotes] = useState("");
  return (
    <div className="form-grid">
      <Field label="Result">
        <div className="seg">
          <button className={`seg-btn ${result === "Pass" ? "seg-active" : ""}`} onClick={() => setResult("Pass")}>Pass</button>
          <button className={`seg-btn ${result === "Fail" ? "seg-active" : ""}`} onClick={() => setResult("Fail")}>Fail</button>
        </div>
      </Field>
      <Field label="Notes"><TextInput value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
      <Btn onClick={() => { onSubmit({ result, notes }); setNotes(""); }}>Add check</Btn>
    </div>
  );
}

function ReviewForm({ onSubmit }) {
  const [reviewer, setReviewer] = useState("");
  const [allMet, setAllMet] = useState("Yes");
  const [notes, setNotes] = useState("");
  return (
    <div className="form-grid">
      <Field label="Reviewed by"><TextInput value={reviewer} onChange={(e) => setReviewer(e.target.value)} /></Field>
      <Field label="All critical limits met?">
        <div className="seg">
          <button className={`seg-btn ${allMet === "Yes" ? "seg-active" : ""}`} onClick={() => setAllMet("Yes")}>Yes</button>
          <button className={`seg-btn ${allMet === "No" ? "seg-active" : ""}`} onClick={() => setAllMet("No")}>No</button>
        </div>
      </Field>
      <Field label="Notes"><TextInput value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
      <Btn onClick={() => onSubmit({ reviewer, allMet, notes })} disabled={!reviewer}>Complete review & release batch</Btn>
    </div>
  );
}

/* ---------------- Facility logs ---------------- */
function FacilityLogs({ facilityLogs, settings, onChange }) {
  const cal = calibrationDueInfo(facilityLogs, settings);
  const room = dryingRoomDueInfo(facilityLogs, settings);

  const [calInstrument, setCalInstrument] = useState("Thermometer");
  const [calResult, setCalResult] = useState("");
  const [roomTemp, setRoomTemp] = useState("");
  const [roomRH, setRoomRH] = useState("");

  function addCal() {
    onChange((f) => ({ ...f, calibration: [...f.calibration, { instrument: calInstrument, result: calResult, at: nowISO() }] }));
    setCalResult("");
  }
  function addRoomCheck() {
    onChange((f) => ({ ...f, dryingRoomChecks: [...f.dryingRoomChecks, { roomTemp, roomRH, at: nowISO() }] }));
    setRoomTemp(""); setRoomRH("");
  }

  return (
    <div className="page">
      <div className="page-head"><h1>Facility logs</h1></div>
      <p className="muted">Recurring checks that support every batch, rather than belonging to one.</p>

      <SectionCard title="Instrument calibration / verification" icon={Wrench} active>
        <StatusPill state={cal.state}>{cal.label}</StatusPill>
        <div className="form-grid" style={{ marginTop: 10 }}>
          <Field label="Instrument">
            <select className="input" value={calInstrument} onChange={(e) => setCalInstrument(e.target.value)}>
              <option>Thermometer</option>
              <option>pH meter</option>
              <option>Water activity meter</option>
              <option>Scale</option>
              <option>Metal detector</option>
            </select>
          </Field>
          <Field label="Result / reference reading"><TextInput value={calResult} onChange={(e) => setCalResult(e.target.value)} /></Field>
          <Btn onClick={addCal} disabled={!calResult}>Log calibration</Btn>
        </div>
        {facilityLogs.calibration.slice().reverse().slice(0, 6).map((e, i) => (
          <RecordRow key={i} cols={[["Instrument", e.instrument], ["Result", e.result], ["Logged", fmtDateTime(e.at)]]} />
        ))}
      </SectionCard>

      <SectionCard title="Drying / fermentation room daily check" icon={Thermometer} active>
        <StatusPill state={room.state}>{room.label}</StatusPill>
        <div className="form-grid" style={{ marginTop: 10 }}>
          <Field label="Room temp (°F)"><TextInput type="number" value={roomTemp} onChange={(e) => setRoomTemp(e.target.value)} /></Field>
          <Field label="Room RH (%)"><TextInput type="number" value={roomRH} onChange={(e) => setRoomRH(e.target.value)} /></Field>
          <Btn onClick={addRoomCheck} disabled={!roomTemp}>Log room check</Btn>
        </div>
        {facilityLogs.dryingRoomChecks.slice().reverse().slice(0, 6).map((e, i) => (
          <RecordRow key={i} cols={[["Room temp", `${e.roomTemp}°F`], ["RH", `${e.roomRH}%`], ["Logged", fmtDateTime(e.at)]]} />
        ))}
      </SectionCard>
    </div>
  );
}

/* ---------------- Plan reference ---------------- */
function PlanReference({ planReference, onChange }) {
  const ccps = ["ccp1f", "ccp2", "ccp3", "ccp4"];
  return (
    <div className="page">
      <div className="page-head"><h1>Plan reference</h1></div>
      <div className="notice">
        <Info size={15} />
        <span>This is a working summary, not the full document. Once your critical limits are validated with a Process Authority or KDA, update the text below to match your signed HACCP plan.</span>
      </div>

      {ccps.map((key) => {
        const c = planReference[key];
        return (
          <SectionCard key={key} title={c.title} icon={ShieldCheck}>
            <Field label="Significant hazard">
              <TextArea rows={2} value={c.hazard} onChange={(e) => onChange((p) => ({ ...p, [key]: { ...p[key], hazard: e.target.value } }))} />
            </Field>
            <Field label="Critical limit(s)">
              <TextArea rows={3} value={c.limit} onChange={(e) => onChange((p) => ({ ...p, [key]: { ...p[key], limit: e.target.value } }))} />
            </Field>
          </SectionCard>
        );
      })}

      <SectionCard title="Regulatory contacts" icon={BookOpen}>
        {planReference.contacts.map((c, i) => (
          <RecordRow key={i} cols={[["Contact", c.label], ["Details", c.value]]} />
        ))}
      </SectionCard>
    </div>
  );
}

/* ---------------- Notification settings ---------------- */
function NotificationSettings() {
  const supported = notificationsSupported();
  const [permission, setPermission] = useState(supported ? Notification.permission : "unsupported");
  const [periodicStatus, setPeriodicStatus] = useState(periodicSyncSupported() ? "pending" : "unsupported");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (supported && Notification.permission === "granted" && periodicSyncSupported()) {
      registerPeriodicSync().then(setPeriodicStatus);
    }
  }, [supported]);

  async function enable() {
    setBusy(true);
    try {
      const p = await requestNotificationPermission();
      setPermission(p);
      if (p === "granted") {
        await markNotificationsEnabled();
        setPeriodicStatus(await registerPeriodicSync());
      }
    } finally {
      setBusy(false);
    }
  }

  const pillState = permission === "granted" ? "ok" : permission === "denied" ? "bad" : "warn";
  const pillLabel =
    permission === "granted" ? "Notifications enabled"
    : permission === "denied" ? "Blocked in browser settings"
    : permission === "unsupported" ? "Not available in this browser"
    : "Not enabled yet";

  return (
    <SectionCard title="Notifications" icon={permission === "granted" ? Bell : BellOff} active>
      <StatusPill state={pillState}>{pillLabel}</StatusPill>

      {supported && permission !== "granted" && (
        <Btn onClick={enable} disabled={busy || permission === "denied"}>
          <Bell size={15} /> Enable notifications
        </Btn>
      )}
      {permission === "denied" && (
        <p className="muted small">Notifications were blocked for this site. Re-allow them in your browser's site settings, then reload.</p>
      )}

      {permission === "granted" && periodicStatus === "registered" && (
        <p className="muted small">
          Background reminders are on. The browser decides how often the check actually runs — usually every few hours, based on how much you use the app — so treat it as a backstop, not a timer.
        </p>
      )}
      {permission === "granted" && (periodicStatus === "denied" || periodicStatus === "failed") && (
        <p className="muted small">
          Background checks couldn't be registered (usually because the app isn't installed to the home screen yet). Install it, then re-enable here.
        </p>
      )}

      {!supported && (
        <div className="notice">
          <Info size={15} />
          <span>
            Notifications aren't available in this browser tab. On iPhone, first install the app: Share → Add to Home Screen, then open it from the home screen and enable notifications here.
          </span>
        </div>
      )}

      {periodicStatus === "unsupported" && (
        <div className="notice">
          <Info size={15} />
          <span>
            Background reminders aren't supported in this browser. Notifications will only fire while the app is open — consider a phone alarm for the 4-hour fermentation checks.
          </span>
        </div>
      )}
    </SectionCard>
  );
}

/* ---------------- Settings ---------------- */
function SettingsPanel({ settings, onChange }) {
  function set(key, value) {
    onChange((s) => ({ ...s, [key]: Number(value) }));
  }
  return (
    <div className="page">
      <div className="page-head"><h1>Reminder settings</h1></div>
      <p className="muted">Controls when checks move from on-track to due-soon to overdue on the dashboard.</p>

      <NotificationSettings />

      <SectionCard title="Check intervals" icon={Clock} active>
        <div className="form-grid">
          <Field label="Fermentation check interval (hours)"><TextInput type="number" value={settings.fermentationCheckHours} onChange={(e) => set("fermentationCheckHours", e.target.value)} /></Field>
          <Field label="Whole-muscle curing check interval (hours)"><TextInput type="number" value={settings.curingCheckHours} onChange={(e) => set("curingCheckHours", e.target.value)} /></Field>
          <Field label="Drying / aging check interval (hours)"><TextInput type="number" value={settings.dryingCheckHours} onChange={(e) => set("dryingCheckHours", e.target.value)} /></Field>
          <Field label="Instrument calibration interval (days)"><TextInput type="number" value={settings.calibrationFrequencyDays} onChange={(e) => set("calibrationFrequencyDays", e.target.value)} /></Field>
          <Field label="Room daily-check interval (hours)"><TextInput type="number" value={settings.dryingRoomCheckHours} onChange={(e) => set("dryingRoomCheckHours", e.target.value)} /></Field>
        </div>
      </SectionCard>

      <div className="notice">
        <Info size={15} />
        <span>Every time you open the app (or switch back to it), it re-checks for anything overdue and notifies you — that works on every phone. True background reminders depend on the browser support shown above.</span>
      </div>
    </div>
  );
}

/* ---------------- Styles ---------------- */
function Style() {
  return (
    <style>{`
      @import url('https://fonts.googleapis.com/css2?family=Roboto+Slab:wght@500;700&family=Inter:wght@400;500;600&family=IBM+Plex+Mono:wght@500&display=swap');

      .haccp-root {
        --bg: #1b1815;
        --surface: #24201b;
        --surface-2: #2c2620;
        --line: #3a332b;
        --tag: #f1e7d6;
        --ink: #2a211a;
        --text: #ece3d6;
        --muted: #a89a86;
        --accent: #a4503f;
        --accent-2: #c98a3f;
        --good: #7c9463;
        --warn: #c9a227;
        --bad: #b0483a;
        font-family: 'Inter', system-ui, sans-serif;
        background: var(--bg);
        color: var(--text);
        min-height: 100%;
        display: flex;
        flex-direction: column;
      }
      .haccp-root * { box-sizing: border-box; }
      .loading-shell { align-items: center; justify-content: center; min-height: 320px; }
      .loading-tag { font-family: 'Roboto Slab', serif; color: var(--muted); }

      .topbar {
        display: flex; align-items: center; justify-content: space-between;
        padding: 14px 20px; border-bottom: 1px solid var(--line);
        background: linear-gradient(180deg, #201c17, #1b1815);
        flex-wrap: wrap; gap: 10px;
      }
      .brand { display: flex; align-items: center; gap: 10px; }
      .brand-tag {
        display: flex; align-items: center; justify-content: center;
        width: 32px; height: 32px; border-radius: 8px;
        background: var(--accent); color: var(--tag);
        transform: rotate(-6deg);
        box-shadow: 0 2px 0 rgba(0,0,0,0.35);
      }
      .brand-text { display: flex; flex-direction: column; line-height: 1.15; }
      .brand-title { font-family: 'Roboto Slab', serif; font-weight: 700; font-size: 15px; letter-spacing: 0.2px; }
      .brand-sub { font-size: 11px; color: var(--muted); font-family: 'IBM Plex Mono', monospace; }

      .tabs { display: flex; gap: 4px; flex-wrap: wrap; }
      .tab-btn {
        display: flex; align-items: center; gap: 6px;
        background: transparent; border: 1px solid transparent; color: var(--muted);
        padding: 7px 11px; border-radius: 8px; font-size: 12.5px; font-weight: 500;
        cursor: pointer; position: relative;
      }
      .tab-btn:hover { color: var(--text); background: var(--surface-2); }
      .tab-active { color: var(--tag); background: var(--surface-2); border-color: var(--line); }
      .badge {
        background: var(--bad); color: white; font-size: 10px; font-weight: 700;
        border-radius: 999px; padding: 1px 6px; margin-left: 2px;
      }

      .content { padding: 22px; overflow-y: auto; }
      .page { max-width: 780px; margin: 0 auto; }
      .page-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 6px; flex-wrap: wrap; gap: 10px; }
      .page-head h1 { font-family: 'Roboto Slab', serif; font-size: 22px; margin: 0; color: var(--tag); }
      .muted { color: var(--muted); font-size: 13px; margin: 2px 0 0; }
      .muted.small { font-size: 12px; }

      .back-link {
        display: flex; align-items: center; gap: 4px; background: none; border: none;
        color: var(--muted); font-size: 13px; cursor: pointer; padding: 0;
      }
      .back-link:hover { color: var(--tag); }

      .stat-row { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; margin: 18px 0; }
      .stat-card {
        background: var(--surface); border: 1px solid var(--line); border-radius: 10px;
        padding: 14px; display: flex; flex-direction: column; gap: 2px;
      }
      .stat-num { font-family: 'Roboto Slab', serif; font-size: 26px; font-weight: 700; }
      .stat-label { font-size: 11.5px; color: var(--muted); text-transform: uppercase; letter-spacing: 0.4px; }
      .stat-bad .stat-num { color: var(--bad); }
      .stat-warn .stat-num { color: var(--warn); }

      .section-title { font-family: 'Roboto Slab', serif; font-size: 14px; color: var(--muted); text-transform: uppercase; letter-spacing: 0.6px; margin: 22px 0 10px; }

      .empty-card {
        display: flex; flex-direction: column; align-items: center; gap: 8px; text-align: center;
        color: var(--muted); background: var(--surface); border: 1px dashed var(--line);
        border-radius: 12px; padding: 26px 20px; font-size: 13px;
      }

      .due-list { display: flex; flex-direction: column; gap: 6px; }
      .due-row {
        display: flex; align-items: center; gap: 10px; width: 100%; text-align: left;
        background: var(--surface); border: 1px solid var(--line); border-radius: 10px;
        padding: 10px 12px; cursor: pointer; color: var(--text); font: inherit;
      }
      .due-row:hover { background: var(--surface-2); }
      .due-row-text { display: flex; flex-direction: column; flex: 1; min-width: 0; }
      .due-row-title { font-size: 13.5px; font-weight: 600; }
      .due-row-sub { font-size: 11.5px; color: var(--muted); }
      .due-row-label { font-size: 11.5px; color: var(--muted); text-align: right; max-width: 160px; }

      .status-dot { width: 9px; height: 9px; border-radius: 50%; flex-shrink: 0; }
      .dot-ok { background: var(--good); }
      .dot-warn { background: var(--warn); }
      .dot-bad { background: var(--bad); box-shadow: 0 0 0 3px rgba(176,72,58,0.25); }

      .status-pill {
        display: inline-flex; align-items: center; gap: 5px; font-size: 11.5px; font-weight: 600;
        padding: 4px 9px; border-radius: 999px; white-space: nowrap; align-self: flex-start;
      }
      .pill-ok { background: rgba(124,148,99,0.18); color: #b7c79f; }
      .pill-warn { background: rgba(201,162,39,0.18); color: #e0bd54; }
      .pill-bad { background: rgba(176,72,58,0.2); color: #e08d7d; }

      .batch-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 14px; }
      .batch-tag {
        position: relative; background: var(--tag); color: var(--ink); border: none;
        border-radius: 8px 8px 4px 4px; padding: 14px 12px 12px; text-align: left; cursor: pointer;
        box-shadow: 0 3px 0 rgba(0,0,0,0.3);
        transform: rotate(-1deg);
      }
      .batch-tag:nth-child(even) { transform: rotate(1deg); }
      .batch-tag:hover { transform: rotate(0deg) translateY(-2px); }
      .batch-tag-top { display: flex; align-items: center; justify-content: space-between; margin-bottom: 8px; }
      .batch-tag-name { display: block; font-weight: 700; font-size: 13px; margin-bottom: 3px; }
      .batch-tag-stage { display: block; font-size: 11px; color: #6b5c47; font-family: 'IBM Plex Mono', monospace; }
      .batch-tag-string {
        position: absolute; top: -10px; left: 50%; width: 2px; height: 10px; background: #6b5c47;
      }

      .list-table { display: flex; flex-direction: column; gap: 6px; }
      .list-row {
        display: flex; align-items: center; gap: 10px; width: 100%; text-align: left;
        background: var(--surface); border: 1px solid var(--line); border-radius: 10px;
        padding: 12px; cursor: pointer; color: var(--text); font: inherit;
      }
      .list-row:hover { background: var(--surface-2); }
      .list-row-text { display: flex; flex-direction: column; flex: 1; min-width: 0; }
      .list-row-title { font-size: 13.5px; font-weight: 600; }
      .list-row-sub { font-size: 11.5px; color: var(--muted); }

      .batch-header { display: flex; align-items: flex-start; justify-content: space-between; margin: 10px 0 16px; gap: 10px; flex-wrap: wrap; }
      .batch-header h1 { font-family: 'Roboto Slab', serif; font-size: 20px; margin: 0; color: var(--tag); }

      .stage-track { display: flex; gap: 4px; margin-bottom: 20px; overflow-x: auto; padding-bottom: 4px; }
      .stage-step { display: flex; align-items: center; gap: 6px; padding: 6px 10px; border-radius: 999px; background: var(--surface); border: 1px solid var(--line); flex-shrink: 0; }
      .stage-dot { width: 18px; height: 18px; border-radius: 50%; background: var(--surface-2); display: flex; align-items: center; justify-content: center; font-size: 10px; color: var(--muted); }
      .stage-label { font-size: 11.5px; color: var(--muted); white-space: nowrap; }
      .step-active .stage-dot { background: var(--accent); color: white; }
      .step-active .stage-label { color: var(--tag); font-weight: 600; }
      .step-done .stage-dot { background: var(--good); color: #16210e; }
      .step-done .stage-label { color: var(--good); }

      .section-card { background: var(--surface); border: 1px solid var(--line); border-radius: 12px; margin-bottom: 14px; overflow: hidden; }
      .card-active { border-color: var(--accent); }
      .card-done { opacity: 0.85; }
      .section-card-head {
        display: flex; align-items: center; gap: 8px; padding: 11px 14px;
        background: var(--surface-2); font-family: 'Roboto Slab', serif; font-size: 13.5px; color: var(--tag);
        border-bottom: 1px solid var(--line);
      }
      .section-card-body { padding: 14px; display: flex; flex-direction: column; gap: 10px; }

      .record-row { display: flex; flex-wrap: wrap; gap: 14px; padding: 8px 0; border-bottom: 1px dashed var(--line); }
      .record-row:last-child { border-bottom: none; }
      .record-cell { display: flex; flex-direction: column; min-width: 90px; }
      .record-k { font-size: 10px; text-transform: uppercase; letter-spacing: 0.4px; color: var(--muted); }
      .record-v { font-family: 'IBM Plex Mono', monospace; font-size: 12.5px; color: var(--text); }

      .form-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 10px; align-items: end; }
      .field { display: flex; flex-direction: column; gap: 5px; }
      .field-label { font-size: 11px; color: var(--muted); }
      .input {
        background: var(--bg); border: 1px solid var(--line); border-radius: 7px; color: var(--text);
        padding: 8px 10px; font-size: 13px; font-family: 'Inter', sans-serif; outline: none;
      }
      .input:focus { border-color: var(--accent); }
      .textarea { resize: vertical; font-family: 'Inter', sans-serif; }

      .seg { display: flex; gap: 4px; background: var(--bg); padding: 3px; border-radius: 8px; border: 1px solid var(--line); }
      .seg-btn { flex: 1; display: flex; align-items: center; justify-content: center; gap: 5px; background: none; border: none; color: var(--muted); padding: 6px 8px; border-radius: 6px; font-size: 12px; cursor: pointer; }
      .seg-active { background: var(--surface-2); color: var(--tag); }

      .btn {
        display: inline-flex; align-items: center; gap: 6px; border-radius: 8px; border: 1px solid transparent;
        padding: 9px 14px; font-size: 12.5px; font-weight: 600; cursor: pointer; font-family: 'Inter', sans-serif;
      }
      .btn:disabled { opacity: 0.4; cursor: not-allowed; }
      .btn-primary { background: var(--accent); color: white; }
      .btn-primary:hover:not(:disabled) { background: #b45c49; }
      .btn-ghost { background: transparent; border-color: var(--line); color: var(--muted); }
      .btn-ghost:hover { color: var(--tag); border-color: var(--accent); }
      .btn-danger { background: var(--bad); color: white; }

      .danger-zone { margin-top: 24px; padding-top: 14px; border-top: 1px solid var(--line); }
      .text-danger { display: flex; align-items: center; gap: 5px; background: none; border: none; color: #8a5c53; font-size: 12px; cursor: pointer; padding: 0; }
      .confirm-row { display: flex; align-items: center; gap: 10px; font-size: 12.5px; color: var(--muted); }

      .notice {
        display: flex; gap: 8px; align-items: flex-start; background: rgba(201,162,39,0.1);
        border: 1px solid rgba(201,162,39,0.3); color: #d9c079; padding: 10px 12px; border-radius: 10px;
        font-size: 12px; margin: 12px 0; line-height: 1.5;
      }

      .icon-btn { background: none; border: none; color: var(--muted); cursor: pointer; padding: 4px; }
      .icon-btn:hover { color: var(--text); }

      .modal-backdrop {
        position: fixed; inset: 0; background: rgba(10,8,6,0.6); display: flex; align-items: center;
        justify-content: center; z-index: 50; padding: 16px;
      }
      .modal { background: var(--surface); border: 1px solid var(--line); border-radius: 14px; padding: 18px; width: 100%; max-width: 380px; display: flex; flex-direction: column; gap: 12px; }
      .modal-head { display: flex; align-items: center; justify-content: space-between; }
      .modal-head h3 { font-family: 'Roboto Slab', serif; font-size: 16px; margin: 0; color: var(--tag); }
      .modal-actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 4px; }

      @media (max-width: 640px) {
        .topbar { flex-direction: column; align-items: flex-start; }
        .tabs { width: 100%; justify-content: space-between; }
        .tab-btn span { display: none; }
        .stat-row { grid-template-columns: 1fr 1fr; }
      }
    `}</style>
  );
}
