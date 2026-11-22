/** Keep the same media selected when a carousel thumbnail moves. */
export function indexAfterMediaReorder(activeIndex: number, from: number, to: number): number {
  if (activeIndex === from) return to;
  if (from < activeIndex && to >= activeIndex) return activeIndex - 1;
  if (from > activeIndex && to <= activeIndex) return activeIndex + 1;
  return activeIndex;
}
