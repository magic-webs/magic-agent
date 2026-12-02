"use client";

import { useState } from "react";
import { AnimatePresence, motion } from "motion/react";

export type StorageKind = "images" | "videos" | "documents" | "voice" | "catalogue";
export type StorageBand = { kind: StorageKind; bytes: number; files: number };
export type StorageMeterStyle = "Field" | "Bar";

const NAMES: Record<StorageKind, string> = {
  images: "Images",
  videos: "Videos",
  documents: "Documents",
  voice: "Voice",
  catalogue: "Catalogue",
};

const COLS = 20;
const ROWS = 10;
const DOTS = COLS * ROWS;
const DOT = 11;
const GAP = 3;
const OUTER = 6;
const INNER = 2;

const UNITS = ["B", "KB", "MB", "GB", "TB"];

export function formatBytes(bytes: number): string {
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < UNITS.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${unit === 0 ? value : value.toFixed(1)} ${UNITS[unit]}`;
}

function Roll({ text, up }: { text: string; up: boolean }) {
  const chars = text.split("");
  return (
    <span className="stg-roll" aria-hidden="true">
      {chars.map((c, i) => {
        // Keyed from the right, so a new leading digit leaves the others in place.
        const place = chars.length - 1 - i;
        if (!/[0-9]/.test(c)) {
          return (
            <span key={`s${place}${c}`} className="stg-sym">
              {c === " " ? " " : c}
            </span>
          );
        }
        return (
          <span key={`p${place}`} className="stg-wheel">
            <AnimatePresence initial={false} mode="popLayout">
              <motion.span
                key={c}
                className="stg-digit"
                initial={{ y: up ? "0.18em" : "-0.18em", opacity: 0, filter: "blur(2px)" }}
                animate={{ y: "0em", opacity: 1, filter: "blur(0px)" }}
                exit={{ opacity: 0, filter: "blur(2px)", transition: { duration: 0.16 } }}
                transition={{ duration: 0.5, ease: [0.34, 1.45, 0.64, 1], delay: i * 0.07 }}
              >
                {c}
              </motion.span>
            </AnimatePresence>
          </span>
        );
      })}
    </span>
  );
}

const corners = (first: boolean, last: boolean) => ({
  borderTopLeftRadius: first ? OUTER : INNER,
  borderBottomLeftRadius: first ? OUTER : INNER,
  borderTopRightRadius: last ? OUTER : INNER,
  borderBottomRightRadius: last ? OUTER : INNER,
});

export function StorageMeter({
  bands,
  capBytes,
  style = "Bar",
  colour = "Colour",
}: {
  bands: StorageBand[];
  capBytes: number;
  style?: StorageMeterStyle;
  colour?: "Colour" | "Mono";
}) {
  const [hot, setHot] = useState<StorageKind | null>(null);
  const order = [...bands].sort((a, b) => b.bytes - a.bytes);
  const filled = order.filter((band) => band.bytes > 0);
  const used = bands.reduce((sum, band) => sum + band.bytes, 0);
  const hotBand = hot ? bands.find((band) => band.kind === hot) : undefined;
  const target = hotBand ? hotBand.bytes : used;
  const share = capBytes > 0 ? Math.min(100, (used / capBytes) * 100) : 0;

  const [rolled, setRolled] = useState({ target, up: true });
  if (rolled.target !== target) setRolled({ target, up: target > rolled.target });

  const owners: (StorageKind | null)[] = [];
  for (const band of order) {
    const dots = band.bytes > 0 ? Math.max(1, Math.round((band.bytes / capBytes) * DOTS)) : 0;
    for (let j = 0; j < dots && owners.length < DOTS; j++) owners.push(band.kind);
  }
  while (owners.length < DOTS) owners.push(null);

  return (
    <div
      className="stg"
      data-hot={hot || undefined}
      data-mono={colour === "Mono" || undefined}
      data-style={style}
      onPointerLeave={() => setHot(null)}
    >
      <div className="stg-head">
        <span className="stg-title">Media</span>
        <span className="stg-share">{share < 1 && used > 0 ? "<1" : Math.round(share)}% used</span>
      </div>
      <div className="stg-figure" aria-live="polite">
        <span className="stg-num">
          <span className="stg-sr">{formatBytes(target)}</span>
          <Roll text={formatBytes(target)} up={rolled.up} />
        </span>
        <span className="stg-of">
          {hotBand
            ? `${NAMES[hotBand.kind]} · ${hotBand.files} ${hotBand.files === 1 ? "file" : "files"}`
            : `of ${formatBytes(capBytes)}`}
        </span>
      </div>
      {style === "Bar" ? (
        <div className="stg-bar" aria-hidden="true">
          {filled.map((band, n) => (
            <i
              key={band.kind}
              className="stg-seg"
              data-kind={band.kind}
              data-dim={(hot !== null && band.kind !== hot) || undefined}
              style={{ flexGrow: band.bytes, ...corners(n === 0, false) }}
              onPointerEnter={() => setHot(band.kind)}
            />
          ))}
          <i
            className="stg-seg stg-seg-room"
            style={{ flexGrow: Math.max(0, capBytes - used), ...corners(filled.length === 0, true) }}
            data-dim={hot !== null || undefined}
            onPointerEnter={() => setHot(null)}
          />
        </div>
      ) : (
        <div
          className="stg-grid"
          style={{
            // Fixed tracks: fractions land columns on sub-pixels and the squares round unevenly.
            gridTemplateRows: `repeat(${ROWS}, ${DOT}px)`,
            gridTemplateColumns: `repeat(${COLS}, ${DOT}px)`,
            gap: GAP,
          }}
          aria-hidden="true"
        >
          {owners.map((kind, i) => (
            <i
              key={i}
              className="stg-dot"
              data-kind={kind ?? undefined}
              data-dim={(hot !== null && kind !== hot) || undefined}
              onPointerEnter={() => setHot(kind)}
            />
          ))}
        </div>
      )}
      <div className="stg-chips">
        {order.map((band) => (
          <button
            key={band.kind}
            type="button"
            className="stg-chip"
            data-on={hot === band.kind || undefined}
            onPointerEnter={() => setHot(band.kind)}
            onFocus={() => setHot(band.kind)}
            onBlur={() => setHot(null)}
          >
            <i className="stg-swatch" data-kind={band.kind} />
            {NAMES[band.kind]}
          </button>
        ))}
      </div>
    </div>
  );
}
