import { useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Moon,
  Play,
  RefreshCw,
  Send,
  Sun,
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
  IRRELEVANT: { label: "Not relevant", bg: "#E3ECF7", ink: "#5E564E" },
  REJECTED: { label: "Rejected", bg: "#FBE3DD", ink: "#A8321F" },
  APPLIED: { label: "Used", bg: "#DDF1E6", ink: "#17674A" },
  SUCCESS: { label: "SUCCESS", bg: "#17674A", ink: "#DDF1E6" },
  RECOVERED: { label: "RECOVERED", bg: "#8A5A0A", ink: "#FBEFD2" },
  ERROR: { label: "ERROR", bg: "#A8321F", ink: "#FBE3DD" },
};

function BrandLogo({ size = 34, animatedHouse = false, uid = "lg" }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 48 48"
      aria-hidden="true"
      style={{ flex: "0 0 auto" }}
    >
      <defs>
        <linearGradient id={`${uid}g`} x1="6" y1="2" x2="42" y2="46" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#F0735A" />
          <stop offset="1" stopColor="#B53721" />
        </linearGradient>
        <linearGradient id={`${uid}w`} x1="0" y1="26" x2="0" y2="48" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#46D2C0" />
          <stop offset="1" stopColor="#1B7F9C" />
        </linearGradient>
        <clipPath id={`${uid}c`}>
          <rect width="48" height="48" rx="13" />
        </clipPath>
      </defs>
      <rect width="48" height="48" rx="13" fill={`url(#${uid}g)`} />
      <g clipPath={`url(#${uid}c)`}>
        <g className={animatedHouse ? "s-house" : ""}>
          <path d="M24 8.5 40 22.5h-4.5V40h-23V22.5H8z" fill="#fff" />
          <rect x="21" y="24" width="6" height="6" rx="1" fill="#C9442C" />
        </g>
        <path
          className="lw2"
          d="M-24 30.6 q3 -2.6 6 0 t6 0 t6 0 t6 0 t6 0 t6 0 t6 0 t6 0 t6 0 t6 0 t6 0 t6 0 t6 0 t6 0 t6 0 t6 0 t6 0 V48 H-24z"
          fill="#8FE6DA"
          opacity=".9"
        />
        <path
          className="lw1"
          d="M-24 33.4 q3 -3.2 6 0 t6 0 t6 0 t6 0 t6 0 t6 0 t6 0 t6 0 t6 0 t6 0 t6 0 t6 0 t6 0 t6 0 t6 0 t6 0 t6 0 V48 H-24z"
          fill={`url(#${uid}w)`}
        />
      </g>
    </svg>
  );
}

function AmbientBlobs() {
  return (
    <div aria-hidden="true">
      <div
        className="rd-b"
        style={{ width: 560, height: 560, right: -120, top: -140, background: "#6FB1F7", opacity: 0.38 }}
      />
      <div
        className="rd-b"
        style={{ width: 520, height: 520, left: -160, top: "34%", background: "#9DB8FF", opacity: 0.38 }}
      />
      <div
        className="rd-b"
        style={{ width: 520, height: 520, right: "8%", bottom: -180, background: "#4FC3EE", opacity: 0.38 }}
      />
    </div>
  );
}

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
  const [theme, setTheme] = useState(() => {
    try {
      return localStorage.getItem("rd-theme") || "light";
    } catch {
      return "light";
    }
  });
  const [showSplash, setShowSplash] = useState(true);
  const [data, setData] = useState({ plan: null, trace: null });
  const [tab, setTab] = useState("plan");
  const [tourStep, setTourStep] = useState(0);
  const [tourAuto, setTourAuto] = useState(false);
  const [selectedArea, setSelectedArea] = useState("shelter");
  const [boardLayer, setBoardLayer] = useState("shelter");
  const [selectedCampIdx, setSelectedCampIdx] = useState(0);
  const [rot, setRot] = useState(20);
  const [filePath, setFilePath] = useState("data/sample_pack.txt");
  const [liveMsgText, setLiveMsgText] = useState(
    "Driver: I will send the whole month of rations in one truck tomorrow."
  );
  const [loadingLabel, setLoadingLabel] = useState(null);
  const [loadingTick, setLoadingTick] = useState(1);
  const [backendErr, setBackendErr] = useState(null);
  const [actionErr, setActionErr] = useState(null);
  const [expandedCalls, setExpandedCalls] = useState({});
  const [modelOptions, setModelOptions] = useState([]);
  const [selectedModelKey, setSelectedModelKey] = useState("");

  const toggleTheme = () => {
    const next = theme === "dark" ? "light" : "dark";
    setTheme(next);
    try {
      localStorage.setItem("rd-theme", next);
    } catch {
      // ignore storage errors
    }
  };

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
        setSelectedModelKey(
          hasDef ? defKey : opts[0] ? `${opts[0].provider}::${opts[0].model}` : ""
        );
      })
      .catch(() => {});
    const id = setInterval(fetchDashboard, 3500);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    if (!loadingLabel) {
      setLoadingTick(1);
      return undefined;
    }
    const id = setInterval(() => {
      setLoadingTick((t) => (t < 23 ? t + 1 : 23));
    }, 450);
    return () => clearInterval(id);
  }, [loadingLabel]);

  const { plan, trace } = data;
  const stepIndex = loadingLabel ? 1 : !plan ? 0 : tab === "board" ? 3 : 2;

  const openTour = () => {
    setTourStep(1);
    setTourAuto(true);
  };

  const closeTour = () => {
    setTourAuto(false);
    setTourStep(0);
    try {
      localStorage.setItem("rd-tour-seen", "1");
    } catch {
      // ignore storage errors
    }
  };

  useEffect(() => {
    if (showSplash || plan || loadingLabel) return undefined;
    let seen = false;
    try {
      seen = localStorage.getItem("rd-tour-seen") === "1";
    } catch {
      seen = false;
    }
    if (seen) return undefined;
    const t = setTimeout(() => {
      setTourStep(1);
      setTourAuto(true);
    }, 1400);
    return () => clearTimeout(t);
  }, [showSplash, plan, loadingLabel]);

  useEffect(() => {
    if (!tourAuto || tourStep < 1 || tourStep >= 4) return undefined;
    const id = setTimeout(() => {
      setTourStep((s) => (s >= 1 && s < 4 ? s + 1 : s));
    }, 4800);
    return () => clearTimeout(id);
  }, [tourAuto, tourStep]);

  const activeProviderModel = useMemo(() => {
    if (!selectedModelKey || !selectedModelKey.includes("::")) return {};
    const [provider, model] = selectedModelKey.split("::");
    return { provider, model };
  }, [selectedModelKey]);

  const runFile = async (targetPath) => {
    const p = (targetPath || filePath).trim();
    if (!p) return;
    setShowSplash(false);
    setLoadingLabel(`Reading & planning from ${p}`);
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
    setShowSplash(false);
    setLoadingLabel("Reading live update & checking 12 rules");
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

  const steps = ["Load", "Read", "Plan", "Check"].map((label, i) => ({
    n: i + 1,
    label,
    active: i === stepIndex,
  }));

  const rejectedList = useMemo(
    () => (plan?.flagged_messages || []).filter((m) => m.status === "REJECTED"),
    [plan]
  );
  const latestRejected = rejectedList.length
    ? rejectedList[rejectedList.length - 1]
    : null;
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

    const white = { bg: "#FEFEFE", bd: "#FEFEFE", ink: "#0F1720", vink: layerMeta.hex };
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
  const selectedCamp =
    boardGeometry.placedCamps[selectedCampIdx] || boardGeometry.placedCamps[0];

  const themeToggleBtn = (
    <button
      type="button"
      className="rd-tog"
      onClick={toggleTheme}
      aria-label="Switch colour mode"
    >
      {theme === "dark" ? (
        <Sun className="w-4 h-4" />
      ) : (
        <Moon className="w-4 h-4" />
      )}
      {theme === "dark" ? "Light mode" : "Dark mode"}
    </button>
  );

  // SCREEN 0 · SPLASH
  if (showSplash && !loadingLabel) {
    return (
      <div
        data-theme={theme}
        style={{
          position: "relative",
          overflow: "hidden",
          isolation: "isolate",
          minHeight: "100vh",
          background: "linear-gradient(180deg, #FFFFFF 0%, #EAF3FC 55%, #D3E5F8 100%)",
        }}
      >
        <AmbientBlobs />
        {themeToggleBtn}
        <div className="min-h-screen flex flex-col items-center justify-center gap-6 px-10 py-16 text-center">
          <div className="relative w-[132px] h-[132px] flex items-center justify-center">
            <span className="s-ring" />
            <span className="s-ring" style={{ animationDelay: "1.4s" }} />
            <div className="s-mark">
              <BrandLogo size={132} animatedHouse uid="lgs" />
            </div>
          </div>

          <h1
            className="font-display text-6xl sm:text-[76px] leading-none font-bold tracking-[-0.04em] m-0"
          >
            <span className="s-a inline-block">Imdaad</span>{" "}
            <span
              className="s-b inline-block font-medium"
              style={{ color: "#C9442C" }}
            >
              Engine
            </span>
          </h1>

          <p className="s-c rd-muted text-xl sm:text-[22px] leading-relaxed text-[#5E564E] max-w-[560px] m-0">
            Flood messages in. A checked 5-day relief plan out.
          </p>

          <div className="s-d w-80 flex flex-col gap-2">
            <div
              className="s-bar h-1.5 rounded overflow-hidden"
              style={{ background: "rgba(26, 23, 20, 0.1)" }}
            >
              <i />
            </div>
          </div>

          <button
            type="button"
            onClick={() => setShowSplash(false)}
            className="s-e cta inline-flex items-center gap-3 min-h-[68px] px-9 rounded-2xl bg-[#C9442C] text-white text-[19px] font-bold cursor-pointer"
          >
            Enter Imdaad Engine
            <ArrowRight className="w-5 h-5" />
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      data-theme={theme}
      style={{
        position: "relative",
        overflow: "hidden",
        isolation: "isolate",
        minHeight: "100vh",
        background: "linear-gradient(180deg, #FFFFFF 0%, #EAF3FC 55%, #D3E5F8 100%)",
      }}
    >
      <AmbientBlobs />
      {themeToggleBtn}

      {/* Top Navigation */}
      <header className="max-w-[1260px] mx-auto flex flex-wrap items-center justify-between gap-4 px-6 sm:px-12 py-6">
        <button
          type="button"
          onClick={() => setShowSplash(true)}
          className="inline-flex items-center gap-2.5 text-left cursor-pointer bg-transparent border-0 p-0"
        >
          <BrandLogo size={34} uid="lgh" />
          <span className="font-display text-[22px] font-bold tracking-[-0.02em] rd-ink">
            Imdaad{" "}
            <span style={{ fontWeight: 500, color: "#C9442C" }}>Engine</span>
          </span>
        </button>

        {/* 4-Step Flow Indicator */}
        <nav className="flex flex-wrap items-center gap-5">
          {steps.map((s) => (
            <span
              key={s.n}
              className="text-sm py-1.5"
              style={{
                fontWeight: s.active ? 700 : 500,
                color: s.active
                  ? theme === "dark"
                    ? "#F4F0EC"
                    : "#1A1714"
                  : theme === "dark"
                  ? "#D2CBC3"
                  : "#5F574E",
                borderBottom: `2px solid ${s.active ? "#C9442C" : "transparent"}`,
              }}
            >
              {s.n} {s.label}
            </span>
          ))}
        </nav>

        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={fetchDashboard}
            className="rd-card inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#1A1714]/15 bg-white text-xs font-semibold cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
        </div>
      </header>

      <main className="max-w-[1260px] mx-auto px-6 sm:px-12 pb-20 space-y-6">
        {backendErr && (
          <div className="rd-err p-4 rounded-2xl bg-[#FBE3DD] border border-[#C9442C]/30 text-[#A8321F] text-sm font-medium">
            {backendErr}
          </div>
        )}
        {actionErr && (
          <div className="rd-err p-4 rounded-2xl bg-[#FBE3DD] border border-[#C9442C]/30 text-[#A8321F] text-sm font-medium">
            {actionErr}
          </div>
        )}

        {/* SCREEN 2 · READING / LOADING */}
        {loadingLabel && (
          <div className="max-w-[880px] mx-auto space-y-4 pt-2">
            <div className="rd-card bg-white border border-[#1A1714]/8 rounded-[20px] p-9 space-y-5">
              <div className="flex items-center gap-4">
                <svg
                  className="spin shrink-0"
                  width="34"
                  height="34"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.6"
                  strokeLinecap="round"
                  aria-hidden="true"
                >
                  <path d="M21 12a9 9 0 1 1-6.2-8.55" />
                </svg>
                <h1 className="font-display text-3xl sm:text-[40px] leading-tight font-bold tracking-tight m-0">
                  {loadingLabel}
                </h1>
              </div>

              <div className="space-y-2">
                <div className="h-3 rounded-full bg-[#D5E2F1] overflow-hidden">
                  <div
                    className="h-full rounded-full transition-all duration-300"
                    style={{
                      width: `${Math.min(95, Math.round((loadingTick / 24) * 100))}%`,
                      background: "#C9442C",
                    }}
                  />
                </div>
                <div className="flex justify-between text-sm rd-muted text-[#5F574E]">
                  <span>
                    {Math.min(95, Math.round((loadingTick / 24) * 100))}% complete
                  </span>
                  <span>Running AI reader + rule validation...</span>
                </div>
              </div>

              <div className="flex flex-col">
                {[
                  { label: "Messages loaded", tag: "", done: true },
                  {
                    label: "Reading the facts",
                    tag: "AI model",
                    done: loadingTick > 12,
                    now: loadingTick <= 12,
                  },
                  {
                    label: "Planning six areas",
                    tag: "Code",
                    done: loadingTick > 18,
                    now: loadingTick > 12 && loadingTick <= 18,
                  },
                  {
                    label: "Checking every rule",
                    tag: "Code",
                    done: false,
                    now: loadingTick > 18,
                  },
                ].map((p, idx) => (
                  <div
                    key={idx}
                    className="flex items-center gap-3.5 py-3.5 border-t border-[#1A1714]/8"
                  >
                    <span
                      className="w-6 h-6 rounded-full text-xs font-bold flex items-center justify-center shrink-0"
                      style={{
                        background: p.done
                          ? "#1F8A5B"
                          : p.now
                          ? "#C9442C"
                          : "transparent",
                        color:
                          p.done || p.now
                            ? "#FFFFFF"
                            : theme === "dark"
                            ? "#C8D3E3"
                            : "#5F574E",
                        border:
                          p.done || p.now
                            ? "1.5px solid transparent"
                            : "1.5px solid rgba(26,23,20,.25)",
                      }}
                    >
                      {p.done ? "✓" : p.now ? "●" : ""}
                    </span>
                    <span className="text-base font-medium flex-1">{p.label}</span>
                    <span className="text-sm rd-muted text-[#5F574E]">{p.tag}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
              {[0, 1, 2].map((i) => (
                <div
                  key={i}
                  className="rd-card bg-white border border-[#1A1714]/6 rounded-2xl p-5 space-y-3"
                >
                  <div className="sk h-3.5 w-2/5" />
                  <div className="sk h-8 w-3/4" />
                </div>
              ))}
            </div>
          </div>
        )}

        {/* SCREEN 1 · START / EMPTY STATE (with animated 3D hero scene) */}
        {!plan && !loadingLabel && (
          <div className="max-w-[1180px] mx-auto pt-4 space-y-16">
            <div className="flex flex-wrap items-center gap-8 justify-between">
              <div className="flex-1 min-w-[320px] max-w-[640px] space-y-7">
                <h1 className="font-display text-4xl sm:text-[52px] font-bold leading-[1.06] tracking-[-0.035em] m-0">
                  Turn flood messages into a 5-day plan for shelter, food, transport, medicine and volunteers.
                </h1>

                <div className="flex flex-wrap items-center gap-5">
                  <button
                    type="button"
                    onClick={() => runFile("data/sample_pack.txt")}
                    className="cta inline-flex items-center gap-3 min-h-[68px] px-9 rounded-2xl bg-[#C9442C] text-white text-[19px] font-bold cursor-pointer"
                  >
                    Load the 12 sample messages
                    <ArrowRight className="w-5 h-5" />
                  </button>

                  <button
                    type="button"
                    onClick={openTour}
                    className="rd-card rd-accent-ink inline-flex items-center gap-3 min-h-[68px] px-7 rounded-2xl border-2 border-[#C9442C] bg-white/70 text-[#B23A26] text-[18px] font-bold cursor-pointer"
                  >
                    <span className="w-[34px] h-[34px] rounded-full bg-[#C9442C] text-white flex items-center justify-center shrink-0">
                      <Play className="w-4 h-4 fill-current ml-0.5" />
                    </span>
                    Watch how it works (30 sec)
                  </button>

                  <div className="rd-card flex flex-wrap items-center gap-2 bg-white border border-[#1A1714]/12 rounded-xl px-3 py-2">
                    <input
                      type="text"
                      value={filePath}
                      onChange={(e) => setFilePath(e.target.value)}
                      placeholder="data/unseen_pack.txt"
                      className="text-sm bg-transparent focus:outline-none w-48 font-mono-code"
                    />
                    <button
                      type="button"
                      onClick={() => runFile(filePath)}
                      className="rd-btn-dark px-3 py-1.5 rounded-lg bg-[#1A1714] text-white text-xs font-semibold cursor-pointer"
                    >
                      or use my own file
                    </button>
                  </div>
                </div>

                {modelOptions.length > 0 && (
                  <div className="flex items-center gap-2 text-xs rd-muted text-[#5E564E]">
                    <span className="font-semibold">Model:</span>
                    <select
                      aria-label="Model selector"
                      value={selectedModelKey}
                      onChange={(e) => setSelectedModelKey(e.target.value)}
                      className="rd-card px-3 py-1.5 rounded-xl bg-white border border-[#1A1714]/15 text-xs font-semibold cursor-pointer"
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
                  </div>
                )}
              </div>

              {/* Animated Isometric Hero Scene */}
              <div className="relative flex-1 min-w-[340px] max-w-[520px]">
                <div className="hscene">
                  <svg
                    viewBox="0 0 500 420"
                    width="100%"
                    className="block max-w-[520px]"
                    aria-hidden="true"
                  >
                    <defs>
                      <filter id="sh" x="-20%" y="-20%" width="140%" height="140%">
                        <feGaussianBlur stdDeviation="9" />
                      </filter>
                    </defs>
                    <ellipse cx="250" cy="330" rx="200" ry="40" fill="#1A1714" opacity=".14" filter="url(#sh)" />
                    <polygon points="-13.3,244.0 250.0,396.0 250.0,410.0 -13.3,258.0" fill="#C9BDB0" />
                    <polygon points="250.0,396.0 513.3,244.0 513.3,258.0 250.0,410.0" fill="#B5A89B" />
                    <polygon points="250.0,92.0 513.3,244.0 250.0,396.0 -13.3,244.0" fill="#EFE7DD" />
                    <polygon points="128.2,162.3 391.5,314.3 348.7,339.0 85.5,187.0" fill="#3FB8C9" />
                    <polygon points="118.4,168.0 381.6,320.0 375.1,323.8 111.8,171.8" fill="#8FE6DA" className="rv1" />
                    <polygon points="98.6,179.4 361.9,331.4 356.0,334.8 92.7,182.8" fill="#8FE6DA" className="rv2" />
                    <polygon points="358.6,154.7 378.3,166.1 256.6,236.4 236.8,225.0" fill="#8A8F9A" />
                    <polygon points="194.1,249.7 213.8,261.1 115.1,318.1 95.3,306.7" fill="#8A8F9A" />
                    <line x1="246.7" y1="230.7" x2="203.9" y2="255.4" stroke="#F2B84B" strokeWidth="4" strokeDasharray="6 5" strokeLinecap="round" className="br" />
                    <polygon points="243.4,76.4 305.9,112.5 243.4,148.6 180.9,112.5" fill="#9CC1FF" />
                    <polygon points="180.9,112.5 243.4,148.6 243.4,194.6 180.9,158.5" fill="#5C86D6" />
                    <polygon points="243.4,148.6 305.9,112.5 305.9,158.5 243.4,194.6" fill="#456FBF" />
                    <polygon points="388.2,138.2 457.3,178.1 388.2,218.0 319.1,178.1" fill="#9CC1FF" />
                    <polygon points="319.1,178.1 388.2,218.0 388.2,282.0 319.1,242.1" fill="#5C86D6" />
                    <polygon points="388.2,218.0 457.3,178.1 457.3,242.1 388.2,282.0" fill="#456FBF" />
                    <polygon points="72.3,191.6 118.4,218.2 72.3,244.8 26.2,218.2" fill="#F7C9BE" />
                    <polygon points="26.2,218.2 72.3,244.8 72.3,266.8 26.2,240.2" fill="#E58A76" />
                    <polygon points="72.3,244.8 118.4,218.2 118.4,240.2 72.3,266.8" fill="#CF6F5A" />
                    <polygon points="210.5,251.8 269.7,286.0 210.5,320.2 151.3,286.0" fill="#9CC1FF" />
                    <polygon points="151.3,286.0 210.5,320.2 210.5,354.2 151.3,320.0" fill="#5C86D6" />
                    <polygon points="210.5,320.2 269.7,286.0 269.7,320.0 210.5,354.2" fill="#456FBF" />
                    <g className="truck">
                      <polygon points="350.4,151.3 366.8,160.9 337.2,177.9 320.8,168.4" fill="#FFFFFF" />
                      <polygon points="320.8,168.4 337.2,177.9 337.2,187.9 320.8,178.4" fill="#E5553D" />
                      <polygon points="337.2,177.9 366.8,160.9 366.8,170.9 337.2,187.9" fill="#C9442C" />
                    </g>
                  </svg>
                </div>
                <div
                  style={{ position: "absolute", left: "62%", top: "51%", transform: "translate(-50%,0)", background: "#243049", color: "#fff" }}
                  className="rounded-[10px] px-3 py-1 text-[13px] font-bold whitespace-nowrap text-center"
                >
                  Bridge Cutoff
                  <div className="text-xs font-semibold text-[#F2B84B]">trucks stop here</div>
                </div>
                <div
                  style={{ position: "absolute", left: "55%", top: "82%", transform: "translate(-50%,0)", background: "#243049", color: "#fff" }}
                  className="rounded-[10px] px-3 py-1 text-[13px] font-bold whitespace-nowrap text-center"
                >
                  Remote Camp
                  <div className="text-xs font-semibold text-[#F2B84B]">4x4 pickup only</div>
                </div>
                <div className="hmsg" style={{ left: "62%", top: "2%", animationDelay: "0s", "--mx": "-60px", "--my": "120px" }}>✉ Supplier rate</div>
                <div className="hmsg" style={{ left: "4%", top: "10%", animationDelay: "1.6s", "--mx": "60px", "--my": "110px" }}>✉ Family counts</div>
                <div className="hmsg" style={{ left: "70%", top: "24%", animationDelay: "3.2s", "--mx": "-90px", "--my": "90px" }}>✉ Road closed</div>
                <div className="hmsg" style={{ left: "0%", top: "38%", animationDelay: "4.6s", "--mx": "70px", "--my": "60px" }}>✉ Doctor window</div>
              </div>
            </div>

            <div className="space-y-6">
              <h2 className="font-display text-3xl font-bold tracking-tight m-0">
                A model reads. Code plans. Twelve rules check.
              </h2>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {[
                  {
                    n: "1",
                    verb: "Read",
                    head: "A model reads your messages",
                  },
                  {
                    n: "2",
                    verb: "Plan",
                    head: "Code works out every number",
                  },
                  {
                    n: "3",
                    verb: "Check",
                    head: "Twelve rules test the plan",
                  },
                ].map((c) => (
                  <div
                    key={c.n}
                    className="rd-card bg-white border border-[#1A1714]/8 rounded-2xl p-6 flex flex-col gap-2.5"
                  >
                    <span className="rd-accent-ink text-[15px] font-bold text-[#B23A26]">
                      {c.n} · {c.verb}
                    </span>
                    <span className="font-display text-2xl font-bold leading-snug">
                      {c.head}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {/* 4-Step Animated Guided Tour Modal */}
            {tourStep > 0 && (() => {
              const TOUR_STEPS = [
                [
                  "You add the messages",
                  "Paste or load the flood messages, in English or Roman Urdu. There is nothing else to set up.",
                  "Next: a model reads them.",
                ],
                [
                  "A model reads them",
                  "One model call turns the text into facts: prices, families, closed roads, doctor hours. It does no maths.",
                  "Next: code builds the plan.",
                ],
                [
                  "Code builds the plan",
                  "Code works out every number for shelter, food, transport, medicine and shifts. Open any row to see which message it came from.",
                  "Next: twelve rules check it.",
                ],
                [
                  "Rules catch bad messages",
                  "Every message and the plan are checked against twelve rules. A bad one is stopped, the rule is named, and the plan stays as it was.",
                  "Next: load the sample and watch it happen.",
                ],
              ];
              const stp = TOUR_STEPS[Math.max(0, tourStep - 1)];
              return (
                <div
                  className="fixed inset-0 z-[100] flex items-center justify-center p-6"
                  style={{
                    background: "rgba(10, 20, 36, 0.55)",
                    backdropFilter: "blur(6px)",
                    WebkitBackdropFilter: "blur(6px)",
                  }}
                >
                  <div
                    className="t-card w-[min(820px,100%)] bg-white rounded-3xl px-9 py-7 flex flex-col gap-4"
                    role="dialog"
                    aria-label="Quick tour"
                    style={{ boxShadow: "0 30px 80px rgba(10, 20, 36, 0.35)" }}
                  >
                    <div className="flex justify-between items-center">
                      <span className="rd-accent-ink text-[15px] font-bold text-[#B23A26]">
                        Step {tourStep} of 4
                      </span>
                      <button
                        type="button"
                        onClick={closeTour}
                        className="rd-muted border-0 bg-transparent text-[15px] font-semibold text-[#5E564E] underline min-h-[44px] cursor-pointer"
                      >
                        Skip tour
                      </button>
                    </div>

                    <div className="t-stage min-h-[210px] rounded-2xl bg-[#F1F6FC] px-6 py-5 flex flex-col justify-center gap-3 overflow-hidden">
                      {tourStep === 1 && (
                        <>
                          <div className="t-chip" style={{ animationDelay: "0s" }}>
                            ✉ District Relief Office: 3 camps, 96 families
                          </div>
                          <div className="t-chip" style={{ animationDelay: "0.35s" }}>
                            ✉ Ration supplier: <i className="font-medium">rate 260 rupay per kg</i>
                          </div>
                          <div className="t-chip" style={{ animationDelay: "0.7s" }}>
                            ✉ Village contact: 112 families aa gaye
                          </div>
                          <div className="t-chip" style={{ animationDelay: "1.05s" }}>
                            ✉ Driver: Dhok Bridge band hai
                          </div>
                        </>
                      )}

                      {tourStep === 2 && (
                        <>
                          <div className="t-chip" style={{ animationDelay: "0s" }}>
                            ✉ Rate <span className="t-hi">Rs 260 per kg</span>
                          </div>
                          <div className="t-chip" style={{ animationDelay: "0.5s" }}>
                            ✉ Aa gaye: <span className="t-hi">112 families</span>
                          </div>
                          <div className="t-chip" style={{ animationDelay: "1s" }}>
                            ✉ <span className="t-hi">Dhok Bridge band</span> hai
                          </div>
                          <div className="t-chip" style={{ animationDelay: "1.5s" }}>
                            ✉ Doctor <span className="t-hi">6 pm</span> tak
                          </div>
                        </>
                      )}

                      {tourStep === 3 && (
                        <>
                          {[
                            ["Shelter", "93%", "0.00s", "560 of 600"],
                            ["Food", "48%", "0.18s", "Rs 436,800"],
                            ["Transport", "31%", "0.36s", "Rs 140,000"],
                            ["Medical", "65%", "0.54s", "Rs 196,000"],
                            ["Shifts", "80%", "0.72s", "24 volunteers"],
                          ].map(([lbl, w, delay, val]) => (
                            <div
                              key={lbl}
                              className="grid items-center gap-3 text-[15px]"
                              style={{ gridTemplateColumns: "96px 1fr 120px" }}
                            >
                              <span className="rd-muted font-semibold text-[#5E564E]">{lbl}</span>
                              <div className="t-track rounded-[7px] overflow-hidden bg-[#1A1714]/[0.08]">
                                <div className="t-bar" style={{ "--w": w, animationDelay: delay }} />
                              </div>
                              <span className="mono font-semibold text-sm">{val}</span>
                            </div>
                          ))}
                        </>
                      )}

                      {tourStep === 4 && (
                        <>
                          <div
                            className="grid gap-2 mb-1.5"
                            style={{ gridTemplateColumns: "repeat(6, 26px)" }}
                          >
                            {Array.from({ length: 12 }, (_, idx) => (
                              <div
                                key={idx}
                                className="t-sq"
                                style={{ animationDelay: `${(idx * 0.12).toFixed(2)}s` }}
                              >
                                ✓
                              </div>
                            ))}
                          </div>
                          <div className="t-rej relative flex items-center px-3.5 py-3 pr-[150px] rounded-xl bg-white border border-[#1A1714]/12 text-[15px] font-semibold text-[#1A1714]">
                            ✉ Driver: 10,080 kg in 1 truck
                            <span className="t-stamp">REJECTED</span>
                          </div>
                          <div className="mono rd-muted text-[13px] text-[#5E564E]">
                            R-04 · limit 1,000 kg · plan unchanged
                          </div>
                        </>
                      )}
                    </div>

                    <div className="flex flex-col gap-2">
                      <span className="font-display text-[30px] font-bold tracking-[-0.02em] leading-[1.15]">
                        {stp[0]}
                      </span>
                      <span className="rd-muted text-lg leading-relaxed text-[#5E564E]">
                        {stp[1]}
                      </span>
                      <span className="rd-ink text-base font-semibold text-[#1A1714]">
                        {stp[2]}
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-4">
                      <div className="flex gap-2">
                        {[1, 2, 3, 4].map((d) => (
                          <span
                            key={d}
                            className="t-dot"
                            style={{
                              background:
                                d === tourStep
                                  ? "#C9442C"
                                  : theme === "dark"
                                  ? "rgba(255,255,255,0.22)"
                                  : "rgba(26,23,20,0.2)",
                              width: d === tourStep ? 26 : 9,
                            }}
                          />
                        ))}
                      </div>
                      <div className="flex gap-3 items-center">
                        {tourStep > 1 && (
                          <button
                            type="button"
                            onClick={() => {
                              setTourAuto(false);
                              setTourStep((s) => Math.max(1, s - 1));
                            }}
                            className="rd-ink rd-outline-btn inline-flex items-center justify-center min-h-[52px] px-6 rounded-[14px] border-[1.5px] border-[#1A1714]/20 bg-transparent text-base font-semibold cursor-pointer"
                          >
                            Back
                          </button>
                        )}
                        {tourStep < 4 ? (
                          <button
                            type="button"
                            onClick={() => {
                              setTourAuto(false);
                              setTourStep((s) => Math.min(4, s + 1));
                            }}
                            className="cta min-h-[52px] px-7 rounded-[14px] border-0 bg-[#C9442C] text-white text-[17px] font-bold cursor-pointer"
                          >
                            Next
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              closeTour();
                              runFile("data/sample_pack.txt");
                            }}
                            className="cta inline-flex items-center min-h-[52px] px-7 rounded-[14px] border-0 bg-[#C9442C] text-white text-[17px] font-bold cursor-pointer"
                          >
                            Load the sample messages
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })()}
          </div>
        )}

        {/* SCREEN 3 & 4 · ACTIVE PLAN & 3D BOARD */}
        {plan && !loadingLabel && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-5">
              <h1 className="font-display text-3xl sm:text-[42px] font-bold leading-[1.08] tracking-[-0.03em] max-w-[740px] m-0">
                Relief plan for {plan.date_range || `${plan.operation_days} days`}:{" "}
                {plan.summary?.resolved_families ?? 0} families across{" "}
                {plan.areas?.shelter?.details?.length ?? 0} camps
              </h1>
              <button
                type="button"
                onClick={() => setTab(tab === "board" ? "plan" : "board")}
                className="cta inline-flex items-center gap-3 min-h-[64px] px-8 rounded-2xl bg-[#C9442C] text-white text-lg font-bold cursor-pointer"
              >
                {tab === "board" ? (
                  <>
                    <ArrowLeft className="w-5 h-5" />
                    Back to plan
                  </>
                ) : (
                  <>
                    Open the board and test a bad message
                    <ArrowRight className="w-5 h-5" />
                  </>
                )}
              </button>
            </div>

            {/* File Runner + Model Selector Bar */}
            <div className="rd-card bg-white border border-[#1A1714]/8 rounded-2xl p-3 flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold rd-muted text-[#5F574E] px-2">
                Run file:
              </span>
              <input
                type="text"
                value={filePath}
                onChange={(e) => setFilePath(e.target.value)}
                className="rd-soft flex-1 min-w-48 px-3 py-1.5 rounded-xl bg-[#F1F6FC] border border-[#1A1714]/10 text-sm font-mono-code focus:outline-none"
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
                  className="chip cursor-pointer border-0"
                >
                  {lbl}
                </button>
              ))}
              {modelOptions.length > 0 && (
                <select
                  aria-label="Model selector"
                  value={selectedModelKey}
                  onChange={(e) => setSelectedModelKey(e.target.value)}
                  className="rd-soft px-3 py-1.5 rounded-xl bg-[#F1F6FC] border border-[#1A1714]/15 text-xs font-semibold cursor-pointer"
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
              <button
                type="button"
                onClick={() => runFile(filePath)}
                disabled={!!loadingLabel}
                className="rd-btn-dark inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl bg-[#1A1714] text-white text-xs font-bold cursor-pointer"
              >
                <Play className="w-3.5 h-3.5" />
                Run Pipeline
              </button>
            </div>

            {/* Main Segmented Tabs */}
            <div className="rd-tabs inline-flex flex-wrap gap-1 bg-[#1A1714]/[0.07] p-1.5 rounded-2xl">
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
                    className={`min-h-[48px] px-[22px] rounded-xl text-base font-semibold cursor-pointer border-0 ${
                      on ? "rd-tab-active" : "rd-muted"
                    }`}
                    style={{
                      background: on ? "#FFFFFF" : "transparent",
                      color: on
                        ? theme === "dark"
                          ? "#F4F0EC"
                          : "#1A1714"
                        : theme === "dark"
                        ? "#C8D3E3"
                        : "#5F574E",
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
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                  {[
                    {
                      k: "Families",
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
                      className="rd-card bg-white border border-[#1A1714]/8 rounded-2xl p-5 flex flex-col gap-2"
                    >
                      <span className="rd-muted text-[15px] font-semibold text-[#5F574E]">
                        {h.k}
                      </span>
                      <span className="mono text-[30px] font-semibold tracking-tight">
                        {h.v}
                      </span>
                      <span className="rd-muted text-sm leading-snug text-[#5F574E]">
                        {h.why}
                      </span>
                    </div>
                  ))}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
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
                        className="rd-card text-left bg-white rounded-2xl p-[26px] flex flex-col gap-3.5 cursor-pointer"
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
                          <span className="text-[17px] font-bold flex items-center gap-2">
                            <span
                              className="w-2.5 h-2.5 rounded-full"
                              style={{ background: meta.tint }}
                            />
                            {meta.label}
                          </span>
                          <span
                            className="text-xs font-bold px-2.5 py-0.5 rounded-full"
                            style={{ background: st.bg, color: st.ink }}
                          >
                            {area.status}
                          </span>
                        </div>

                        <div className="mono text-[28px] font-semibold tracking-tight">
                          {firstMetric ? firstMetric.value : area.status}{" "}
                          <span className="text-xs font-normal rd-muted text-[#5F574E]">
                            {firstMetric?.unit}
                          </span>
                        </div>

                        <div className="flex flex-col">
                          {(area.key_metrics || []).slice(1, 4).map((m, idx) => (
                            <div
                              key={idx}
                              className="flex justify-between gap-2.5 py-3 border-t border-[#1A1714]/7 text-base"
                            >
                              <span className="rd-muted text-[#5F574E]">{m.label}</span>
                              <span className="mono font-medium text-right">
                                {m.value}
                              </span>
                            </div>
                          ))}
                        </div>

                        <div className="flex flex-wrap gap-1.5">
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

                {/* Selected Area Detailed Breakdown */}
                {activeAreaPlan && (
                  <div className="rd-card bg-white border border-[#1A1714]/8 rounded-2xl p-6 space-y-5">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <h2 className="font-display text-2xl font-bold capitalize m-0">
                          {selectedArea} Breakdown
                        </h2>
                        <p className="rd-muted text-sm text-[#5E564E] mt-1 mb-0">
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
                        <table className="w-full border-collapse text-left text-sm">
                          <thead className="rd-soft bg-[#F1F6FC] rd-muted text-[#5F574E]">
                            <tr>
                              {detailCols.map((col) => (
                                <th
                                  key={col}
                                  className="px-3.5 py-3 font-semibold whitespace-nowrap"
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
                                className="border-t border-[#1A1714]/8"
                              >
                                {detailCols.map((col) => (
                                  <td key={col} className="px-3.5 py-3 align-top">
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
                      <div className="rd-soft bg-[#F1F6FC] rounded-xl p-4 space-y-2">
                        <div className="text-xs font-bold uppercase tracking-wider rd-muted text-[#5F574E]">
                          Constraints Checked
                        </div>
                        <ul className="space-y-1.5 text-sm">
                          {(activeAreaPlan.constraints_checked || []).map((c, i) => (
                            <li key={i} className="flex items-start gap-2">
                              <CheckCircle2 className="rd-green-ink w-4 h-4 text-[#17674A] shrink-0 mt-0.5" />
                              <span>{c}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                      <div className="rd-soft bg-[#F1F6FC] rounded-xl p-4 space-y-2">
                        <div className="text-xs font-bold uppercase tracking-wider rd-muted text-[#5F574E]">
                          Decisions &amp; Source Receipts
                        </div>
                        <ul className="space-y-2 text-sm">
                          {(activeAreaPlan.decisions || []).map((d, i) => (
                            <li key={i}>
                              <div className="font-semibold">{d.decision}</div>
                              <div className="text-xs rd-muted text-[#5F574E] mt-1">
                                Source: <span className="chip">{d.source_message}</span> ·{" "}
                                {d.rule}
                              </div>
                            </li>
                          ))}
                        </ul>
                      </div>
                    </div>
                  </div>
                )}

                {/* Warm Amber Priority Rule Banner */}
                {plan.priority_rule && (
                  <div className="rd-amber bg-[#FBF0D8] rounded-2xl p-6 space-y-2.5">
                    <h3 className="font-display text-2xl font-bold leading-snug m-0">
                      Priority rule: {plan.priority_rule.name}
                    </h3>
                    <p className="rd-amber-ink text-[17px] leading-relaxed text-[#5E4A22] max-w-[860px] m-0">
                      {plan.priority_rule.explanation}
                    </p>
                    {plan.priority_rule.shortfalls_detected?.length > 0 ? (
                      <div className="space-y-2 pt-2">
                        {plan.priority_rule.shortfalls_detected.map((sf, idx) => (
                          <div
                            key={idx}
                            className="rd-card bg-white/80 border border-[#8A5A0A]/20 rounded-xl p-3.5 text-sm"
                          >
                            <div className="rd-warn-ink font-bold text-[#8A5A0A] flex justify-between">
                              <span>
                                [{sf.area.toUpperCase()}] {sf.item}
                              </span>
                              <span>
                                Needed {Number(sf.needed).toLocaleString()} / Avail{" "}
                                {Number(sf.available).toLocaleString()}
                              </span>
                            </div>
                            <p className="mt-1 mb-0">{sf.action_taken}</p>
                            <p className="rd-muted text-xs text-[#5E564E] mt-1 mb-0">
                              Rule: {sf.rule} · Sources:{" "}
                              {(sf.source_messages || []).join(", ") || "—"}
                            </p>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="rd-green-ink text-sm font-semibold text-[#17674A]">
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
                <p className="rd-muted text-[15px] text-[#5E564E] m-0">
                  1 Pick a layer. 2 Click a camp. 3 Send a live message and watch a rule catch it.
                </p>

                <div className="rd-tabs inline-flex flex-wrap gap-1.5 bg-[#1A1714]/[0.07] p-1.5 rounded-2xl">
                  {["shelter", "food", "transport", "medical"].map((lk) => {
                    const on = boardLayer === lk;
                    return (
                      <button
                        key={lk}
                        type="button"
                        onClick={() => setBoardLayer(lk)}
                        className={`min-h-[44px] px-[18px] rounded-[10px] text-sm font-semibold capitalize cursor-pointer border-0 ${
                          on ? "rd-tab-active" : "rd-muted"
                        }`}
                        style={{
                          background: on ? "#FEFEFE" : "transparent",
                          color: on
                            ? theme === "dark"
                              ? "#F4F0EC"
                              : "#0F1720"
                            : theme === "dark"
                            ? "#C8D3E3"
                            : "#5A6272",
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
                        <span className="text-sm text-[#A8B3C7]">
                          Tower height shows{" "}
                          <strong className="text-white font-semibold">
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
                            aria-label="Rotate view left"
                            onClick={() => setRot((r) => (r + 330) % 360)}
                            className="w-11 h-11 rounded-xl border border-[#2A3A55] bg-[#16233A] text-white flex items-center justify-center cursor-pointer"
                          >
                            <ChevronLeft className="w-[18px] h-[18px]" />
                          </button>
                          <button
                            type="button"
                            aria-label="Rotate view right"
                            onClick={() => setRot((r) => (r + 30) % 360)}
                            className="w-11 h-11 rounded-xl border border-[#2A3A55] bg-[#16233A] text-white flex items-center justify-center cursor-pointer"
                          >
                            <ChevronRight className="w-[18px] h-[18px]" />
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
                              className="text-xs font-bold leading-4"
                              style={{ color: t.ink }}
                            >
                              {t.name}
                            </div>
                            {t.val && (
                              <div
                                className="mono text-xs font-semibold leading-4"
                                style={{ color: t.vink }}
                              >
                                {t.val}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>

                      <div className="flex flex-wrap gap-4 px-2.5 pb-1.5 text-[13px] text-[#8FA0BA]">
                        <span>Dashed line = restricted road</span>
                        <span>Blue band = river</span>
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
                            className="rd-card text-left bg-white rounded-2xl p-4 flex flex-col gap-1.5 cursor-pointer"
                            style={{
                              border: `2px solid ${
                                on ? boardGeometry.layerMeta.hex : "transparent"
                              }`,
                            }}
                          >
                            <span className="rd-muted text-[15px] font-semibold text-[#4A5160]">
                              {c.camp_name}
                            </span>
                            <span className="rd-ink mono text-xl font-semibold text-[#0F1720]">
                              {boardGeometry.showVal(c)}
                            </span>
                            <span
                              className={c.isFar ? "text-sm rd-warn-ink" : "text-sm rd-muted"}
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
                    {selectedCamp && (
                      <div className="rd-card bg-white border border-[#1A1714]/8 rounded-2xl p-5">
                        <div className="flex items-center justify-between mb-1.5">
                          <span
                            className="text-[15px] font-semibold"
                            style={{
                              color:
                                theme === "dark"
                                  ? `rgb(${boardGeometry.layerMeta.rgb.join(",")})`
                                  : boardGeometry.layerMeta.hex,
                            }}
                          >
                            {boardGeometry.layerMeta.label}
                          </span>
                          <span className="chip">{selectedCamp.camp_name}</span>
                        </div>
                        <div className="mono text-[32px] font-semibold tracking-tight my-2">
                          {boardGeometry.showVal(selectedCamp)}
                        </div>
                        <div className="divide-y divide-[#EEF0F4] text-[15px]">
                          <div className="flex justify-between py-3">
                            <span className="rd-muted text-[#5A6272]">Capacity</span>
                            <span className="mono font-medium">
                              {selectedCamp.capacity}
                            </span>
                          </div>
                          <div className="flex justify-between py-3">
                            <span className="rd-muted text-[#5A6272]">Assigned</span>
                            <span className="mono font-medium">
                              {selectedCamp.assigned_people}
                            </span>
                          </div>
                          <div className="flex justify-between py-3">
                            <span className="rd-muted text-[#5A6272]">
                              Women &amp; children
                            </span>
                            <span className="mono font-medium">
                              {selectedCamp.women_children_reserved}
                            </span>
                          </div>
                          <div className="flex justify-between py-3 gap-3">
                            <span className="rd-muted text-[#5A6272]">Access</span>
                            <span className="mono font-medium text-right">
                              {selectedCamp.access_notes || "All vehicles"}
                            </span>
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Test a bad message card */}
                    <div className="rd-card bg-white border border-[#1A1714]/8 rounded-2xl p-5 space-y-3">
                      <div className="text-[17px] font-bold">
                        Test a bad or live message
                      </div>
                      <textarea
                        rows={3}
                        value={liveMsgText}
                        onChange={(e) => setLiveMsgText(e.target.value)}
                        className="rd-soft w-full rounded-xl bg-[#F1F6FC] border border-[#1A1714]/10 p-2.5 text-sm focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => runLiveText()}
                        disabled={!!loadingLabel}
                        className="cta w-full min-h-[56px] rounded-[14px] bg-[#C9442C] text-white text-base font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
                      >
                        <Send className="w-4 h-4" />
                        Send live message
                      </button>
                      <button
                        type="button"
                        onClick={() => runFile("data/practice_wrong.txt")}
                        disabled={!!loadingLabel}
                        className="rd-ink rd-outline-btn w-full py-2.5 rounded-xl border-[1.5px] border-[#1A1714]/20 bg-transparent text-xs font-semibold cursor-pointer"
                      >
                        Run data/practice_wrong.txt
                      </button>

                      {latestRejected && (
                        <div className="bg-[#14090A] rounded-[14px] p-4 mono text-[13px] leading-relaxed text-[#E8E6E0]">
                          <div className="text-[#FF8A7A] font-semibold mb-1.5">
                            REJECT {latestRejected.message_id} · {latestRejected.sender}
                          </div>
                          <div className="text-[#8A8F9A] mb-1">
                            asked: "{latestRejected.raw_text}"
                          </div>
                          <div>{latestRejected.specific_reason}</div>
                          <div className="text-[#7EE0A8] mt-1">
                            plan · unchanged &amp; valid
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Twelve rules strip */}
                    <div className="rd-card bg-white border border-[#1A1714]/8 rounded-2xl p-5">
                      <div className="rd-muted text-[15px] font-semibold text-[#4A5160] mb-2.5">
                        Twelve rules, checked every run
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
                              className={flagged ? "chip chip-flagged" : "chip"}
                            >
                              {id} · {text.split("(")[0].slice(0, 20)}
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
                <div className="flex flex-wrap gap-4 text-[15px] rd-muted text-[#4F473F]">
                  {[
                    ["Used", "#1F8A5B"],
                    ["Replaced", "#C7861A"],
                    ["Not relevant", "#6B6359"],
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

                <div className="rd-card bg-white border border-[#1A1714]/8 rounded-2xl overflow-x-auto">
                  <table className="w-full border-collapse text-left min-w-[680px]">
                    <thead>
                      <tr className="text-sm font-semibold rd-muted text-[#5F574E]">
                        <th className="px-4 py-3">#</th>
                        <th className="px-4 py-3">From</th>
                        <th className="px-4 py-3">Outcome</th>
                        <th className="px-4 py-3">Message</th>
                        <th className="px-4 py-3">What happened to it</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(plan.flagged_messages || []).map((m) => {
                        const st = STATUS_STYLE[m.status] || STATUS_STYLE.IRRELEVANT;
                        return (
                          <tr
                            key={m.message_id}
                            className="border-t border-[#1A1714]/8 text-base"
                          >
                            <td className="px-4 py-3 mono text-xs rd-muted text-[#5F574E]">
                              {m.message_id}
                            </td>
                            <td className="px-4 py-3 font-medium">
                              {m.sender}
                              {m.date ? (
                                <div className="text-xs rd-muted text-[#5F574E]">
                                  {m.date}
                                </div>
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
                            <td className="px-4 py-3 text-sm rd-muted text-[#5E564E] italic">
                              "{m.raw_text}"
                            </td>
                            <td className="px-4 py-3 text-sm leading-relaxed">
                              {m.specific_reason}
                            </td>
                          </tr>
                        );
                      })}
                      {!plan.flagged_messages?.length && (
                        <tr>
                          <td
                            colSpan={5}
                            className="px-4 py-8 text-center text-sm rd-muted text-[#5F574E]"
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
                  <table className="w-full border-collapse text-left min-w-[760px]">
                    <thead>
                      <tr className="text-xs text-[#A39A90]">
                        <th className="px-4 py-3">Call</th>
                        <th className="px-4 py-3">Model</th>
                        <th className="px-4 py-3">Area</th>
                        <th className="px-4 py-3">What went in, what came out</th>
                        <th className="px-4 py-3 text-right">
                          In / out / total tokens
                        </th>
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
                            <td className="px-4 py-3 mono">
                              #{c.call_number}
                              <div className="text-[11px] text-[#A39A90] mt-0.5">
                                {c.phase}
                              </div>
                            </td>
                            <td className="px-4 py-3 mono">
                              {c.model}
                              <div className="mt-1">
                                <span
                                  className="mono text-[10px] font-bold px-2 py-0.5 rounded-full"
                                  style={{ background: st.bg, color: st.ink }}
                                >
                                  {c.status}
                                </span>
                              </div>
                            </td>
                            <td className="px-4 py-3">
                              <span className="mono text-xs font-semibold px-2.5 py-1 rounded-full bg-[#33406E] text-[#D6DEFF]">
                                {c.area}
                              </span>
                            </td>
                            <td className="px-4 py-3 text-sm text-[#D8D0C7]">
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedCalls((prev) => ({
                                    ...prev,
                                    [c.call_number]: !prev[c.call_number],
                                  }))
                                }
                                className="inline-flex items-center gap-1 text-[#D8D0C7] hover:text-white underline cursor-pointer bg-transparent border-0 p-0 text-xs"
                              >
                                <ChevronDown
                                  className={`w-3.5 h-3.5 transition ${
                                    open ? "rotate-180" : ""
                                  }`}
                                />
                                {open
                                  ? "Hide raw input & output"
                                  : "Inspect raw input & output"}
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
                            <td className="px-4 py-3 mono text-right whitespace-nowrap">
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
                            <td colSpan={4} className="px-4 py-2.5">
                              Initial Run ({trace.totals.initial_run.model_calls} call)
                            </td>
                            <td className="px-4 py-2.5 mono text-right">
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
                              <td colSpan={4} className="px-4 py-2">
                                Update #{u.update_index} ({u.source_file}) ·{" "}
                                {u.model_calls} call
                              </td>
                              <td className="px-4 py-2 mono text-right">
                                {u.input_tokens.toLocaleString()} /{" "}
                                {u.output_tokens.toLocaleString()} /{" "}
                                <strong>{u.total_tokens.toLocaleString()}</strong>
                              </td>
                            </tr>
                          ))}
                          <tr className="border-t border-[#4B443D] text-sm font-semibold text-white">
                            <td colSpan={4} className="px-4 py-3 text-[#A39A90]">
                              Grand total ({trace.totals.grand_total.model_calls} calls)
                            </td>
                            <td className="px-4 py-3 mono text-right text-[#7EE0A8]">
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

              </div>
            )}

            {/* TAB 5: HOW IT WORKS */}
            {tab === "how" && (
              <div className="space-y-4">
                <h2 className="font-display text-[26px] font-bold tracking-tight m-0">
                  The twelve rules
                </h2>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                  {RULES_PLAIN.map(([id, text]) => (
                    <div
                      key={id}
                      className="rd-card bg-white border border-[#1A1714]/8 rounded-xl px-4 py-3.5 flex items-center gap-3.5"
                    >
                      <span className="chip">{id}</span>
                      <span className="text-base font-medium">{text}</span>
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
