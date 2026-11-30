import { useState } from "react";
import { Detection } from "../types";

/** Image with detection boxes. Green - confident, amber - low confidence,
 *  grey dashed - removed by the user. */
export default function AnnotatedImage({ src, detections, selected, onSelect, labels }: {
  src: string; detections: Detection[]; selected?: number | null;
  onSelect?: (id: number) => void; labels: Record<number, string>;
}) {
  const [size, setSize] = useState<[number, number] | null>(null);
  return (
    <div className="relative inline-block max-w-full overflow-hidden rounded-lg bg-slate-100">
      <img src={src} alt="Recognised image" className="block max-h-[70vh] max-w-full"
           onLoad={(e) => setSize([e.currentTarget.naturalWidth, e.currentTarget.naturalHeight])} />
      {size && (
        <svg className="absolute inset-0 h-full w-full" viewBox={`0 0 ${size[0]} ${size[1]}`}
             preserveAspectRatio="none">
          {detections.map((d) => {
            const [x1, y1, x2, y2] = d.bbox;
            const color = d.removed ? "#94a3b8" : d.low_confidence ? "#f59e0b" : "#10b981";
            const fs = Math.max(12, size[0] / 55);
            const text = `${labels[d.id] ?? d.class_name} ${Math.round(d.confidence * 100)}%`;
            return (
              <g key={d.id} onClick={() => onSelect?.(d.id)} className="cursor-pointer">
                <rect x={x1} y={y1} width={x2 - x1} height={y2 - y1} fill="transparent" stroke={color}
                      strokeWidth={selected === d.id ? size[0] / 120 : size[0] / 300}
                      strokeDasharray={d.removed || d.low_confidence ? `${fs / 2} ${fs / 3}` : undefined} />
                <rect x={x1} y={Math.max(0, y1 - fs * 1.4)} width={text.length * fs * 0.58 + fs * 0.6}
                      height={fs * 1.4} fill={color} opacity={d.removed ? 0.6 : 0.95} />
                <text x={x1 + fs * 0.3} y={Math.max(0, y1 - fs * 1.4) + fs * 1.05} fontSize={fs}
                      fill="white" fontWeight="600">{text}</text>
              </g>
            );
          })}
        </svg>
      )}
    </div>
  );
}
