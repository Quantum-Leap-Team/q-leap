import React, { useEffect, useRef, useState } from "react";
import type { CompanyContextResponse, ScoredEventItem } from "../../types/api";

export interface GlobePoint {
  name: string;
  lat: number;
  lon: number;
  n: number;
  risk: number;
  partner?: boolean;
}

const PLACES: Array<[RegExp, string, number, number]> = [
  [/Кита|КНР|юан|Пекин|Шанха/i, "Китай", 35, 105],
  [/США|Америк|Вашингтон|ФРС|Трамп/i, "США", 39, -98],
  [/Европ|\bЕС\b|евро(?!вид)/i, "Европа", 50, 10],
  [/Герман/i, "Германия", 51, 10],
  [/Турци/i, "Турция", 39, 35],
  [/Инди/i, "Индия", 21, 78],
  [/Япони/i, "Япония", 36, 138],
  [/Британ|Лондон/i, "Великобритания", 54, -2],
  [/Казахстан/i, "Казахстан", 48, 67],
  [/Беларус|Белорус/i, "Беларусь", 53, 28],
  [/ОАЭ|Эмират|Дубай/i, "ОАЭ", 24, 54],
  [/Иран/i, "Иран", 32, 53],
  [/Венесуэл/i, "Венесуэла", 7, -66],
  [/Испани/i, "Испания", 40, -4],
  [/Франци/i, "Франция", 46, 2],
  [/Бразили/i, "Бразилия", -10, -55],
  [/Саудов/i, "Саудовская Аравия", 24, 45],
  [/Коре/i, "Корея", 36, 128],
  [/Вьетнам/i, "Вьетнам", 16, 107],
  [/Узбекистан/i, "Узбекистан", 41, 64],
  [/ОПЕК|нефт/i, "Ближний Восток", 26, 50],
];

const DEFAULT_HOME: [number, number] = [55.75, 37.6];
const REGION_HOME: Record<string, [number, number]> = {
  "Санкт-Петербург": [59.9, 30.3],
  "Приморский край": [43.1, 131.9],
  "Свердловская область": [56.8, 60.6],
  "Краснодарский край": [45, 39],
};

export function extractGlobePoints(
  items: ScoredEventItem[],
  ctx?: CompanyContextResponse | null
): GlobePoint[] {
  const pts = new Map<string, GlobePoint>();
  for (const x of items) {
    const t = `${x.event.title} ${x.event.summary || ""}`;
    for (const [re, name, lat, lon] of PLACES) {
      if (re.test(t)) {
        const p = pts.get(name) || { name, lat, lon, n: 0, risk: 0 };
        p.n++;
        if (x.impact === "risk" || x.impact === "mixed") p.risk++;
        pts.set(name, p);
        break;
      }
    }
  }
  for (const c of ctx?.company?.fts_countries || []) {
    const hit = PLACES.find(([re]) => re.test(c));
    if (hit && !pts.has(hit[1])) {
      pts.set(hit[1], {
        name: hit[1],
        lat: hit[2],
        lon: hit[3],
        n: 0,
        risk: 0,
        partner: true,
      });
    }
  }
  return Array.from(pts.values());
}

export function getDemoGlobePoints(): GlobePoint[] {
  return PLACES.slice(0, 9).map(([, name, lat, lon], i) => ({
    name,
    lat,
    lon,
    n: 1 + (i % 3),
    risk: i % 2,
  }));
}

export const GlobeCanvas: React.FC<{
  points: GlobePoint[];
  region?: string;
  size?: number;
  forceDark?: boolean;
}> = ({ points, region, size = 280, forceDark = false }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const home = (region && REGION_HOME[region]) || DEFAULT_HOME;
    const W = canvas.width;
    const H = canvas.height;
    const R = Math.min(W, H) / 2 - 10;
    const cx = W / 2;
    const cy = H / 2;
    const rad = Math.PI / 180;
    const tilt = 20 * rad;
    let rot = -home[1] * rad + 0.6;
    let rafId = 0;

    const proj = (lat: number, lon: number): [number, number, number] => {
      const la = lat * rad;
      const lo = lon * rad + rot;
      const x = Math.cos(la) * Math.sin(lo);
      const y0 = Math.sin(la);
      const z0 = Math.cos(la) * Math.cos(lo);
      const y = y0 * Math.cos(tilt) - z0 * Math.sin(tilt);
      const z = y0 * Math.sin(tilt) + z0 * Math.cos(tilt);
      return [cx + R * x, cy - R * y, z];
    };

    const reducedMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)"
    ).matches;

    const frame = () => {
      if (!canvas.isConnected) return;
      const isDark =
        forceDark ||
        document.documentElement.dataset.theme === "dark" ||
        (document.documentElement.dataset.theme !== "light" &&
          window.matchMedia("(prefers-color-scheme: dark)").matches);

      ctx.clearRect(0, 0, W, H);
      const g = ctx.createRadialGradient(
        cx - R * 0.3,
        cy - R * 0.4,
        R * 0.1,
        cx,
        cy,
        R
      );
      g.addColorStop(0, isDark ? "#232b38" : "#ffffff");
      g.addColorStop(1, isDark ? "#0f141c" : "#e8edf4");
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(cx, cy, R, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = isDark
        ? "rgba(255,255,255,0.08)"
        : "rgba(11,31,53,0.08)";
      ctx.lineWidth = 1;

      for (let lat = -60; lat <= 60; lat += 30) {
        ctx.beginPath();
        let on = false;
        for (let lon = -180; lon <= 180; lon += 4) {
          const [x, y, z] = proj(lat, lon);
          if (z > 0) {
            if (on) ctx.lineTo(x, y);
            else ctx.moveTo(x, y);
            on = true;
          } else {
            on = false;
          }
        }
        ctx.stroke();
      }

      for (let lon = -180; lon < 180; lon += 30) {
        ctx.beginPath();
        let on = false;
        for (let lat = -88; lat <= 88; lat += 4) {
          const [x, y, z] = proj(lat, lon);
          if (z > 0) {
            if (on) ctx.lineTo(x, y);
            else ctx.moveTo(x, y);
            on = true;
          } else {
            on = false;
          }
        }
        ctx.stroke();
      }

      const [hx, hy, hz] = proj(home[0], home[1]);

      for (const p of points) {
        const col = p.partner ? "#2F80ED" : p.risk ? "#EF3124" : "#F0A000";
        ctx.strokeStyle = col + "AA";
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        let on = false;
        for (let t = 0; t <= 1.0001; t += 0.04) {
          const lat = p.lat + (home[0] - p.lat) * t;
          const lon = p.lon + (home[1] - p.lon) * t;
          const [x, y, z] = proj(lat, lon);
          const lift = 1 + 0.18 * Math.sin(Math.PI * t);
          const X = cx + (x - cx) * lift;
          const Y = cy + (y - cy) * lift;
          if (z > -0.05) {
            if (on) ctx.lineTo(X, Y);
            else ctx.moveTo(X, Y);
            on = true;
          } else {
            on = false;
          }
        }
        ctx.stroke();

        const [x, y, z] = proj(p.lat, p.lon);
        if (z > 0) {
          ctx.fillStyle = col;
          ctx.beginPath();
          ctx.arc(x, y, 3.5 + Math.min(p.n, 5), 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = isDark ? "#E8ECF1" : "#0B1F35";
          ctx.font = "600 11px Inter, system-ui, sans-serif";
          ctx.fillText(p.name, x + 8, y - 6);
        }
      }

      if (hz > 0) {
        ctx.fillStyle = "#EF3124";
        ctx.beginPath();
        ctx.arc(hx, hy, 6, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 2;
        ctx.stroke();
      }

      if (!reducedMotion) {
        rot += 0.0025;
      }
      rafId = requestAnimationFrame(frame);
    };

    frame();
    return () => cancelAnimationFrame(rafId);
  }, [points, region, forceDark]);

  return (
    <canvas
      ref={canvasRef}
      width={size}
      height={size}
      className="globe-canvas"
      aria-label={`Страны, о которых события ленты: ${
        points.map((p) => p.name).join(", ") || "нет"
      }`}
    />
  );
};

export const SignalGlobeWidget: React.FC<{
  items: ScoredEventItem[];
  ctx?: CompanyContextResponse | null;
}> = ({ items, ctx }) => {
  const [infoOpen, setInfoOpen] = useState(false);
  const points = extractGlobePoints(items, ctx);

  return (
    <section className="w globe">
      <div className="w__head">
        <h3>Глобус сигналов</h3>
        <button
          className="info-btn"
          type="button"
          aria-expanded={infoOpen}
          aria-label="Что на глобусе"
          onClick={() => setInfoOpen(!infoOpen)}
        >
          i
        </button>
      </div>
      {infoOpen && (
        <div className="gauge__info">
          Страны, о которых идут события ленты, и страны ВЭД компании (данные
          ФТС). Дуги ведут к вашей компании; размер точки — число событий.
        </div>
      )}
      <div className="globe__center">
        <GlobeCanvas
          points={points}
          region={ctx?.company?.region}
          size={260}
        />
      </div>
      <div className="globe__legend small muted">
        <span>
          <i style={{ background: "#EF3124" }} />
          риск
        </span>
        <span>
          <i style={{ background: "#F0A000" }} />
          наблюдение
        </span>
        <span>
          <i style={{ background: "#2F80ED" }} />
          партнёры ВЭД
        </span>
      </div>
    </section>
  );
};
