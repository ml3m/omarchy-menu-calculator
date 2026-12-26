# Omarchy Menu + Calculator

![License: MIT](https://img.shields.io/badge/License-MIT-blue)
![Omarchy](https://img.shields.io/badge/Omarchy%204%2B-ebbcba?style=flat-square)
![Quickshell](https://img.shields.io/badge/Quickshell-6-ebbcba?style=flat-square)

A Raycast-style calculator built into the Super+Space Omarchy menu.  
Type an expression and the answer appears live as the first result row.  
Press **Enter** to copy the answer.

![Hero](assets/hero.png)

## Screenshots

| Basic math | Finance | Units | Currency |
| --- | --- | --- | --- |
| ![Basic math](assets/basic-math.png) | ![Finance](assets/finance.png) | ![Units](assets/units.png) | ![Currency](assets/currency.png) |

| Time zones | Dates | History | Search |
| --- | --- | --- | --- |
| ![Time zones](assets/time-zones.png) | ![Dates](assets/dates.png) | ![History](assets/history.png) | ![Search](assets/search.png) |

## Requirements

- Omarchy 4 or newer.
- Node.js 18 or newer, only for running the tests.

## Features

- **Live evaluation while typing** – arithmetic, natural language, units,
  currencies, dates, clocks, time zones, durations, and transfer time are
  evaluated as soon as the query is valid.
- **Raycast-style shortcuts** – `Enter` copies the answer, `Ctrl+Enter`
  chains it into the search bar, `Ctrl+Shift+Enter` swaps question and
  answer, `Ctrl+Alt+C` copies the plain value, and
  `Ctrl+Shift+Alt+C` copies `question = answer`.
- **Syntax highlighting** – numbers, operators, units, currency symbols,
  functions, and natural-language keywords are colored using the active
  theme.
- **Natural language** – `2 plus 3`, `half of 80`, `20% tip on $50`,
  `15% off 80`, `what percent of 80 is 20`, `2 power 10`, `5 squared`,
  `5 factorial`, `square root of 625`, etc.
- **Arithmetic and math functions** – `+ - * / % ^ **`, parentheses,
  implicit multiplication, factorial `!`, precedence, and functions such as
  `sqrt`, `cbrt`, `abs`, `round`, `floor`, `ceil`, `trunc`, `sign`, `fact`,
  `exp`, `ln`, `log`, `log2`, `log10`, trig functions, `hypot`, `min`,
  `max`, `sum`, `avg`, `mean`, `median`, `count`, `gcd`, `lcm`, `pow`, and
  `mod`.
- **Units and conversions** – length, mass, time, temperature, angle, area,
  volume, speed, data, data rate, pressure, energy, power, force, current,
  voltage, resistance, capacitance, inductance, conductance, and magnetic
  field. Support includes prefixes (`km`, `kg`, `kWh`, `MB/s`, …),
  symbols (`m`, `kg`, `°C`, `MB`, …), words (`meters`, `kilograms`, …),
  and compound targets (`kg*m/s^2`, `N in kg*m/s^2`).
- **Durations and compound units** – `2 h 30 min`, `1.5 hours`,
  `2 hours and 30 minutes`, `1/2 h`, `100 km/h`, `13:24 min/mile in mph`,
  and `transfer 1 TB at 100 Mbps`.
- **Currencies and crypto** – fiat symbols, codes, and names; conversions via
  `to`, `in`, or direct arithmetic. Minor units (`cents`, `pence`,
  `euro cents`, `sats`) are supported.
- **Dates and times** – `now`, `today`, `tomorrow`, `yesterday`,
  `week N [YYYY]`, `days until`, `days since`, `days between`,
  `days left in this month`, `workdays left in this month`,
  `workdays in YYYY`, `workhours in YYYY`, `days in YYYY`, `days in <month>`,
  `weekday in N weeks`, `next weekday`, `last weekday`, date arithmetic
  (`march 5 + 3 weeks`), ISO dates, `march 5`, `5 march`, month names,
  clocks (`5pm`, `17:30`, `10pm to 2am`), and Unix timestamp ranges.
- **Time zones** – `time in tokyo`, `5pm ldn in sf`, `time diff Paris`,
  and similar.
- **History** – committed results are recorded locally (up to 50 entries,
  deduplicated by expression). Type `calc`, `calc history`, or
  `calculator history` to see them.
- **Ordinary search is unchanged** – menu search results still work; the
  calculator only adds a result row when a calculation is recognized.

## Examples

| Input | Result |
| --- | --- |
| `2+2` | `4` |
| `sqrt(2^10 + 24)` | `32.372828` |
| `2 + 3 * 4` | `14` |
| `15% tip on 87.50` | `100.625` |
| `18% tip on $64 split by 3` | `$25.17` |
| `35% off 80` | `52` |
| `100 km/h in mph` | `62.137119 mph` |
| `100 usd to eur` | `€93.43` |
| `300 usd to eur` | `€280.30` |
| `5pm ldn in tokyo` | `2:00 AM` |
| `days until christmas` | `364 days` |
| `2027-03-05 + 3 weeks` | `Fri, 26 Mar 2027` |
| `transfer 1 TB at 100 Mbps` | `22 hours 13 min 20 s` |
| `1.75 as fraction` | `1 ¾` |
| `255 to base 16` | `ff` |
| `10pm to 2am` | `4 hours` |

More examples are in the tests: `tests/calculator.test.js`.

## Shortcuts

| Keys | Action |
| --- | --- |
| `Enter` | Copy the answer and close the menu |
| `Ctrl+Enter` | Put the answer into the search bar (chain another step) |
| `Ctrl+Shift+Enter` | Swap question and answer; press again to swap back |
| `Ctrl+Alt+C` | Copy the plain value (no symbol or formatting) |
| `Ctrl+Shift+Alt+C` | Copy `question = answer` |
| `calc`, `calc history`, `calculator history` | Show recent calculator history; `Enter` copies, `Ctrl+Enter` reloads the original expression |

## Installation

The plugin replaces the built-in `omarchy.menu`. Install it with:

```bash
omarchy plugin add https://github.com/ml3m/omarchy-menu-calculator --enable --yes
```

The plugin id is `ml3m.menu`, so the existing Super+Space binding keeps
working.

## How it works

- `Calculator.js` is a dependency-free JavaScript engine that runs in both
  QML and Node. It exposes `calculate()`, `highlight()`, and
  `timezoneIds()`.
- `Menu.qml` injects the current time, local UTC offset, timezone offsets,
  currency rates, and display scale into the engine on every keystroke.
- The engine first runs high-level recognizers (dates, times, time zones,
  pace, transfer time, finance, percent phrases, spoken math), then falls
  back to a general arithmetic/unit/currency parser.
- Results are formatted to an `answer`, a copyable `plain` value, and a
  chained `chain` value.
- The menu renders the result as the first row: the expression on the left,
  the answer on the right, with theme-colored syntax highlighting.
- Only currency rates touch the network; everything else is computed
  locally.

```mermaid
flowchart TD
  A[Super+Space] --> B[Menu.qml]
  B --> C[Search bar]
  C --> D[Calculator.js]
  D --> E[High-level recognizers]
  E --> F[Arithmetic fallback]
  F --> G[Result row]
  G --> H[Enter copies answer]
```

## Data sources and privacy

| Data | Source | Storage / refresh |
| --- | --- | --- |
| Currency rates | `https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/usd.json` (currency-api) | `~/.local/state/omarchy/menu-calculator-rates.json`; refreshed if older than 12 hours |
| Timezone offsets | Local `date` / `timedatectl` for the built-in zone list | In memory; refreshed every 6 hours |
| History | Local only | `~/.local/state/omarchy/menu-calculator-history.json` |

- The rates request is fixed HTTPS, uses `curl` with HTTPS-only flags and
  timeouts, a 1 MiB size cap, and validates the JSON before caching.
- No search text or calculation is sent anywhere.

## Known limits

- Decimal separator is `.` only.
- Timezone phrases cover the engine's city/zone alias list (94 IANA zones).
- Currency, crypto, and metals coverage follows the currency-api list.
- Weather, flights, stock quotes, color conversion, action panels, and
  pinning results into the root menu are intentionally out of scope.

## Development and verification

```bash
node tests/calculator.test.js
qmllint Menu.qml
omarchy plugin validate .
```

## License

MIT. This plugin is based on the Omarchy `omarchy.menu` plugin, which is
copyright David Heinemeier Hansson and MIT licensed.

This is an independent community plugin and is not affiliated with Omarchy
or Raycast.
