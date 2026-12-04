import { useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Play,
  RefreshCw,
  Send,
} from "lucide-react";

const AREAS = ["shelter", "food", "transport", "medical", "budget", "shifts"];

const AREA_META = {
  shelter: { label: "Shelter", tint: "#3B5BDB", hex: "#2F5BFF", rgb: [110, 168, 255] },
  food: { label: "Food", tint: "#1F8A5B", hex: "#0E9F6E", rgb: [94, 224, 160] },
  transport: { label: "Transport", tint: "#C7861A", hex: "#B7791F", rgb: [255, 200, 87] },
  medical: { label: "Medical", tint: "#D8473A", hex: "#DC3F32", rgb: [255, 122, 107] },
  budget: { label: "Budget", tint: "#7A4FD6", hex: "#7A4FD6", rgb: [167, 139, 250] },
  shifts: { label: "Shifts", tint: "#2A8FA8", hex: "#2A8FA8", rgb: [94, 200, 224] },
};

const RULES_PLAIN = [
  ["R-01", "Each fund stays in its own pool (zero cross-pool transfers)"],
  ["R-02", "No camp holds more people than its capacity"],
  ["R-03", "Women and children get a separate area at every camp"],
  ["R-04", "No vehicle carries more than its weight limit"],
  ["R-05", "Closed roads are avoided; restricted vehicles stop at the bridge"],
  ["R-06", "Cold-chain vaccines & insulin travel with powered cold box"],
  ["R-07", "Medical coverage respects the doctor's available window"],
  ["R-08", "No volunteer works more than the daily max hours limit"],
  ["R-09", "Every camp meets its minimum volunteers per shift"],
  ["R-10", "When family counts disagree, the higher count wins"],
  ["R-11", "The newest supplier price replaces older stale rates"],
  ["R-12", "Cumulative spend never runs ahead of released tranches"],
];

const STATUS_STYLE = {
  VALID: { label: "Valid", bg: "#DDF1E6", ink: "#17674A" },
  PARTIAL: { label: "Partial", bg: "#FBEFD2", ink: "#8A5A0A" },
  SHORTFALL: { label: "Shortfall", bg: "#FBEFD2", ink: "#8A5A0A" },
  WARNING: { label: "Warning", bg: "#FBEFD2", ink: "#8A5A0A" },
  STALE: { label: "Replaced", bg: "#FBEFD2", ink: "#8A5A0A" },
  IRRELEVANT: { label: "Not relevant", bg: "#ECE6DF", ink: "#5E564E" },
  REJECTED: { label: "Rejected", bg: "#FBE3DD", ink: "#A8321F" },
  APPLIED: { label: "Used", bg: "#DDF1E6", ink: "#17674A" },
  SUCCESS: { label: "SUCCESS", bg: "#17674A", ink: "#DDF1E6" },
  RECOVERED: { label: "RECOVERED", bg: "#8A5A0A", ink: "#FBEFD2" },
  ERROR: { label: "ERROR", bg: "#A8321F", ink: "#FBE3DD" },
};

async function safeFetchJson(url, options) {
  const res = await fetch(url, options);
  const text = await res.text();
  let parsed = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = null;
    }
  }
  if (!res.ok) {
    const detail =
      parsed?.detail ||
      (res.status >= 500 && !text
        ? "Backend server not reachable on port 8000. Run: uvicorn backend.server:app --port 8000"
        : `HTTP ${res.status}`);
    throw new Error(detail);
  }
  if (!parsed) {
    throw new Error("Empty or non-JSON response from backend on port 8000.");
  }
  return parsed;
}

function fmtCell(val) {
  if (val === null || val === undefined || val === "") return "—";
  if (typeof val === "boolean") return val ? "Yes" : "No";
  if (Array.isArray(val)) {
    if (!val.length) return "—";
    if (typeof val[0] === "object") {
      return val
        .map((v) =>
          v.release_date
            ? `${v.release_date}: Rs ${Number(v.amount_pkr || 0).toLocaleString()}`
            : JSON.stringify(v)
        )
        .join(" | ");
    }
    return val.join(", ");
  }
  if (typeof val === "number") return val.toLocaleString();
  return String(val);
}

function fmtHeader(key) {
  return key
    .replace(/_/g, " ")
    .replace(/\bpkr\b/gi, "PKR")
    .replace(/\bwc\b/gi, "W&C")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export default function App() {
  const [data, setData] = useState({ plan: null, trace: null });
  const [tab, setTab] = useState("plan");
  const [tour, setTour] = useState(true);
  const [selectedArea, setSelectedArea] = useState("shelter");
  const [boardLayer, setBoardLayer] = useState("shelter");
  const [selectedCampIdx, setSelectedCampIdx] = useState(0);
  const [rot, setRot] = useState(20);
  const [filePath, setFilePath] = useState("data/sample_pack.txt");
  const [liveMsgText, setLiveMsgText] = useState(
    "Driver: I will send the whole month of rations in one truck tomorrow."
  );
  const [loadingLabel, setLoadingLabel] = useState(null);
  const [backendErr, setBackendErr] = useState(null);
  const [actionErr, setActionErr] = useState(null);
  const [expandedCalls, setExpandedCalls] = useState({});
  const [modelOptions, setModelOptions] = useState([]);
  const [selectedModelKey, setSelectedModelKey] = useState("");

  const fetchDashboard = async () => {
    try {
      const json = await safeFetchJson("/api/dashboard");
      setData(json);
      setBackendErr(null);
    } catch (err) {
      setBackendErr(err.message);
    }
  };

  useEffect(() => {
    fetchDashboard();
    safeFetchJson("/api/models")
      .then((res) => {
        const opts = res?.options || [];
        setModelOptions(opts);
        const defKey = `${res?.default_provider || "gemini"}::${res?.default_model || "gemini-3.5-flash-lite"}`;
        const hasDef = opts.some((o) => `${o.provider}::${o.model}` === defKey);
        setSelectedModelKey(hasDef ? defKey : opts[0] ? `${opts[0].provider}::${opts[0].model}` : "");
      })
      .catch(() => {});
    const id = setInterval(fetchDashboard, 3500);
    return () => clearInterval(id);
  }, []);

  const activeProviderModel = useMemo(() => {
    if (!selectedModelKey || !selectedModelKey.includes("::")) return {};
    const [provider, model] = selectedModelKey.split("::");
    return { provider, model };
  }, [selectedModelKey]);

  const runFile = async (targetPath) => {
    const p = (targetPath || filePath).trim();
    if (!p) return;
    setLoadingLabel(`Reading & planning from ${p}...`);
    setActionErr(null);
    try {
      const json = await safeFetchJson("/api/run-file", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ file_path: p, ...activeProviderModel }),
      });
      setData({ plan: json.plan, trace: json.trace });
      setBackendErr(null);
    } catch (err) {
      setActionErr(err.message);
    } finally {
      setLoadingLabel(null);
    }
  };

  const runLiveText = async (textOverride) => {
    const txt = (textOverride ?? liveMsgText).trim();
    if (!txt) return;
    setLoadingLabel("Evaluating live message against rules...");
    setActionErr(null);
    try {
      const json = await safeFetchJson("/api/run-text", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: txt,
          label: "live_ui_message.txt",
          ...activeProviderModel,
        }),
      });
      setData({ plan: json.plan, trace: json.trace });
      setBackendErr(null);
    } catch (err) {
      setActionErr(err.message);
    } finally {
      setLoadingLabel(null);
    }
  };

  const { plan, trace } = data;
  const stepIndex = loadingLabel ? 1 : !plan ? 0 : tab === "board" ? 3 : 2;
  const steps = ["Load", "Read", "Plan", "Check"].map((label, i) => ({
    n: i + 1,
    label,
    active: i === stepIndex,
  }));

  const rejectedList = useMemo(
    () => (plan?.flagged_messages || []).filter((m) => m.status === "REJECTED"),
    [plan]
  );
  const latestRejected = rejectedList.length ? rejectedList[rejectedList.length - 1] : null;
  const hasRejected = Boolean(latestRejected);

  // Build 3D isometric board geometry dynamically from plan.areas.shelter.details
  const boardGeometry = useMemo(() => {
    const campsRaw = plan?.areas?.shelter?.details || [];
    const totalAssigned = Math.max(
      1,
      campsRaw.reduce((acc, c) => acc + Number(c.assigned_people || 0), 0)
    );
    const totalFoodKgDay =
      Number(plan?.areas?.food?.details?.[0]?.daily_ration_kg || 0) ||
      Number(
        String(plan?.areas?.food?.key_metrics?.[0]?.value || "0").replace(/,/g, "")
      );
    const medTotalCost = Number(
      plan?.areas?.medical?.details?.[0]?.total_cost_pkr || 0
    );
    const transportRoutes = plan?.areas?.transport?.details || [];
    const totalTransCost = transportRoutes.reduce(
      (acc, r) => acc + Number(r.cost_pkr || 0),
      0
    );

    const nearCamps = campsRaw.filter(
      (c) =>
        !(c.blocked_vehicle_types?.length > 0 || c.allowed_vehicle_types?.length > 0)
    );
    const farCamps = campsRaw.filter(
      (c) => c.blocked_vehicle_types?.length > 0 || c.allowed_vehicle_types?.length > 0
    );

    const placedCamps = campsRaw.map((c) => {
      const isFar =
        c.blocked_vehicle_types?.length > 0 || c.allowed_vehicle_types?.length > 0;
      const group = isFar ? farCamps : nearCamps;
      const gIdx = Math.max(0, group.indexOf(c));
      const yStep = 8.0 / (group.length + 1);
      const cy = yStep * (gIdx + 1);
      const cx = isFar ? 9.5 : 3.0;
      const share = Number(c.assigned_people || 0) / totalAssigned;
      return {
        ...c,
        isFar,
        box: [cx - 1.0, cy - 1.0, cx + 1.0, cy + 1.0],
        dailyKg: Math.round(totalFoodKgDay * share),
        medCost: Math.round(medTotalCost * share),
        transShare: Math.round(totalTransCost * share),
      };
    });

    const layerMeta = AREA_META[boardLayer] || AREA_META.shelter;
    const valOf = (d) =>
      boardLayer === "shelter"
        ? Number(d.assigned_people || 0)
        : boardLayer === "food"
        ? d.dailyKg
        : boardLayer === "transport"
        ? d.transShare
        : d.medCost;
    const showVal = (d) =>
      boardLayer === "shelter"
        ? `${Number(d.assigned_people || 0).toLocaleString()} people`
        : boardLayer === "food"
        ? `${d.dailyKg.toLocaleString()} kg/day`
        : `Rs ${valOf(d).toLocaleString()}`;

    const maxVal = Math.max(1, ...placedCamps.map(valOf));

    const th = (rot * Math.PI) / 180;
    const cos = Math.cos(th);
    const sin = Math.sin(th);
    const S = 44;
    const Z = 40;
    const CX = 450;
    const CY = 332;
    const P = (x, y, z) => {
      const rx = x - 5.5;
      const ry = y - 4;
      const X = rx * cos - ry * sin;
      const Y = rx * sin + ry * cos;
      return [CX + (X - Y) * 0.866 * S, CY + (X + Y) * 0.5 * S - z * Z];
    };
    const pts = (arr) =>
      arr
        .map((q) => {
          const p = P(q[0], q[1], q[2]);
          return `${p[0].toFixed(1)},${p[1].toFixed(1)}`;
        })
        .join(" ");
    const depth = (x, y) => {
      const rx = x - 5.5;
      const ry = y - 4;
      return rx * cos - ry * sin + (rx * sin + ry * cos);
    };
    const rgb = (b, f) =>
      `rgb(${b
        .map((v) => Math.max(0, Math.min(255, Math.round(v * f))))
        .join(",")})`;

    const shapes = [];
    const lines = [];
    const labels = [];
    const flat = (poly, fill, z, op = 1, stroke = "none") =>
      shapes.push({
        pts: pts(poly.map((q) => [q[0], q[1], z])),
        fill,
        op,
        stroke,
        sw: stroke === "none" ? 0 : 1,
      });
    const strip = (x0, y0, x1, y1, w) => {
      const dx = x1 - x0;
      const dy = y1 - y0;
      const len = Math.max(0.001, Math.hypot(dx, dy));
      const nx = (-dy / len) * (w / 2);
      const ny = (dx / len) * (w / 2);
      return [
        [x0 + nx, y0 + ny],
        [x1 + nx, y1 + ny],
        [x1 - nx, y1 - ny],
        [x0 - nx, y0 - ny],
      ];
    };

    flat(
      [
        [-0.4, -0.4],
        [11.4, -0.4],
        [11.4, 8.4],
        [-0.4, 8.4],
      ],
      "#172234",
      0,
      1,
      "#22324B"
    );
    flat(
      [
        [5.6, -0.4],
        [6.9, -0.4],
        [6.9, 8.4],
        [5.6, 8.4],
      ],
      "#1E4FA8",
      0.01,
      0.55
    );
    const road = "#3B4A63";
    flat(strip(0.9, 4, 5.6, 4, 0.5), road, 0.02);
    nearCamps.forEach((_, idx) => {
      const cy = (8.0 / (nearCamps.length + 1)) * (idx + 1);
      flat(strip(3, 4, 3, cy, 0.4), road, 0.02);
    });
    flat(strip(5.5, 4, 7.0, 4, 0.62), "#8D9BB3", 0.06);
    const closedCol = hasRejected ? "#FF5A47" : "#F2B84B";
    lines.push({
      pts: pts([
        [7.0, 4, 0.05],
        [8.6, 4, 0.05],
      ]),
      stroke: closedCol,
      w: 5,
      dash: "7 8",
    });

    const boxes = [];
    const addBox = (id, b, h, base, op, selected) =>
      boxes.push({
        id,
        b,
        h,
        base,
        op,
        selected,
        d: depth((b[0] + b[2]) / 2, (b[1] + b[3]) / 2),
      });
    addBox("depot", [0.3, 3.5, 1.3, 4.5], 0.5, [150, 160, 178], 1, false);
    if (hasRejected) {
      addBox("ghost", [0.3, 3.5, 1.3, 4.5], 3.2, [255, 90, 71], 0.55, false);
    }

    const tops = {};
    placedCamps.forEach((d, idx) => {
      const h = 0.55 + 2.45 * (valOf(d) / maxVal);
      addBox(`camp-${idx}`, d.box, h, layerMeta.rgb, 1, idx === selectedCampIdx);
      tops[idx] = h;
    });

    boxes.sort((a, b) => a.d - b.d);
    boxes.forEach((bx) => {
      const b = bx.b;
      const h = bx.h;
      const faces = [
        [[b[0], b[1]], [b[2], b[1]], 0, -1],
        [[b[2], b[1]], [b[2], b[3]], 1, 0],
        [[b[2], b[3]], [b[0], b[3]], 0, 1],
        [[b[0], b[3]], [b[0], b[1]], -1, 0],
      ];
      faces.forEach((f) => {
        const Nx = f[2] * cos - f[3] * sin;
        const Ny = f[2] * sin + f[3] * cos;
        if (Nx + Ny <= 0.001) return;
        const lit = (Nx - Ny) / Math.SQRT2;
        shapes.push({
          pts: pts([
            [f[0][0], f[0][1], 0],
            [f[1][0], f[1][1], 0],
            [f[1][0], f[1][1], h],
            [f[0][0], f[0][1], h],
          ]),
          fill: rgb(bx.base, 0.74 - 0.22 * lit),
          op: bx.op,
          stroke: "none",
          sw: 0,
        });
      });
      shapes.push({
        pts: pts([
          [b[0], b[1], h],
          [b[2], b[1], h],
          [b[2], b[3], h],
          [b[0], b[3], h],
        ]),
        fill: rgb(bx.base, 1.0),
        op: bx.op,
        stroke: bx.selected ? "#FFFFFF" : "none",
        sw: bx.selected ? 2.5 : 0,
      });
    });

    const placedLabels = [];
    const addLabel = (x, y, z, name, val, o) => {
      const p = P(x, y, z);
      const w = Math.max(name.length * 7.4, val.length * 7.6) + 24;
      const h = val ? 44 : 28;
      const left = p[0] - w / 2;
      let top = p[1] - 14 - h;
      let tries = 0;
      let moved = true;
      while (moved && tries++ < 12) {
        moved = false;
        placedLabels.forEach((q) => {
          if (
            left < q.left + q.w + 6 &&
            left + w + 6 > q.left &&
            top < q.top + q.h + 6 &&
            top + h + 6 > q.top
          ) {
            top = q.top - h - 6;
            moved = true;
          }
        });
      }
      placedLabels.push({ left, top, w, h });
      labels.push({
        left: `${(p[0] / 9).toFixed(2)}%`,
        top: `${(top / 6).toFixed(2)}%`,
        name,
        val,
        ...o,
      });
    };

    const white = { bg: "#FFFFFF", bd: "#FFFFFF", ink: "#0F1720", vink: layerMeta.hex };
    const dark = { bg: "#243049", bd: "#33425F", ink: "#FFFFFF", vink: "#F2B84B" };
    const red = { bg: "#FF5A47", bd: "#FF5A47", ink: "#FFFFFF", vink: "#FFFFFF" };

    placedCamps.forEach((d, idx) => {
      const b = d.box;
      addLabel(
        (b[0] + b[2]) / 2,
        (b[1] + b[3]) / 2,
        tops[idx],
        d.camp_name,
        showVal(d),
        white
      );
    });
    if (hasRejected) {
      addLabel(0.8, 4, 3.2, `Rejected: ${latestRejected.message_id}`, "Rule enforced", red);
    } else {
      addLabel(0.8, 4, 0.5, "Depot", "", {
        bg: "#243049",
        bd: "#33425F",
        ink: "#D5DDEC",
        vink: "#D5DDEC",
      });
    }
    if (farCamps.length > 0) {
      addLabel(
        6.25,
        2.6,
        0.1,
        "Bridge / Cutoff",
        hasRejected ? "restricted access" : "trucks stop here",
        hasRejected ? red : dark
      );
    }

    return {
      placedCamps,
      shapes,
      lines,
      labels,
      showVal,
      layerMeta,
    };
  }, [plan, boardLayer, rot, selectedCampIdx, hasRejected, latestRejected]);

  const activeAreaPlan = plan?.areas?.[selectedArea];
  const detailRows = activeAreaPlan?.details || [];
  const detailCols = detailRows.length ? Object.keys(detailRows[0]) : [];
  const selectedCamp = boardGeometry.placedCamps[selectedCampIdx] || boardGeometry.placedCamps[0];

  return (
    <div className="min-h-screen text-[#1A1714]">
      {/* Top Bar */}
      <header className="max-w-[1260px] mx-auto flex flex-wrap items-center justify-between gap-4 px-6 sm:px-10 py-6">
        <div className="flex items-center gap-3">
          <span className="font-display text-[22px] font-bold tracking-tight">
            Relief Desk
          </span>
          <span className="chip">Imdaad Engine</span>
          {plan?.status && (
            <span
              className="text-xs font-bold px-2.5 py-1 rounded-full"
              style={{
                background: STATUS_STYLE[plan.status]?.bg || "#EFE9E2",
                color: STATUS_STYLE[plan.status]?.ink || "#4F473F",
              }}
            >
              {plan.status}
            </span>
          )}
        </div>

        {/* 4-Step Flow Indicator */}
        <nav className="flex flex-wrap items-center gap-5">
          {steps.map((s) => (
            <span
              key={s.n}
              className="text-sm py-1.5"
              style={{
                fontWeight: s.active ? 700 : 500,
                color: s.active ? "#1A1714" : "#7A7168",
                borderBottom: `2px solid ${s.active ? "#E5553D" : "transparent"}`,
              }}
            >
              {s.n} {s.label}
            </span>
          ))}
        </nav>

        <div className="flex items-center gap-3">
          {plan && (
            <button
              type="button"
              onClick={() => {
                setTour((v) => !v);
                setTab("plan");
              }}
              className="text-sm font-semibold text-[#5E564E] underline px-2 py-2 cursor-pointer"
            >
              {tour ? "Hide tour" : "Quick tour"}
            </button>
          )}
          <button
            type="button"
            onClick={fetchDashboard}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#1A1714]/15 bg-white/80 hover:bg-white text-xs font-semibold cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
        </div>
      </header>

      <main className="max-w-[1260px] mx-auto px-6 sm:px-10 pb-16 space-y-6">
        {/* Error alerts */}
        {backendErr && (
          <div className="p-4 rounded-2xl bg-[#FBE3DD] border border-[#E5553D]/30 text-[#A8321F] text-sm font-medium">
            {backendErr}
          </div>
        )}
        {actionErr && (
          <div className="p-4 rounded-2xl bg-[#FBE3DD] border border-[#E5553D]/30 text-[#A8321F] text-sm font-medium">
            {actionErr}
          </div>
        )}

        {/* Loading state (Screen 2 · Reading) */}
        {loadingLabel && (
          <div className="bg-white border border-[#1A1714]/8 rounded-2xl p-6 space-y-4">
            <div className="flex items-center gap-3">
              <div className="w-5 h-5 rounded-full border-2 border-[#1A1714] border-t-transparent animate-spin" />
              <span className="font-display text-lg font-bold">{loadingLabel}</span>
            </div>
            <div className="h-2.5 rounded-full bg-[#E3DDD6] overflow-hidden">
              <div
                className="h-full w-2/3 rounded-full animate-pulse"
                style={{ background: "linear-gradient(90deg, #F07A5E, #E5553D)" }}
              />
            </div>
            <p className="text-xs text-[#6E655C]">
              Model reads messy English &amp; Roman Urdu text; deterministic Python checks all rules and calculates exact allocations.
            </p>
          </div>
        )}

        {/* Screen 1 · Start / Empty State */}
        {!plan && !loadingLabel && (
          <div className="max-w-[1040px] mx-auto pt-6 space-y-14">
            <div className="space-y-6 max-w-[820px]">
              <h1 className="font-display text-4xl sm:text-[52px] font-bold leading-[1.06] tracking-[-0.035em]">
                Turn flood messages into a 5-day plan for shelter, food, transport, medicine and volunteers.
              </h1>
              <p className="text-lg leading-relaxed text-[#5E564E] max-w-[640px]">
                Load your incoming message pack in English or Roman Urdu. Every number links back to the exact message and rule it came from.
              </p>
              <div className="flex flex-wrap items-center gap-4">
                <button
                  type="button"
                  onClick={() => runFile("data/sample_pack.txt")}
                  className="inline-flex items-center gap-3 min-h-[60px] px-8 rounded-2xl bg-[#E5553D] hover:bg-[#D24A33] text-white text-lg font-bold cursor-pointer transition"
                >
                  Load the 12 sample messages
                  <ArrowRight className="w-5 h-5" />
                </button>
                <div className="flex items-center gap-2 bg-white border border-[#1A1714]/12 rounded-xl px-3 py-2">
                  <input
                    type="text"
                    value={filePath}
                    onChange={(e) => setFilePath(e.target.value)}
                    placeholder="data/unseen_pack.txt"
                    className="text-sm bg-transparent focus:outline-none w-52 font-mono-code"
                  />
                  <button
                    type="button"
                    onClick={() => runFile(filePath)}
                    className="px-3 py-1.5 rounded-lg bg-[#1A1714] text-white text-xs font-semibold cursor-pointer"
                  >
                    Run file
                  </button>
                </div>
              </div>
            </div>

            <div className="space-y-5">
              <h2 className="font-display text-2xl sm:text-[28px] font-bold tracking-tight">
                A model reads. Code plans. Twelve rules check.
              </h2>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {[
                  {
                    n: "1",
                    verb: "Read",
                    head: "A small model reads the messages",
                    what: "Turns English and Roman Urdu text into structured facts: camps, prices, closed roads, donor pools, doctor hours.",
                  },
                  {
                    n: "2",
                    verb: "Plan",
                    head: "Code works out every number",
                    what: "Families, kilograms, rupees, shifts and trips are computed by pure Python — never guessed by the model.",
                  },
                  {
                    n: "3",
                    verb: "Check",
                    head: "Twelve rules test every update",
                    what: "A message that breaks a rule is turned away, and the UI shows which rule failed and why.",
                  },
                ].map((c) => (
                  <div
                    key={c.n}
                    className="bg-white border border-[#1A1714]/8 rounded-2xl p-6 flex flex-col gap-2.5"
                  >
                    <span className="text-xs font-bold text-[#B23A26]">
                      {c.n} · {c.verb}
                    </span>
                    <span className="font-display text-xl font-bold leading-snug">
                      {c.head}
                    </span>
                    <span className="text-sm leading-relaxed text-[#5E564E]">
                      {c.what}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Active Plan Workspace */}
        {plan && (
          <>
            {/* Hero Header + Primary CTA */}
            <div className="flex flex-wrap items-center justify-between gap-4">
              <h1 className="font-display text-3xl sm:text-[40px] font-bold leading-[1.08] tracking-[-0.03em] max-w-[760px]">
                Relief plan for {plan.date_range || `${plan.operation_days} days`}:{" "}
                {plan.summary?.resolved_families ?? 0} families across{" "}
                {plan.areas?.shelter?.details?.length ?? 0} camps
              </h1>
              <button
                type="button"
                onClick={() => setTab(tab === "board" ? "plan" : "board")}
                className="inline-flex items-center gap-2.5 min-h-[56px] px-7 rounded-2xl bg-[#E5553D] hover:bg-[#D24A33] text-white text-base font-bold cursor-pointer transition"
              >
                {tab === "board" ? (
                  <>
                    <ArrowLeft className="w-4 h-4" />
                    Back to plan
                  </>
                ) : (
                  <>
                    Open 3D board &amp; test a message
                    <ArrowRight className="w-5 h-5" />
                  </>
                )}
              </button>
            </div>

            {/* File Quick Runner Strip */}
            <div className="bg-white border border-[#1A1714]/8 rounded-2xl p-3 flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-[#6E655C] px-2">
                Run file:
              </span>
              <input
                type="text"
                value={filePath}
                onChange={(e) => setFilePath(e.target.value)}
                className="flex-1 min-w-48 px-3 py-1.5 rounded-xl bg-[#F7F3EE] border border-[#1A1714]/10 text-sm font-mono-code focus:outline-none"
              />
              {[
                ["sample_pack", "data/sample_pack.txt"],
                ["practice_change", "data/practice_change.txt"],
                ["practice_wrong", "data/practice_wrong.txt"],
              ].map(([lbl, p]) => (
                <button
                  key={lbl}
                  type="button"
                  onClick={() => setFilePath(p)}
                  className="px-3 py-1.5 rounded-xl bg-[#EFE9E2] hover:bg-[#E4DBD1] text-xs font-semibold text-[#4F473F] cursor-pointer"
                >
                  {lbl}
                </button>
              ))}
              <button
                type="button"
                onClick={() => runFile(filePath)}
                disabled={!!loadingLabel}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl bg-[#1A1714] hover:bg-[#332E29] disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
              >
                <Play className="w-3.5 h-3.5" />
                Run Pipeline
              </button>
              {modelOptions.length > 0 && (
                <select
                  aria-label="Model selector"
                  value={selectedModelKey}
                  onChange={(e) => setSelectedModelKey(e.target.value)}
                  className="px-3 py-1.5 rounded-xl bg-[#F7F3EE] border border-[#1A1714]/15 text-xs font-semibold text-[#1A1714] focus:outline-none cursor-pointer"
                >
                  {modelOptions.map((o) => (
                    <option
                      key={`${o.provider}::${o.model}`}
                      value={`${o.provider}::${o.model}`}
                    >
                      {o.label}
                    </option>
                  ))}
                </select>
              )}
            </div>

            {/* Collapsible 30-second tour */}
            {tour && tab === "plan" && (
              <div className="bg-white border border-[#1A1714]/8 rounded-2xl p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-display text-xl font-bold">
                    How to read this plan in 30 seconds
                  </span>
                  <button
                    type="button"
                    onClick={() => setTour(false)}
                    className="px-4 py-2 rounded-xl border border-[#1A1714]/20 text-xs font-semibold cursor-pointer"
                  >
                    Got it, hide this
                  </button>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
                  {[
                    {
                      n: "1",
                      title: "Start with the big numbers",
                      body: "The four summary cards show resolved families, people, budget spend, and token efficiency.",
                    },
                    {
                      n: "2",
                      title: "Every figure has a receipt",
                      body: "Click any of the 6 area cards to view full tables, verified constraints, and source message IDs.",
                    },
                    {
                      n: "3",
                      title: "Try breaking a rule",
                      body: "Open the 3D Board and send a live message — rule-breaking updates are caught and rejected cleanly.",
                    },
                  ].map((t) => (
                    <div
                      key={t.n}
                      className="flex gap-3.5 items-start bg-[#F7F3EE] rounded-xl p-4"
                    >
                      <span className="w-7 h-7 rounded-full bg-[#E5553D] text-white text-xs font-bold flex items-center justify-center shrink-0">
                        {t.n}
                      </span>
                      <div>
                        <div className="text-sm font-bold mb-0.5">{t.title}</div>
                        <div className="text-xs leading-relaxed text-[#5E564E]">
                          {t.body}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Main Navigation Pills */}
            <div className="inline-flex flex-wrap gap-1 bg-[#1A1714]/[0.07] p-1.5 rounded-2xl">
              {[
                ["plan", "Plan"],
                ["board", "3D Board"],
                ["messages", `Messages (${plan.flagged_messages?.length ?? 0} flagged)`],
                ["trace", `Trace (${trace?.totals?.grand_total?.total_tokens ?? 0} tok)`],
                ["how", "How it works"],
              ].map(([id, label]) => {
                const on = tab === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setTab(id)}
                    className="min-h-[40px] px-5 rounded-xl text-sm font-semibold cursor-pointer transition"
                    style={{
                      background: on ? "#FFFFFF" : "transparent",
                      color: on ? "#1A1714" : "#6E655C",
                      boxShadow: on ? "0 2px 8px rgba(26,23,20,.14)" : "none",
                    }}
                  >
                    {label}
                  </button>
                );
              })}
            </div>

            {/* TAB 1: PLAN */}
            {tab === "plan" && (
              <div className="space-y-5">
                {/* 4 Head Summary Cards */}
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
                  {[
                    {
                      k: "Resolved Families",
                      v: `${plan.summary.resolved_families}`,
                      why: `${plan.summary.estimated_people.toLocaleString()} estimated people`,
                    },
                    {
                      k: "Planned Spend",
                      v: `Rs ${Number(plan.summary.total_planned_spend_pkr).toLocaleString()}`,
                      why: `of Rs ${Number(plan.summary.total_budget_pkr).toLocaleString()} isolated pools`,
                    },
                    {
                      k: "Message Triage",
                      v: `${plan.summary.active_messages_count} active`,
                      why: `${plan.summary.stale_messages_count} stale · ${plan.summary.rejected_messages_count} rejected · ${plan.summary.irrelevant_messages_count} skipped`,
                    },
                    {
                      k: "Token Usage",
                      v: `${(trace?.totals?.grand_total?.total_tokens ?? 0).toLocaleString()} tok`,
                      why: `${trace?.totals?.grand_total?.model_calls ?? 0} model calls · verbatim API count`,
                    },
                  ].map((h) => (
                    <div
                      key={h.k}
                      className="bg-white border border-[#1A1714]/8 rounded-2xl p-5 flex flex-col gap-1.5"
                    >
                      <span className="text-xs font-semibold text-[#6E655C]">
                        {h.k}
                      </span>
                      <span className="font-mono-code text-2xl sm:text-[28px] font-semibold tracking-tight">
                        {h.v}
                      </span>
                      <span className="text-xs text-[#6E655C]">{h.why}</span>
                    </div>
                  ))}
                </div>

                {/* 6 Area Summary Cards (click any card to inspect full details below) */}
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
                  {AREAS.map((areaKey) => {
                    const area = plan.areas?.[areaKey];
                    if (!area) return null;
                    const meta = AREA_META[areaKey];
                    const isSelected = selectedArea === areaKey;
                    const firstMetric = area.key_metrics?.[0];
                    const st = STATUS_STYLE[area.status] || STATUS_STYLE.VALID;

                    return (
                      <button
                        key={areaKey}
                        type="button"
                        onClick={() => setSelectedArea(areaKey)}
                        className="text-left bg-white rounded-2xl p-5 flex flex-col gap-3 cursor-pointer transition"
                        style={{
                          border: isSelected
                            ? `2px solid ${meta.hex}`
                            : "1px solid rgba(26,23,20,.08)",
                          boxShadow: isSelected
                            ? "0 10px 26px -14px rgba(26,23,20,.25)"
                            : "none",
                        }}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className="text-sm font-bold flex items-center gap-2"
                            style={{ color: "#1A1714" }}
                          >
                            <span
                              className="w-2.5 h-2.5 rounded-full"
                              style={{ background: meta.tint }}
                            />
                            {meta.label}
                          </span>
                          <span
                            className="text-[11px] font-bold px-2.5 py-0.5 rounded-full"
                            style={{ background: st.bg, color: st.ink }}
                          >
                            {area.status}
                          </span>
                        </div>

                        <div className="font-mono-code text-2xl font-semibold tracking-tight">
                          {firstMetric ? `${firstMetric.value}` : area.status}{" "}
                          <span className="text-xs font-normal text-[#6E655C]">
                            {firstMetric?.unit}
                          </span>
                        </div>

                        <div className="flex flex-col">
                          {(area.key_metrics || []).slice(1, 4).map((m, idx) => (
                            <div
                              key={idx}
                              className="flex justify-between gap-2 py-2 border-t border-[#1A1714]/7 text-xs"
                            >
                              <span className="text-[#6E655C]">{m.label}</span>
                              <span className="font-mono-code font-medium text-right">
                                {m.value}
                              </span>
                            </div>
                          ))}
                        </div>

                        <div className="flex flex-wrap gap-1.5 pt-1">
                          {(area.decisions || []).slice(0, 2).map((d, idx) => (
                            <span key={idx} className="chip">
                              {d.source_message}
                            </span>
                          ))}
                        </div>
                      </button>
                    );
                  })}
                </div>

                {/* Selected Area Full Breakdown Table + Constraints + Decisions */}
                {activeAreaPlan && (
                  <div className="bg-white border border-[#1A1714]/8 rounded-2xl p-6 space-y-5">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <h2 className="font-display text-2xl font-bold capitalize">
                          {selectedArea} Breakdown
                        </h2>
                        <p className="text-sm text-[#5E564E]">
                          {activeAreaPlan.headline}
                        </p>
                      </div>
                      <span
                        className="text-xs font-bold px-3 py-1 rounded-full"
                        style={{
                          background:
                            STATUS_STYLE[activeAreaPlan.status]?.bg || "#DDF1E6",
                          color:
                            STATUS_STYLE[activeAreaPlan.status]?.ink || "#17674A",
                        }}
                      >
                        {activeAreaPlan.status}
                      </span>
                    </div>

                    {detailRows.length > 0 && (
                      <div className="overflow-x-auto rounded-xl border border-[#1A1714]/10">
                        <table className="w-full border-collapse text-left text-xs sm:text-sm">
                          <thead className="bg-[#F7F3EE] text-[#6E655C]">
                            <tr>
                              {detailCols.map((col) => (
                                <th
                                  key={col}
                                  className="px-3.5 py-2.5 font-semibold whitespace-nowrap"
                                >
                                  {fmtHeader(col)}
                                </th>
                              ))}
                            </tr>
                          </thead>
                          <tbody>
                            {detailRows.map((row, rIdx) => (
                              <tr
                                key={rIdx}
                                className="border-t border-[#1A1714]/8 hover:bg-[#FAF7F3]"
                              >
                                {detailCols.map((col) => (
                                  <td key={col} className="px-3.5 py-2.5 align-top">
                                    {fmtCell(row[col])}
                                  </td>
                                ))}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div className="bg-[#F7F3EE] rounded-xl p-4 space-y-2">
                        <div className="text-xs font-bold uppercase tracking-wider text-[#6E655C]">
                          Constraints Checked
                        </div>
                        <ul className="space-y-1.5 text-xs sm:text-sm">
                          {(activeAreaPlan.constraints_checked || []).map((c, i) => (
                            <li key={i} className="flex items-start gap-2">
                              <CheckCircle2 className="w-4 h-4 text-[#17674A] shrink-0 mt-0.5" />
                              <span>{c}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                      <div className="bg-[#F7F3EE] rounded-xl p-4 space-y-2">
                        <div className="text-xs font-bold uppercase tracking-wider text-[#6E655C]">
                          Decisions &amp; Source Receipts
                        </div>
                        <ul className="space-y-2 text-xs sm:text-sm">
                          {(activeAreaPlan.decisions || []).map((d, i) => (
                            <li key={i}>
                              <div className="font-semibold">{d.decision}</div>
                              <div className="text-xs text-[#6E655C] mt-0.5">
                                Source:{" "}
                                <span className="chip">{d.source_message}</span> ·{" "}
                                {d.rule}
                              </div>
                            </li>
                          ))}
                        </ul>
                      </div>
                    </div>
                  </div>
                )}

                {/* Warm Amber Priority Rule & Shortfalls Card */}
                {plan.priority_rule && (
                  <div className="bg-[#FBF0D8] rounded-2xl p-6 space-y-3">
                    <h3 className="font-display text-xl font-bold text-[#1A1714]">
                      Priority rule: {plan.priority_rule.name}
                    </h3>
                    <p className="text-sm leading-relaxed text-[#5E4A22] max-w-[900px]">
                      {plan.priority_rule.explanation}
                    </p>
                    {plan.priority_rule.shortfalls_detected?.length > 0 ? (
                      <div className="space-y-2 pt-1">
                        {plan.priority_rule.shortfalls_detected.map((sf, idx) => (
                          <div
                            key={idx}
                            className="bg-white/80 border border-[#8A5A0A]/20 rounded-xl p-3.5 text-xs"
                          >
                            <div className="font-bold text-[#8A5A0A] flex justify-between">
                              <span>
                                [{sf.area.toUpperCase()}] {sf.item}
                              </span>
                              <span>
                                Needed {Number(sf.needed).toLocaleString()} / Avail{" "}
                                {Number(sf.available).toLocaleString()}
                              </span>
                            </div>
                            <p className="text-[#1A1714] mt-1">{sf.action_taken}</p>
                            <p className="text-[#5E564E] mt-0.5">
                              Rule: {sf.rule} · Sources:{" "}
                              {(sf.source_messages || []).join(", ") || "—"}
                            </p>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="text-xs font-semibold text-[#17674A]">
                        All critical needs are currently covered within capacity and isolated donor pools.
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* TAB 2: 3D OPERATIONS BOARD */}
            {tab === "board" && (
              <div className="space-y-5">
                <p className="text-sm text-[#5E564E]">
                  1 Pick a layer. 2 Click a camp. 3 Send a live message and watch the rule engine evaluate it.
                </p>

                {/* Layer Switch */}
                <div className="inline-flex flex-wrap gap-1.5 bg-[#1A1714]/[0.07] p-1.5 rounded-2xl">
                  {["shelter", "food", "transport", "medical"].map((lk) => {
                    const on = boardLayer === lk;
                    return (
                      <button
                        key={lk}
                        type="button"
                        onClick={() => setBoardLayer(lk)}
                        className="min-h-[40px] px-4 rounded-xl text-sm font-semibold capitalize cursor-pointer transition"
                        style={{
                          background: on ? "#FFFFFF" : "transparent",
                          color: on ? "#0F1720" : "#5A6272",
                          boxShadow: on ? "0 1px 3px rgba(15,23,32,.18)" : "none",
                        }}
                      >
                        {lk}
                      </button>
                    );
                  })}
                </div>

                <div className="flex flex-wrap lg:flex-nowrap gap-5 items-start">
                  {/* Left: 3D Isometric Stage + Camp Cards */}
                  <div className="flex-1 min-w-0 space-y-3.5">
                    <div
                      className="bg-[#111A2B] rounded-[20px] p-3.5"
                      style={{ boxShadow: "0 20px 50px -24px rgba(15,23,32,.55)" }}
                    >
                      <div className="flex items-center justify-between px-2 pt-1">
                        <span className="text-xs text-[#A8B3C7]">
                          Tower height shows{" "}
                          <strong className="text-white">
                            {boardLayer === "shelter"
                              ? "people assigned to each camp"
                              : boardLayer === "food"
                              ? "kg of ration delivered per day"
                              : boardLayer === "transport"
                              ? "transport cost share"
                              : "medicine pack value"}
                          </strong>
                        </span>
                        <div className="flex gap-1.5">
                          <button
                            type="button"
                            aria-label="Rotate left"
                            onClick={() => setRot((r) => (r + 330) % 360)}
                            className="w-10 h-10 rounded-xl border border-[#2A3A55] bg-[#16233A] text-white flex items-center justify-center cursor-pointer"
                          >
                            <ChevronLeft className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            aria-label="Rotate right"
                            onClick={() => setRot((r) => (r + 30) % 360)}
                            className="w-10 h-10 rounded-xl border border-[#2A3A55] bg-[#16233A] text-white flex items-center justify-center cursor-pointer"
                          >
                            <ChevronRight className="w-4 h-4" />
                          </button>
                        </div>
                      </div>

                      <div className="relative">
                        <svg viewBox="0 0 900 600" className="w-full h-auto block">
                          {boardGeometry.shapes.map((s, idx) => (
                            <polygon
                              key={idx}
                              points={s.pts}
                              fill={s.fill}
                              fillOpacity={s.op}
                              stroke={s.stroke}
                              strokeWidth={s.sw}
                              strokeLinejoin="round"
                            />
                          ))}
                          {boardGeometry.lines.map((p, idx) => (
                            <polyline
                              key={idx}
                              points={p.pts}
                              fill="none"
                              stroke={p.stroke}
                              strokeWidth={p.w}
                              strokeDasharray={p.dash}
                              strokeLinecap="round"
                            />
                          ))}
                        </svg>

                        {boardGeometry.labels.map((t, idx) => (
                          <div
                            key={idx}
                            className="absolute -translate-x-1/2 rounded-[10px] px-2.5 py-1 text-center whitespace-nowrap pointer-events-none"
                            style={{
                              left: t.left,
                              top: t.top,
                              background: t.bg,
                              border: `1px solid ${t.bd}`,
                            }}
                          >
                            <div
                              className="text-[11px] font-bold leading-4"
                              style={{ color: t.ink }}
                            >
                              {t.name}
                            </div>
                            {t.val && (
                              <div
                                className="font-mono-code text-[11px] font-semibold leading-4"
                                style={{ color: t.vink }}
                              >
                                {t.val}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>

                      <div className="flex flex-wrap gap-4 px-2.5 pb-1.5 text-xs text-[#8FA0BA]">
                        <span>Dashed line = restricted road</span>
                        <span>Blue band = river</span>
                        <span>Rotate arrows inspect all sides</span>
                      </div>
                    </div>

                    {/* Camp Selector Cards */}
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      {boardGeometry.placedCamps.map((c, idx) => {
                        const on = idx === selectedCampIdx;
                        return (
                          <button
                            key={c.camp_name}
                            type="button"
                            onClick={() => setSelectedCampIdx(idx)}
                            className="text-left bg-white rounded-2xl p-4 flex flex-col gap-1 cursor-pointer transition"
                            style={{
                              border: `2px solid ${
                                on ? boardGeometry.layerMeta.hex : "transparent"
                              }`,
                            }}
                          >
                            <span className="text-xs font-semibold text-[#4A5160]">
                              {c.camp_name}
                            </span>
                            <span className="font-mono-code text-lg font-semibold text-[#0F1720]">
                              {boardGeometry.showVal(c)}
                            </span>
                            <span
                              className="text-[11px]"
                              style={{ color: c.isFar ? "#B7791F" : "#5A6272" }}
                            >
                              {c.isFar
                                ? c.access_notes || "Restricted vehicle access"
                                : "Accessible by standard fleet"}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Right Side Panels */}
                  <div className="w-full lg:w-[360px] shrink-0 space-y-4">
                    {/* Selected Camp Detail */}
                    {selectedCamp && (
                      <div className="bg-white border border-[#1A1714]/8 rounded-2xl p-5">
                        <div className="flex items-center justify-between mb-1">
                          <span
                            className="text-xs font-bold"
                            style={{ color: boardGeometry.layerMeta.hex }}
                          >
                            {boardGeometry.layerMeta.label}
                          </span>
                          <span className="chip">{selectedCamp.camp_name}</span>
                        </div>
                        <div className="font-mono-code text-3xl font-semibold tracking-tight my-2">
                          {boardGeometry.showVal(selectedCamp)}
                        </div>
                        <div className="divide-y divide-[#EEF0F4] text-xs">
                          <div className="flex justify-between py-2.5">
                            <span className="text-[#5A6272]">Capacity</span>
                            <span className="font-mono-code font-medium">
                              {selectedCamp.capacity}
                            </span>
                          </div>
                          <div className="flex justify-between py-2.5">
                            <span className="text-[#5A6272]">Assigned people</span>
                            <span className="font-mono-code font-medium">
                              {selectedCamp.assigned_people}
                            </span>
                          </div>
                          <div className="flex justify-between py-2.5">
                            <span className="text-[#5A6272]">
                              Women &amp; children section
                            </span>
                            <span className="font-mono-code font-medium">
                              {selectedCamp.women_children_reserved} reserved
                            </span>
                          </div>
                          <div className="flex justify-between py-2.5 gap-3">
                            <span className="text-[#5A6272]">Access</span>
                            <span className="font-mono-code font-medium text-right">
                              {selectedCamp.access_notes || "All vehicles"}
                            </span>
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Live Message Tester */}
                    <div className="bg-white border border-[#1A1714]/8 rounded-2xl p-5 space-y-3">
                      <div className="text-sm font-bold">
                        Test a live or rule-breaking message
                      </div>
                      <textarea
                        rows={3}
                        value={liveMsgText}
                        onChange={(e) => setLiveMsgText(e.target.value)}
                        className="w-full rounded-xl bg-[#F7F3EE] border border-[#1A1714]/10 p-2.5 text-xs focus:outline-none"
                      />
                      <div className="flex flex-col gap-2">
                        <button
                          type="button"
                          onClick={() => runLiveText()}
                          disabled={!!loadingLabel}
                          className="w-full min-h-[46px] rounded-xl bg-[#E5553D] hover:bg-[#D24A33] disabled:opacity-50 text-white text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
                        >
                          <Send className="w-4 h-4" />
                          Send live message
                        </button>
                        <button
                          type="button"
                          onClick={() => runFile("data/practice_wrong.txt")}
                          disabled={!!loadingLabel}
                          className="w-full py-2 rounded-xl border border-[#1A1714]/15 hover:bg-[#F7F3EE] text-xs font-semibold cursor-pointer"
                        >
                          Run data/practice_wrong.txt
                        </button>
                      </div>

                      {latestRejected && (
                        <div className="bg-[#14090A] rounded-xl p-3.5 font-mono-code text-xs leading-relaxed text-[#E8E6E0]">
                          <div className="text-[#FF8A7A] font-semibold mb-1">
                            REJECT {latestRejected.message_id} · {latestRejected.sender}
                          </div>
                          <div className="text-[#A8B3C7] mb-1">
                            "{latestRejected.raw_text}"
                          </div>
                          <div>{latestRejected.specific_reason}</div>
                          <div className="text-[#7EE0A8] mt-1">
                            plan · kept valid &amp; unchanged
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Twelve Rules Chips */}
                    <div className="bg-white border border-[#1A1714]/8 rounded-2xl p-5">
                      <div className="text-xs font-semibold text-[#4A5160] mb-2.5">
                        Rules enforced on every run
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {RULES_PLAIN.map(([id, text]) => {
                          const flagged =
                            hasRejected &&
                            ((id === "R-04" &&
                              latestRejected.specific_reason
                                .toLowerCase()
                                .includes("weight")) ||
                              (id === "R-05" &&
                                latestRejected.specific_reason
                                  .toLowerCase()
                                  .includes("road")) ||
                              (id === "R-01" &&
                                latestRejected.specific_reason
                                  .toLowerCase()
                                  .includes("donor")));
                          return (
                            <span
                              key={id}
                              title={text}
                              className="chip"
                              style={{
                                background: flagged ? "#FBE3DD" : "#EFE9E2",
                                color: flagged ? "#A8321F" : "#4F473F",
                              }}
                            >
                              {id} · {text.split("(")[0].slice(0, 22)}
                            </span>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* TAB 3: MESSAGES */}
            {tab === "messages" && (
              <div className="space-y-4">
                <div className="flex flex-wrap gap-4 text-xs text-[#4F473F]">
                  {[
                    ["Used / Applied", "#1F8A5B"],
                    ["Replaced / Stale", "#C7861A"],
                    ["Not relevant", "#8C847B"],
                    ["Rejected", "#D8473A"],
                  ].map(([name, dot]) => (
                    <span key={name} className="inline-flex items-center gap-2">
                      <span
                        className="w-2.5 h-2.5 rounded-full"
                        style={{ background: dot }}
                      />
                      <strong>{name}</strong>
                    </span>
                  ))}
                </div>

                {/* Flagged Messages Table */}
                <div className="bg-white border border-[#1A1714]/8 rounded-2xl overflow-x-auto">
                  <table className="w-full border-collapse text-left min-w-[700px]">
                    <thead>
                      <tr className="text-xs font-semibold text-[#6E655C]">
                        <th className="px-4 py-3">ID</th>
                        <th className="px-4 py-3">From</th>
                        <th className="px-4 py-3">Outcome</th>
                        <th className="px-4 py-3">Message</th>
                        <th className="px-4 py-3">Exact Reason / Rule Broken</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(plan.flagged_messages || []).map((m) => {
                        const st = STATUS_STYLE[m.status] || STATUS_STYLE.IRRELEVANT;
                        return (
                          <tr
                            key={m.message_id}
                            className="border-t border-[#1A1714]/8 text-sm"
                          >
                            <td className="px-4 py-3 font-mono-code text-xs text-[#6E655C]">
                              {m.message_id}
                            </td>
                            <td className="px-4 py-3 font-medium">
                              {m.sender}
                              {m.date ? (
                                <div className="text-xs text-[#6E655C]">{m.date}</div>
                              ) : null}
                            </td>
                            <td className="px-4 py-3">
                              <span
                                className="text-xs font-bold px-2.5 py-1 rounded-full whitespace-nowrap"
                                style={{ background: st.bg, color: st.ink }}
                              >
                                {m.status}
                              </span>
                            </td>
                            <td className="px-4 py-3 text-[#5E564E] italic">
                              "{m.raw_text}"
                            </td>
                            <td className="px-4 py-3 text-[#1A1714]">
                              {m.specific_reason}
                            </td>
                          </tr>
                        );
                      })}
                      {!plan.flagged_messages?.length && (
                        <tr>
                          <td
                            colSpan={5}
                            className="px-4 py-8 text-center text-sm text-[#6E655C]"
                          >
                            No rejected, stale, or irrelevant messages yet.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* TAB 4: TRACE */}
            {tab === "trace" && (
              <div className="space-y-4">
                <div className="bg-[#1A1714] rounded-2xl overflow-x-auto text-[#EDE6DE]">
                  <table className="w-full border-collapse text-left min-w-[780px]">
                    <thead>
                      <tr className="text-xs text-[#A39A90]">
                        <th className="px-4 py-3">Call</th>
                        <th className="px-4 py-3">Phase</th>
                        <th className="px-4 py-3">Model</th>
                        <th className="px-4 py-3">Area</th>
                        <th className="px-4 py-3">Status</th>
                        <th className="px-4 py-3">Input / Output</th>
                        <th className="px-4 py-3 text-right">In / Out / Total</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(trace?.calls || []).map((c) => {
                        const open = !!expandedCalls[c.call_number];
                        const st = STATUS_STYLE[c.status] || STATUS_STYLE.SUCCESS;
                        return (
                          <tr
                            key={c.call_number}
                            className="border-t border-[#35302B] text-xs align-top"
                          >
                            <td className="px-4 py-3 font-mono-code">
                              #{c.call_number}
                            </td>
                            <td className="px-4 py-3 font-mono-code text-[#A39A90]">
                              {c.phase}
                            </td>
                            <td className="px-4 py-3 font-mono-code">{c.model}</td>
                            <td className="px-4 py-3">
                              <span className="font-mono-code text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-[#33406E] text-[#D6DEFF]">
                                {c.area}
                              </span>
                            </td>
                            <td className="px-4 py-3">
                              <span
                                className="font-mono-code text-[10px] font-bold px-2 py-0.5 rounded-full"
                                style={{ background: st.bg, color: st.ink }}
                              >
                                {c.status}
                              </span>
                            </td>
                            <td className="px-4 py-3">
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedCalls((prev) => ({
                                    ...prev,
                                    [c.call_number]: !prev[c.call_number],
                                  }))
                                }
                                className="inline-flex items-center gap-1 text-[#D8D0C7] hover:text-white underline cursor-pointer"
                              >
                                <ChevronDown
                                  className={`w-3.5 h-3.5 transition ${
                                    open ? "rotate-180" : ""
                                  }`}
                                />
                                {open ? "Hide raw I/O" : "Inspect raw prompt & output"}
                              </button>
                              {open && (
                                <div className="mt-2 space-y-2 max-w-[480px]">
                                  <pre className="p-2.5 rounded-lg bg-[#0F0D0B] text-[11px] text-[#C7BFB6] whitespace-pre-wrap max-h-40 overflow-y-auto">
                                    {c.input}
                                  </pre>
                                  <pre className="p-2.5 rounded-lg bg-[#0F0D0B] text-[11px] text-[#7EE0A8] whitespace-pre-wrap max-h-40 overflow-y-auto">
                                    {c.output}
                                  </pre>
                                </div>
                              )}
                            </td>
                            <td className="px-4 py-3 font-mono-code text-right whitespace-nowrap">
                              {c.input_tokens.toLocaleString()} /{" "}
                              {c.output_tokens.toLocaleString()} /{" "}
                              <strong>{c.total_tokens.toLocaleString()}</strong>
                              <div className="text-[11px] text-[#A39A90]">
                                {c.latency_ms} ms
                              </div>
                            </td>
                          </tr>
                        );
                      })}

                      {trace?.totals && (
                        <>
                          <tr className="border-t border-[#35302B] text-xs text-[#C7BFB6]">
                            <td colSpan={6} className="px-4 py-2.5">
                              Initial Run ({trace.totals.initial_run.model_calls} call)
                            </td>
                            <td className="px-4 py-2.5 font-mono-code text-right">
                              {trace.totals.initial_run.input_tokens.toLocaleString()} /{" "}
                              {trace.totals.initial_run.output_tokens.toLocaleString()} /{" "}
                              <strong>
                                {trace.totals.initial_run.total_tokens.toLocaleString()}
                              </strong>
                            </td>
                          </tr>
                          {(trace.totals.updates || []).map((u) => (
                            <tr
                              key={u.update_index}
                              className="border-t border-[#35302B]/60 text-xs text-[#C7BFB6]"
                            >
                              <td colSpan={6} className="px-4 py-2">
                                Update #{u.update_index} ({u.source_file}) ·{" "}
                                {u.model_calls} call
                              </td>
                              <td className="px-4 py-2 font-mono-code text-right">
                                {u.input_tokens.toLocaleString()} /{" "}
                                {u.output_tokens.toLocaleString()} /{" "}
                                <strong>{u.total_tokens.toLocaleString()}</strong>
                              </td>
                            </tr>
                          ))}
                          <tr className="border-t border-[#4B443D] text-sm font-bold text-white">
                            <td colSpan={6} className="px-4 py-3">
                              Grand Total ({trace.totals.grand_total.model_calls} calls)
                            </td>
                            <td className="px-4 py-3 font-mono-code text-right text-[#7EE0A8]">
                              {trace.totals.grand_total.input_tokens.toLocaleString()} /{" "}
                              {trace.totals.grand_total.output_tokens.toLocaleString()} /{" "}
                              {trace.totals.grand_total.total_tokens.toLocaleString()}
                            </td>
                          </tr>
                        </>
                      )}
                    </tbody>
                  </table>
                </div>

                <p className="text-xs leading-relaxed text-[#5E564E] max-w-[780px]">
                  The model reads messy English &amp; Roman Urdu text in compact calls. All arithmetic, constraint validation, conflict resolution, and 6-area allocation run in pure Python using zero tokens. All token counts are recorded verbatim from the model API response.
                </p>
              </div>
            )}

            {/* TAB 5: HOW IT WORKS */}
            {tab === "how" && (
              <div className="space-y-4">
                <h2 className="font-display text-2xl font-bold tracking-tight">
                  Read. Plan. Check. Twelve rules enforced in plain Python.
                </h2>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {RULES_PLAIN.map(([id, text]) => (
                    <div
                      key={id}
                      className="bg-white border border-[#1A1714]/8 rounded-xl px-4 py-3.5 flex items-center gap-3.5"
                    >
                      <span className="chip">{id}</span>
                      <span className="text-sm font-medium">{text}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        )}
      </main>
    </div>
  );
}
