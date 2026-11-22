const React = require('react');
const { View } = require('react-native');

const Icon = props => React.createElement(View, props);

module.exports = new Proxy(
  { __esModule: true },
  {
    get: (target, property) =>
      property === '__esModule' ? target[property] : Icon,
  },
);
