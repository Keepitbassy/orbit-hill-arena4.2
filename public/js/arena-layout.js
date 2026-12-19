// Only reserve side columns if the whole landscape arena and readable HUD both fit.
export function mobileArenaRails(width, height, safe, world) {
  if (height < 260 || width <= height || world.w <= 0 || world.h <= 0) return null;
  const top = safe.top + 2;
  const bottom = safe.bottom + 2;
  // Renderer.fitFixed also reserves 6px on each edge.
  const gameHeight = height - top - bottom - 12;
  const arenaWidth = gameHeight * world.w / world.h;
  const rail = Math.floor((width - arenaWidth) / 2) - 5;
  if (gameHeight <= 0 || rail - Math.max(safe.left, safe.right) - 6 < 88) return null;
  return { rail, insets: { top, bottom, left: 1, right: 1 } };
}
