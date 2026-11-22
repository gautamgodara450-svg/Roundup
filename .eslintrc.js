module.exports = {
  root: true,
  extends: '@react-native',
  rules: {
    // Dynamic React Native layout styles are used throughout the UI.
    'react-native/no-inline-styles': 'off',
  },
  overrides: [{
    files: ['scripts/*editorial*.cjs'],
    env: { node: true, es2022: true },
    parserOptions: { ecmaVersion: 2022, sourceType: 'script' },
  }, {
    files: ['functions/**/*.mjs'],
    env: { node: true, es2022: true },
    parserOptions: { ecmaVersion: 2022, sourceType: 'module' },
  }],
};
