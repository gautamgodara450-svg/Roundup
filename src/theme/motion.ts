/** Keep micro-interactions quick; navigation owns full-screen transitions. */
const Motion = {
  instant: 70,
  fast: 110,
  normal: 180,
  slow: 260,
  spring: {
    damping: 18,
    mass: 0.7,
    stiffness: 260,
  },
} as const;

export default Motion;
