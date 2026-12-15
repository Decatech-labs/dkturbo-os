export type RepeatMode = 'off' | 'one' | 'all';

export function nextTrack(
  queue: readonly string[],
  current: string,
  direction: 1 | -1,
  repeat: RepeatMode,
  automatic = false,
): string | undefined {
  if (automatic && repeat === 'one' && queue.includes(current)) return current;
  const index = queue.indexOf(current);
  if (index < 0) return direction === 1 ? queue[0] : queue.at(-1);
  return (
    queue[index + direction] ??
    (repeat === 'all' ? queue[direction === 1 ? 0 : queue.length - 1] : undefined)
  );
}

export function shuffleTracks(queue: readonly string[], current: string, random = Math.random) {
  const rest = queue.filter((id) => id !== current);
  for (let i = rest.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [rest[i], rest[j]] = [rest[j]!, rest[i]!];
  }
  return queue.includes(current) ? [current, ...rest] : rest;
}
