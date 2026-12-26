// Node test suite for ml3m.menu Calculator.js (pure JS engine).
// Run: node tests/calculator.test.js
"use strict"

var path = require("path")
var assert = require("assert")
var calcPath = process.env.CALC_PATH || path.join(__dirname, "..", "Calculator.js")
var Calc = require(calcPath)
var calculate = Calc.calculate

var TZ = {
  "Europe/London": 0, "Europe/Paris": 60, "Europe/Amsterdam": 60, "Europe/Berlin": 60,
  "Asia/Tokyo": 540, "Asia/Kolkata": 330, "Asia/Singapore": 480, "Asia/Dubai": 240,
  "America/Los_Angeles": -480, "America/Denver": -420, "America/Chicago": -360,
  "America/New_York": -300, "America/Sao_Paulo": -180, "Australia/Brisbane": 600,
  "Australia/Sydney": 660, "Pacific/Auckland": 780, "UTC": 0
}
var RATES = {
  eur: 0.9343218, gbp: 0.7820925, jpy: 161.94077995, inr: 92.90274593, krw: 1334.06961639,
  idr: 18422.16829785, pln: 4.13733785, cad: 1.37, aud: 1.52, chf: 0.88,
  btc: 2.0182322e-05, eth: 0.00063773283, sol: 0.016257511
}
var BASE = {
  now: "2026-12-26T00:16:33Z", localOffsetMinutes: 60, localZone: "Europe/Amsterdam",
  tzOffsets: TZ, remPx: 16
}
var OPTS = Object.assign({ rates: RATES }, BASE)

var passed = 0, failed = 0
function check(input, expected, opts) {
  var r
  try {
    r = calculate(input, opts || OPTS)
  } catch (e) {
    failed++
    console.log("FAIL  " + JSON.stringify(input) + "\n      threw: " + e.message)
    return
  }
  var actual = r ? r.answer : null
  var ok = expected === null ? r === null : actual === expected
  if (ok) { passed++; return }
  failed++
  console.log("FAIL  " + JSON.stringify(input) + "\n      expected: " + JSON.stringify(expected) + "\n      actual:   " + JSON.stringify(actual) + (r ? " [" + r.kind + "]" : ""))
}

function checkKind(input, expectedKind, opts) {
  var r = calculate(input, opts || OPTS)
  if (r && r.kind === expectedKind) { passed++; return }
  failed++
  console.log("FAIL  " + JSON.stringify(input) + " kind\n      expected kind: " + expectedKind + "\n      actual:        " + (r ? r.kind : "null"))
}

// --- arithmetic -------------------------------------------------------------
check("2+2", "4")
check("2+3*4", "14")
check("(2+3)*4", "20")
check("2^10", "1,024")
check("2**3", "8")
check("-2^2", "-4")
check("2^3^2", "512")
check("0.1+0.2", "0.3")
check("10/4", "2.5")
check("10 mod 3", "1")
check("3!", "6")
check("5!", "120")
check("2 pi", "6.283185")
check("2(3+4)", "14")
check("sqrt(16)", "4")
check("sqrt 16", "4")
check("sqrt(2)", "1.414214")
check("cbrt(27)", "3")
check("max(2, 9, 4)", "9")
check("min(2, 9, 4)", "2")
check("round(123.456, -1)", "120")
check("round(3.14159, 2)", "3.14")
check("floor(2.7)", "2")
check("ceil(2.1)", "3")
check("abs(-5)", "5")
check("sin(0)", "0")
check("cos(0)", "1")
check("log10(1000)", "3")
check("log(8, 2)", "3")
check("ln(e)", "1")
check("gcd(12, 18)", "6")
check("lcm(4, 6)", "12")
check("atan2(1, 1)", "0.785398")
check("sum(1, 2, 3, 4)", "10")
check("median(1, 2, 9)", "2")
check("2 +", null)
check("2 + * 3", null)
check("100 / 0", null)
check("sqrt(-1)", null)

// --- spoken math ------------------------------------------------------------
check("square root of 625", "25")
check("cube root of 27", "3")
check("2 power 10", "1,024")
check("2 to the power of 10", "1,024")
check("5 squared", "25")
check("3 cubed", "27")
check("5 factorial", "120")
check("20 percent of 80", "16")
check("half of 80", "40")
check("2 plus 3", "5")
check("10 minus 4", "6")
check("6 times 7", "42")
check("10 divided by 2", "5")
check("what is 2+2?", "4")

// --- percentages ------------------------------------------------------------
check("50% of 200", "100")
check("20% off 80", "64")
check("100 + 10%", "110")
check("100 - 10%", "90")
check("10kg + 20%", "12 kg")
check("20% discount on 80", "64")
check("what percent of 80 is 20", "25%")
check("20 is what percent of 80", "25%")
check("1/8 is what %", "12.5%")
check("0.5 as %", "50%")
check("0.25 to %", "25%")
check("1/3 as %", "33.333333%")
check("750 m as % of 3 km", "25%")
check("100 m as % of 2 km", "5%")
check("2/3 as %", "66.666667%")

// --- rounding, fractions, bases --------------------------------------------
check("1.75 as fraction", "1 ¾")
check("1.75 as improper", "7/4")
check("7/4 as mixed", "1 ¾")
check("0.5 as fraction", "½")
check("2.5 as mixed", "2 ½")
check("-1.75 as fraction", "-1 ¾")
check("0.3333333333 as fraction", "⅓")
check("1.75 as a fraction", "1 ¾")
check("7/4 as an improper fraction", "7/4")
check("1.75 as a mixed number", "1 ¾")
check("3.14159 to nearest hundredth", "3.14")
check("3.14159 to the nearest tenth", "3.1")
check("1234.5678 to 2 decimal places", "1,234.57")
check("255 to base 7", "513")
check("255 to base 16", "ff")
check("255 in binary", "11111111")
check("10 in octal", "12")
check("1,000 + 500", "1,500")

// --- units & conversions ----------------------------------------------------
check("1 km + 500 m", "1.5 km")
check("500 m + 1 km", "1,500 m")
check("5 m to cm", "500 cm")
check("10 m in ft", "32.808399 ft")
check("1 mile in km", "1.609344 km")
check("5 in to cm", "12.7 cm")
check("10 in to cm", "25.4 cm")
check("6′2″ to m", "1.8796 m")
check("5'10\" to cm", "177.8 cm")
check("100 c to f", "212 °F")
check("32 f to c", "0 °C")
check("0 c to k", "273.15 K")
check("-40 c to f", "-40 °F")
check("100 C to F", "212 °F")
check("68 f to c", "20 °C")
check("5 m^2 to cm^2", "50,000 cm²")
check("10 m^2 to square feet", "107.639104 ft²")
check("1 acre to m^2", "4,046.856422 m²")
check("1 L to mL", "1,000 mL")
check("1 gal to L", "3.785412 L")
check("1 cup to mL", "236.588236 mL")
check("1 lb to kg", "0.453592 kg")
check("10 kg to lbs", "22.046226 lb")
check("1 oz to g", "28.349523 g")
check("1 stone to kg", "6.350293 kg")
check("100 km/h to mph", "62.137119 mph")
check("50 mph to m/s", "22.352 m/s")
check("10 m/s to km/h", "36 km/h")
check("100 bytes to bits", "800 bits")
check("1 GB to MB", "1,000 MB")
check("1 GiB to MiB", "1,024 MiB")
check("1 TB to GB", "1,000 GB")
check("500 mL to cups", "2.113376 cup")
check("1 bar to psi", "14.503774 psi")
check("1 atm to bar", "1.01325 bar")
check("1 kcal to kJ", "4.184 kJ")
check("1 kWh to MJ", "3.6 MJ")
check("1 hp to W", "745.699872 W")
check("100 Mbps to MB/s", "12.5 MB/s")
check("1 rad to deg", "57.29578 °")
check("180 deg to rad", "3.141593 rad")
check("5 N in kg*m/s^2", "5 kg·m/s²")
check("3 kg * 2 m", "6 kg·m")
check("100 km / 2 h", "50 km/h")
check("1/2 h", "30 min")
check("5 km^2 in m^2", "5,000,000 m²")
check("30 dBm in watts", "1 W")
check("1 W in dBm", "30 dBm")
check("0 dBm to mW", "1 mW")
check("13:24 min/mile in mph", "4.477612 mph")
check("13:24/mile in km/h", "7.206018 km/h")
check("2 hours 30 min", "2 hours 30 min")
check("2 hours and 30 minutes", "2 hours 30 min")
check("1 hr 30 min", "1 hour 30 min")
check("1.5 hours", "1 hour 30 min")
check("90 min", "1 hour 30 min")
check("90 min to hours", "1.5 hours")
check("2 hours to minutes", "120 minutes")
check("2 days 3 hours", "2 days 3 hours")
check("1.5 days", "1 day 12 hours")
check("2 weeks", "2 weeks")
check("100 months to years", "8.333333 years")
check("100 months in years and months", "8 years 4 months")
check("145 mins to timespan", "2 hours 25 min")
check("55h in workdays", "6.875 workdays")
check("max(2 hours 30 min, 200 min)", "3 hours 20 min")
check("100 months in years and months", "8 years 4 months")

// --- currency & crypto (injected rates) ------------------------------------
check("100 usd", "$100.00")
check("$1K", "$1,000.00")
check("USD1K", "$1,000.00")
check("1% of $1K", "$10.00")
check("10 USD in EUR", "€9.34")
check("$100 to gbp", "£78.21")
check("1000 jpy in usd", "$6.18")
check("1 btc to usd", "$49,548.31")
check("0.5 eth to eur", "€732.53")
check("50 usd in pln", "206.87 zł")
check("10 cents to usd", "$0.10")
check("100 usd in cents", "10,000 cents")
check("€50 to $", "$53.51")
check("$100 + 8% tax", "$108.00")
check("20% tip on $50", "$60.00")
check("tip on $50 at 15%", "$57.50")
check("tip on $50 split by 4", "$15.00")
check("8% tax on $100", "$108.00")
check("1000 at 5% for 10 years compounded annually", "1,628.894627")
check("compound interest on 1000 at 5% for 10 years compounded monthly", "1,647.009498")
checkKind("100 usd", "currency")

// Currency without rates → friendly error only when math is intended.
var noRates = calculate("100 eur to usd", BASE)
assert.strictEqual(noRates && noRates.answer, "Exchange rates unavailable")
assert.strictEqual(noRates.kind, "error")
check("usd", null, BASE)
check("eur", null, BASE)
check("100 eur to usd", "Exchange rates unavailable", BASE)

// --- dates ------------------------------------------------------------------
check("now", "Sat, 26 Dec 2026 01:16")
check("today", "Sat, 26 Dec")
check("tomorrow", "Sun, 27 Dec")
check("yesterday", "Fri, 25 Dec")
check("week 44 2026", "Oct 26 – Nov 1, 2026")
check("week 1 2027", "Jan 4 – 10, 2027")
check("days until 31 Mar", "95 days")
check("days until march", "65 days")
check("days until december", "340 days")
check("days until 2027-01-01", "6 days")
check("days since march 1", "300 days")
check("days between jan 1 and dec 25", "358 days")
check("days left in this month", "5 days")
check("workdays left in this month", "4 workdays")
check("workdays in 2026", "261 workdays")
check("workhours in 2026", "2,088 work hours")
check("days in 2028", "366 days")
check("days in february 2028", "29 days")
check("monday in 3 weeks", "Mon, 11 Jan 2027")
check("friday in 2 weeks", "Fri, 8 Jan 2027")
check("march 5 + 5", "Tue, 10 Mar")
check("august 5 + 5", "Mon, 10 Aug")
check("today + 3 weeks", "Sat, 16 Jan 2027")
check("dec 31 + 1 day", "Fri, 1 Jan 2027")
check("march 5 - 2 months", "Mon, 5 Jan")
check("2027-03-05 + 3 weeks", "Fri, 26 Mar 2027")
check("next monday", "Mon, 28 Dec")
check("last friday", "Fri, 25 Dec")
check("next friday", "Fri, 1 Jan 2027")
checkKind("week 44 2026", "date")
checkKind("days left in this month", "date")

// --- times & time zones -----------------------------------------------------
check("time", "1:16 AM")
check("time in Tokyo", "9:16 AM")
check("time in tokyo", "9:16 AM")
check("time in San Francisco", "4:16 PM")
check("time in 4 hours", "5:16 AM")
check("time in 4 hours in San Francisco", "8:16 PM")
check("in 4 hours", "Sat, 26 Dec 2026 05:16")
check("5 hours from now", "Sat, 26 Dec 2026 06:16")
check("5 hours from now in Tokyo", "Sat, 26 Dec 2026 14:16")
check("5pm ldn in sf", "9:00 AM")
check("5pm ldn in tokyo", "2:00 AM")
check("17:30 ldn in sf", "9:30 AM")
check("5pm tokyo + 3 hours", "8:00 PM")
check("5pm + 3 hours", "8:00 PM")
check("3:45pm + 5", "8:45 PM")
check("3:45pm + 90 min", "5:15 PM")
check("17:00 + 2", "7:00 PM")
check("10pm to 2am", "4 hours")
check("12am to 12pm", "12 hours")
check("time diff Paris", "same time")
check("diff Tokyo", "8 hours ahead")
check("time diff sf", "9 hours behind")
check("from 1700000000 to 1700003600", "1 hour")
check("time in brisbane + 4 hours", "2:16 PM")
checkKind("time in Tokyo", "time")
checkKind("5pm ldn in sf", "time")

// --- transfer time ----------------------------------------------------------
check("transfer 1 TB at 100 Mbps", "22 hours 13 min 20 s")
check("transfer 50 GB at 10 MB/s", "1 hour 23 min 20 s")
check("1 TB / 100 Mbps", "22 hours 13 min 20 s")

// --- ordinary searches must stay ordinary --------------------------------
var nonMath = [
  "firefox", "terminal", "files", "settings", "spotify", "top 10 songs", "5 to 10",
  "kg", "usd", "km/h", "m", "in", "10 things to do", "2 factor authentication",
  "top 10", "usb", "git commit", "omarchy menu", "what time", "monday", "cm",
  "a", "e", "", "   ", "calculate", "how much is", "http://example.com", "C++",
  "100%", "the 100"
]
var allowedCalc = { "100%": 1 } // "100%" is a plausible calculation
nonMath.forEach(function(s) {
  if (allowedCalc[s]) return
  var r = calculate(s, OPTS)
  if (r) {
    failed++
    console.log("FAIL  ordinary search " + JSON.stringify(s) + " produced " + JSON.stringify(r.answer))
  } else passed++
})

// --- syntax highlighting ----------------------------------------------------
// highlight() feeds Text.StyledText, so every raw character must be escaped and
// only validated #rrggbb colors may reach the markup.
var HL_PALETTE = { text: "#e0def4", num: "#ebbcba", op: "#a6a2b8", unit: "#f6c177", fn: "#ebbcba" }
function checkHighlight(input, expected, forbidden, palette) {
  var actual = ""
  try {
    actual = Calc.highlight(input, palette || HL_PALETTE)
  } catch (e) {
    failed++
    console.log("FAIL  highlight " + JSON.stringify(input) + " threw: " + e.message)
    return
  }
  for (var i = 0; i < expected.length; i++) {
    if (actual.indexOf(expected[i]) !== -1) passed++
    else {
      failed++
      console.log("FAIL  highlight " + JSON.stringify(input) + " missing " + JSON.stringify(expected[i]) + " in " + actual)
    }
  }
  for (var j = 0; j < forbidden.length; j++) {
    if (actual.indexOf(forbidden[j]) === -1) passed++
    else {
      failed++
      console.log("FAIL  highlight " + JSON.stringify(input) + " kept forbidden " + JSON.stringify(forbidden[j]))
    }
  }
}
checkHighlight("100 usd to eur", [
  '<font color="#ebbcba">100</font>',
  '<font color="#f6c177">usd</font>',
  '<font color="#a6a2b8">to</font>',
  '<font color="#f6c177">eur</font>'
], [])
checkHighlight("sqrt(2+2) in km/h", [
  '<font color="#ebbcba">sqrt</font>',
  '<font color="#a6a2b8">(</font>',
  '<font color="#a6a2b8">+</font>',
  '<font color="#f6c177">km</font>'
], [])
checkHighlight("<script>alert(1)</script>", ["&lt;", "&gt;"], ["<script>", "<script"])
checkHighlight('<font color="red">x</font>', ["&lt;"], ['<font color="red">'])
checkHighlight("2+2", ['<font color="#9ccfd8">2</font>', '<font color="#ebbcba">+</font>'], ["not-a-color", 'color="red"', "url(x)"], { text: "not-a-color", num: "red", op: "url(x)", unit: "blue", fn: "nope" })

console.log("\n" + passed + " passed, " + failed + " failed")
process.exit(failed ? 1 : 0)
