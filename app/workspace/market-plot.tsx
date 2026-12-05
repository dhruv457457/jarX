"use client";

import {
  CategoryScale, Chart, Filler, LinearScale, LineController, LineElement, PointElement, Tooltip,
} from "chart.js";
import { useEffect, useRef } from "react";

Chart.register(CategoryScale, Filler, LinearScale, LineController, LineElement, PointElement, Tooltip);

type DailyClose = { label: string; close: number | null };

export default function MarketPlot({ points, index, onSelect, format, label }: {
  points: DailyClose[]; index: number; onSelect: (index: number) => void;
  format: (value: number) => string; label: string;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const chart = useRef<Chart<"line", (number | null)[], string> | null>(null);
  useEffect(() => {
    const context = canvas.current?.getContext("2d");
    if (!context) return;
    const instance = new Chart(context, {
      type: "line",
      data: {
        labels: points.map(point => point.label),
        datasets: [{
          data: points.map(point => point.close),
          borderColor: "#bc9eff", borderWidth: 1.8, pointRadius: 0, pointHoverRadius: 4,
          pointBackgroundColor: "#d6c7ff", tension: .14, spanGaps: false, fill: true,
          backgroundColor: swatch => {
            const area = swatch.chart.chartArea;
            if (!area) return "rgba(172,143,255,.16)";
            const gradient = context.createLinearGradient(0, area.top, 0, area.bottom);
            gradient.addColorStop(0, "rgba(177,149,255,.32)");
            gradient.addColorStop(1, "rgba(172,143,255,.015)");
            return gradient;
          },
        }],
      },
      options: {
        responsive: true, maintainAspectRatio: false, animation: false,
        interaction: { mode: "index", intersect: false },
        onHover: (_, items) => { if (items[0]) onSelect(items[0].index); },
        plugins: { tooltip: { displayColors: false, callbacks: { label: item => format(item.parsed.y ?? 0) } } },
        scales: {
          x: { ticks: { color: "#a19ba9", maxTicksLimit: 5, maxRotation: 0 }, grid: { display: false }, border: { display: false } },
          y: { position: "right", ticks: { color: "#a9a0b2", maxTicksLimit: 4, callback: value => format(Number(value)) },
            grid: { color: "#302b34" }, border: { display: false } },
        },
      },
    });
    chart.current = instance;
    return () => { instance.destroy(); chart.current = null; };
  }, [points, format, onSelect]);
  useEffect(() => {
    const instance = chart.current;
    if (!instance || points[index]?.close == null) return;
    instance.setActiveElements([{ datasetIndex: 0, index }]);
    instance.update("none");
  }, [index, points]);

  return <div className="desk-market-plot">
    <canvas ref={canvas} role="img" aria-label={label} tabIndex={0} onKeyDown={event => {
      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      const backwards = event.key === "ArrowLeft" || event.key === "End";
      const step = backwards ? -1 : 1;
      const start = event.key === "Home" ? 0 : event.key === "End" ? points.length - 1 : index + step;
      for (let next = start; next >= 0 && next < points.length; next += step) {
        if (points[next].close !== null) { onSelect(next); break; }
      }
    }} />
  </div>;
}
