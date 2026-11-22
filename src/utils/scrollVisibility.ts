export type ScrollVisibilityState = {
  anchorY: number;
  direction: -1 | 0 | 1;
  lastY: number;
  visible: boolean;
};

export const initialScrollVisibility: ScrollVisibilityState = {
  anchorY: 0,
  direction: 0,
  lastY: 0,
  visible: true,
};

/** Toggle a floating control only after sustained travel in one direction. */
export function nextScrollVisibility(
  state: ScrollVisibilityState,
  offsetY: number,
  travel = 24,
): ScrollVisibilityState {
  const nextY = Math.max(0, offsetY);
  if (nextY < 20) return { anchorY: nextY, direction: 0, lastY: nextY, visible: true };
  const delta = nextY - state.lastY;
  if (delta === 0) return state;
  const direction: -1 | 1 = delta > 0 ? 1 : -1;
  const anchorY = state.direction === direction ? state.anchorY : state.lastY;
  const travelled = Math.abs(nextY - anchorY);
  return {
    anchorY,
    direction,
    lastY: nextY,
    visible: travelled >= travel ? direction < 0 : state.visible,
  };
}
