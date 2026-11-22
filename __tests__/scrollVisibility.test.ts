import { initialScrollVisibility, nextScrollVisibility } from '../src/utils/scrollVisibility';

test('small scroll events accumulate before hiding or showing a floating control', () => {
  let state = initialScrollVisibility;
  for (let y = 0; y <= 48; y += 4) state = nextScrollVisibility(state, y);
  expect(state.visible).toBe(false);

  for (let y = 44; y >= 28; y -= 4) state = nextScrollVisibility(state, y);
  expect(state.visible).toBe(false);
  state = nextScrollVisibility(state, 20);
  expect(state.visible).toBe(true);
});

test('tiny reversals do not flicker the control and the top always reveals it', () => {
  let state = initialScrollVisibility;
  for (let y = 0; y <= 48; y += 4) state = nextScrollVisibility(state, y);
  state = nextScrollVisibility(state, 45);
  state = nextScrollVisibility(state, 48);
  expect(state.visible).toBe(false);
  state = nextScrollVisibility(state, 0);
  expect(state.visible).toBe(true);
});
