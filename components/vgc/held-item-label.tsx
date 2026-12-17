import itemIconIndex from "@/lib/pokemon-item-icon-index.json";

const itemIcons = itemIconIndex.items as Record<string, number>;

export function HeldItemIcon({ item, size = 16 }: { item?: string | null; size?: number }) {
  const id = (item ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const index = itemIcons[id];
  if (!Number.isInteger(index) || index <= 0) return null;

  // Showdown's existing item atlas is arranged in 16 columns of 24px tiles.
  // Scale both the tile and background offsets together for compact cards.
  return (
    <span
      aria-hidden="true"
      className="inline-block shrink-0 [image-rendering:pixelated]"
      style={{
        width: size,
        height: size,
        backgroundImage: "url(https://play.pokemonshowdown.com/sprites/itemicons-sheet.png?v1)",
        backgroundRepeat: "no-repeat",
        backgroundSize: `${16 * size}px auto`,
        backgroundPosition: `${-(index % 16) * size}px ${-Math.floor(index / 16) * size}px`,
      }}
    />
  );
}

export function HeldItemLabel({
  item,
  fallback = "—",
  prefix = "",
  truncate = false,
  size = 16,
}: {
  item?: string | null;
  fallback?: string;
  prefix?: string;
  truncate?: boolean;
  size?: number;
}) {
  const label = item?.trim() || fallback;
  return (
    <span className="inline-flex max-w-full min-w-0 items-center gap-1 align-middle" title={label}>
      <span className={truncate ? "min-w-0 truncate" : "min-w-0 [overflow-wrap:anywhere]"}>{prefix}{label}</span>
      <HeldItemIcon item={item} size={size} />
    </span>
  );
}
