# Contributing

Thanks for your interest in improving the Omarchy Menu + Calculator!

## Development

```bash
git clone https://github.com/ml3m/omarchy-menu-calculator
cd omarchy-menu-calculator
node tests/calculator.test.js
qmllint Menu.qml
omarchy plugin validate .
```

## Adding a feature

1. Add or update tests in `tests/calculator.test.js`.
2. Keep `Calculator.js` dependency-free and runtime-portable: it must run
   in QML (no `Intl`, no Node APIs).
3. Update the feature list in `README.md` and, if the UI changed, refresh
   the screenshots in `assets/`.
