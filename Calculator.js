// Calculator.js — Raycast-style inline calculator engine for the Omarchy menu.
//
// Pure ES5-style JavaScript on purpose: the same file is loaded by QML
// (Quickshell's JS engine, which has no Intl and no Node APIs) and by the
// Node test suite. Everything that touches the outside world (current time,
// time-zone offsets, exchange rates, settings) arrives through `opts`.
//
// Value model inside the evaluator:
//   number            dimensionless scalar (plain JS number)
//   Qty {t:"q"}       dimensioned / unit-bearing value. `v` is always in the
//                     canonical base unit (m, kg, s, K, bit, USD, ...);
//                     `disp` is {f, parts, temp?}: f = base units per one
//                     display unit, parts = {symbol: exponent}.
//   Pct {t:"pct"}     percentage right-hand operand (relative +/- semantics)
//   TempUnit {t:"tu"} affine temperature unit waiting to attach to a number

// ---------------------------------------------------------------------------
// Dimensions

function dimAdd(a, b, sign) {
  var out = {}
  var k
  for (k in a) out[k] = a[k]
  for (k in b) out[k] = (out[k] || 0) + sign * b[k]
  for (k in out) if (Math.abs(out[k]) < 1e-12) delete out[k]
  return out
}

function dimScale(a, n) {
  var out = {}
  for (var k in a) {
    var e = a[k] * n
    if (Math.abs(e) > 1e-12) out[k] = e
  }
  return out
}

function dimKey(d) {
  var ks = Object.keys(d).sort()
  var parts = []
  for (var i = 0; i < ks.length; i++) parts.push(ks[i] + ":" + d[ks[i]])
  return parts.join(",")
}

function dimEq(a, b) {
  return dimKey(a) === dimKey(b)
}

function dimIsEmpty(d) {
  for (var k in d) return false
  return true
}

// ---------------------------------------------------------------------------
// Number formatting

var SUPERSCRIPT = { "0": "⁰", "1": "¹", "2": "²", "3": "³", "4": "⁴", "5": "⁵", "6": "⁶", "7": "⁷", "8": "⁸", "9": "⁹", "-": "⁻" }

function superscript(n) {
  var s = String(n)
  var out = ""
  for (var i = 0; i < s.length; i++) out += SUPERSCRIPT[s.charAt(i)] || s.charAt(i)
  return out
}

function pad2(n) {
  n = String(n)
  return n.length < 2 ? "0" + n : n
}

function cleanFloat(x) {
  if (typeof x !== "number" || !isFinite(x)) return null
  if (Math.abs(x) < 1e-12) return 0
  // Kill float noise like 0.30000000000000004, then keep at most 6 decimals
  // for values of magnitude >= 1 and 10 significant digits below 1.
  x = Number(x.toPrecision(12))
  var ax = Math.abs(x)
  if (ax >= 1e15) return x
  // Six decimal places keeps typed arithmetic calm; tiny values keep
  // significant digits instead of collapsing to zero.
  if (ax >= 1e-6) x = Number(x.toFixed(6))
  else x = Number(x.toPrecision(10))
  if (x === 0) return 0
  return x
}

function numberToPlainString(x) {
  // JS may print 1e-7 in exponential form; fine for clipboard and re-typing.
  if (x === 0) return "0"
  var s = String(x)
  if (s.indexOf("e") < 0) return s
  // Expand moderately small exponents so the answer stays readable.
  var parts = s.split("e")
  var exp = Number(parts[1])
  if (exp < -9 || exp > 14) return s
  var neg = parts[0].charAt(0) === "-"
  var mant = neg ? parts[0].slice(1) : parts[0]
  var dot = mant.indexOf(".")
  var digits = mant
  var pointPos = dot < 0 ? mant.length : dot
  if (dot >= 0) digits = mant.slice(0, dot) + mant.slice(dot + 1)
  pointPos += exp
  var out
  if (pointPos <= 0) out = "0." + repeatStr("0", -pointPos) + digits
  else if (pointPos >= digits.length) out = digits + repeatStr("0", pointPos - digits.length)
  else out = digits.slice(0, pointPos) + "." + digits.slice(pointPos)
  return (neg ? "-" : "") + out
}

function repeatStr(s, n) {
  var out = ""
  for (var i = 0; i < n; i++) out += s
  return out
}

function groupInteger(intPart) {
  var neg = intPart.charAt(0) === "-"
  if (neg) intPart = intPart.slice(1)
  var out = ""
  for (var i = 0; i < intPart.length; i++) {
    if (i > 0 && (intPart.length - i) % 3 === 0) out += ","
    out += intPart.charAt(i)
  }
  return (neg ? "-" : "") + out
}

// Format a number for answers. `group` adds thousands separators.
function formatNumber(x, group) {
  var c = cleanFloat(x)
  if (c === null) return null
  var s = numberToPlainString(c)
  if (!group) return s
  var neg = s.charAt(0) === "-"
  if (neg) s = s.slice(1)
  var dot = s.indexOf(".")
  var intPart = dot < 0 ? s : s.slice(0, dot)
  var frac = dot < 0 ? "" : s.slice(dot)
  return (neg ? "-" : "") + groupInteger(intPart) + frac
}

// ---------------------------------------------------------------------------
// Dates (calendar-day math is done in UTC so DST never shifts a day)

var DAY_MS = 86400000
var MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
var MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]
var WEEKDAYS_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
var WEEKDAYS_LONG = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]

function dayNumber(date) {
  return Math.round(Date.UTC(date.y, date.m - 1, date.d) / DAY_MS)
}

function dateFromDayNumber(n) {
  var dt = new Date(n * DAY_MS)
  return { y: dt.getUTCFullYear(), m: dt.getUTCMonth() + 1, d: dt.getUTCDate() }
}

function weekdayOf(date) {
  return new Date(Date.UTC(date.y, date.m - 1, date.d)).getUTCDay()
}

function addDays(date, n) {
  return dateFromDayNumber(dayNumber(date) + n)
}

function daysBetween(a, b) {
  return dayNumber(b) - dayNumber(a)
}

function daysInMonth(y, m) {
  return new Date(Date.UTC(y, m, 0)).getUTCDate()
}

function isLeapYear(y) {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0
}

function dateFromMsLocal(ms) {
  var dt = new Date(ms)
  return { y: dt.getFullYear(), m: dt.getMonth() + 1, d: dt.getDate() }
}

function todayOf(ctx) {
  return dateFromMsLocal(ctx.nowMs)
}

function formatDateShort(date, withWeekday) {
  var s = date.d + " " + MONTHS_SHORT[date.m - 1]
  if (withWeekday) s = WEEKDAYS_SHORT[weekdayOf(date)] + ", " + s
  return s
}

function formatDateFull(date, today) {
  var s = WEEKDAYS_SHORT[weekdayOf(date)] + ", " + date.d + " " + MONTHS_SHORT[date.m - 1]
  if (!today || date.y !== today.y) s += " " + date.y
  return s
}

function formatDateUS(date) {
  return MONTHS_SHORT[date.m - 1] + " " + date.d
}

function formatYMD(date) {
  return date.y + "-" + pad2(date.m) + "-" + pad2(date.d)
}

// Format a wall-clock instant (ms since epoch shifted by the zone offset) in
// UTC fields. `wallMs` is the zone's local wall time expressed as UTC ms.
function wallFields(wallMs) {
  var dt = new Date(wallMs)
  return {
    y: dt.getUTCFullYear(), m: dt.getUTCMonth() + 1, d: dt.getUTCDate(),
    wd: dt.getUTCDay(), hh: dt.getUTCHours(), mm: dt.getUTCMinutes(), ss: dt.getUTCSeconds()
  }
}

function formatWallTime(wallMs, hour12) {
  var f = wallFields(wallMs)
  if (!hour12) return pad2(f.hh) + ":" + pad2(f.mm)
  var h = f.hh % 12
  if (h === 0) h = 12
  return h + ":" + pad2(f.mm) + (f.hh < 12 ? " AM" : " PM")
}

function formatWallDateTime(wallMs) {
  var f = wallFields(wallMs)
  var date = { y: f.y, m: f.m, d: f.d }
  return WEEKDAYS_SHORT[f.wd] + ", " + f.d + " " + MONTHS_SHORT[f.m - 1] + " " + f.y + " " + pad2(f.hh) + ":" + pad2(f.mm)
}

// ---------------------------------------------------------------------------
// Errors

function CalcError(message, kind) {
  this.message = message
  this.kind = kind || "eval"
}

function fail(message, kind) {
  throw new CalcError(message, kind)
}

// ---------------------------------------------------------------------------
// Units

var D_LENGTH = { length: 1 }
var D_MASS = { mass: 1 }
var D_TIME = { time: 1 }
var D_TEMP = { temperature: 1 }
var D_ANGLE = { angle: 1 }
var D_DATA = { data: 1 }
var D_CURRENCY = { currency: 1 }
var D_SUBSTANCE = { substance: 1 }
var D_CURRENT = { current: 1 }
var D_SPEED = { length: 1, time: -1 }
var D_AREA = { length: 2 }
var D_VOLUME = { length: 3 }
var D_FORCE = { mass: 1, length: 1, time: -2 }
var D_ENERGY = { mass: 1, length: 2, time: -2 }
var D_POWER = { mass: 1, length: 2, time: -3 }
var D_PRESSURE = { mass: 1, length: -1, time: -2 }
var D_FREQ = { time: -1 }
var D_ACCEL = { length: 1, time: -2 }
var D_DATARATE = { data: 1, time: -1 }
var D_CHARGE = { current: 1, time: 1 }
var D_VOLTAGE = { mass: 1, length: 2, time: -3, current: -1 }
var D_RESISTANCE = { mass: 1, length: 2, time: -3, current: -2 }
var D_CAPACITANCE = { mass: -1, length: -2, time: 4, current: 2 }
var D_MAGFLUX = { mass: 1, length: 2, time: -2, current: -1 }
var D_INDUCTANCE = { mass: 1, length: 2, time: -2, current: -2 }
var D_CONDUCTANCE = { mass: -1, length: -2, time: 3, current: 2 }
var D_MAGFIELD = { mass: 1, time: -2, current: -1 }
var D_FUEL = { length: -2 }

var UNITS = []
var SYMBOL_UNITS = {}     // exact-case symbols
var WORD_UNITS = {}       // lowercase names
var PHRASE_UNITS = []     // multi-word aliases, longest first: [phrase, canonical]

function U(symbols, names, dims, factor, opts) {
  opts = opts || {}
  var unit = {
    id: opts.id || symbols[0] || names[0],
    sym: opts.answerSym || symbols[0] || names[0],
    symbols: symbols,
    names: names,
    d: dims,
    factor: factor,
    prefix: opts.prefix || "",
    offset: opts.offset === undefined ? null : opts.offset,
    pre: opts.pre === undefined ? null : opts.pre,
    temp: !!opts.temp,
    currency: opts.currency || null,
    minor: opts.minor || null
  }
  UNITS.push(unit)
  for (var i = 0; i < symbols.length; i++) if (!SYMBOL_UNITS[symbols[i]]) SYMBOL_UNITS[symbols[i]] = unit
  for (var j = 0; j < names.length; j++) {
    var lower = String(names[j]).toLowerCase()
    if (!WORD_UNITS[lower]) WORD_UNITS[lower] = unit
    if (lower.indexOf(" ") >= 0) PHRASE_UNITS.push([lower, String(symbols[0] || names[j]).replace(/\s+/g, "")])
  }
  return unit
}

// --- time
U(["s"], ["s", "sec", "secs", "second", "seconds"], D_TIME, 1, { prefix: "si", id: "second" })
U(["min"], ["min", "mins", "minute", "minutes"], D_TIME, 60, { id: "minute" })
U(["h"], ["h", "hr", "hrs", "hour", "hours"], D_TIME, 3600, { id: "hour" })
U(["d"], ["d", "day", "days"], D_TIME, 86400, { id: "day" })
U(["wk"], ["wk", "wks", "week", "weeks"], D_TIME, 604800, { id: "week" })
U(["fortnight"], ["fortnight", "fortnights"], D_TIME, 1209600, { id: "fortnight" })
var YEAR_S = 365.2425 * 86400
var MONTH_S = YEAR_S / 12
U(["mo"], ["mo", "mos", "month", "months"], D_TIME, MONTH_S, { id: "month" })
U(["yr"], ["yr", "yrs", "year", "years"], D_TIME, YEAR_S, { id: "year", answerSym: "years" })
U(["decade"], ["decade", "decades"], D_TIME, 10 * YEAR_S, { id: "decade", answerSym: "decades" })
U(["century"], ["century", "centuries"], D_TIME, 100 * YEAR_S, { id: "century", answerSym: "centuries" })
U(["workday"], ["workday", "workdays"], D_TIME, 8 * 3600, { id: "workday", answerSym: "workdays" })
U(["workweek"], ["workweek", "workweeks"], D_TIME, 40 * 3600, { id: "workweek", answerSym: "workweeks" })
U(["workyear"], ["workyear", "workyears"], D_TIME, 2080 * 3600, { id: "workyear", answerSym: "workyears" })

// --- length
U(["m"], ["m", "meter", "meters", "metre", "metres"], D_LENGTH, 1, { prefix: "si", id: "meter" })
U(["in"], ["inch", "inches", "in"], D_LENGTH, 0.0254, { id: "inch" })
U(["ft"], ["ft", "foot", "feet"], D_LENGTH, 0.3048, { id: "foot" })
U(["yd"], ["yd", "yard", "yards"], D_LENGTH, 0.9144, { id: "yard" })
U(["mi"], ["mi", "mile", "miles"], D_LENGTH, 1609.344, { id: "mile" })
U(["nmi"], ["nmi", "nauticalmile", "nauticalmiles"], D_LENGTH, 1852, { id: "nauticalmile" })
U(["chain"], ["chain", "chains"], D_LENGTH, 20.1168, { id: "chain" })
U(["furlong"], ["furlong", "furlongs"], D_LENGTH, 201.168, { id: "furlong" })
U(["rod"], ["rod", "rods", "perch", "perches"], D_LENGTH, 5.0292, { id: "rod" })
U(["fathom"], ["fathom", "fathoms"], D_LENGTH, 1.8288, { id: "fathom" })
U(["league"], ["league", "leagues"], D_LENGTH, 4828.032, { id: "league" })
U(["hand"], ["hand", "hands"], D_LENGTH, 0.1016, { id: "hand" })
U(["mil"], ["mil", "mils", "thou"], D_LENGTH, 0.0000254, { id: "mil" })
U(["angstrom"], ["angstrom", "angstroms", "ångström", "ångströms"], D_LENGTH, 1e-10, { id: "angstrom", answerSym: "Å" })
U(["micron"], ["micron", "microns"], D_LENGTH, 1e-6, { id: "micron", answerSym: "µm" })
U(["au"], ["au", "astronomicalunit", "astronomicalunits"], D_LENGTH, 149597870700, { id: "au", answerSym: "au" })
U(["ly"], ["ly", "lightyear", "lightyears"], D_LENGTH, 9460730472580800, { id: "lightyear", answerSym: "ly" })
U(["parsec"], ["parsec", "parsecs"], D_LENGTH, 3.0856775814913673e16, { id: "parsec", answerSym: "pc" })

// typography (px, rem, em are resolved dynamically from opts)
U(["pt"], ["pt", "point", "points"], D_LENGTH, 0.0254 / 72, { id: "point", answerSym: "pt" })
U(["pc"], ["pica", "picas"], D_LENGTH, 0.0254 / 6, { id: "pica", answerSym: "pc" })

// --- mass
U(["g"], ["g", "gram", "grams", "gramme", "grammes"], D_MASS, 0.001, { prefix: "si", id: "gram" })
U(["t"], ["tonne", "tonnes", "metricton", "metrictons"], D_MASS, 1000, { id: "tonne" })
U(["ton"], ["ton", "tons", "shortton", "shorttons", "uston", "ustons"], D_MASS, 907.18474, { id: "shortton", answerSym: "ton" })
U(["longton"], ["longton", "longtons", "ukton", "uktons"], D_MASS, 1016.0469088, { id: "longton" })
U(["lb"], ["lb", "lbs", "pound", "pounds"], D_MASS, 0.45359237, { id: "pound" })
U(["oz"], ["oz", "ounce", "ounces"], D_MASS, 0.028349523125, { id: "ounce" })
U(["st"], ["st", "stone", "stones"], D_MASS, 6.35029318, { id: "stone" })
U(["ct"], ["ct", "carat", "carats"], D_MASS, 0.0002, { id: "carat" })
U(["ozt"], ["ozt", "troyounce", "troyounces"], D_MASS, 0.0311034768, { id: "troyounce" })
U(["gr"], ["gr", "grain", "grains"], D_MASS, 0.00006479891, { id: "grain" })
U(["amu"], ["amu", "dalton", "daltons"], D_MASS, 1.66053906660e-27, { id: "dalton" })

// --- temperature (affine; stored in K)
U(["K"], ["kelvin", "kelvins"], D_TEMP, 1, { temp: true, pre: 0, id: "kelvin", answerSym: "K" })
U(["°C", "C", "degC"], ["celsius", "centigrade", "degc"], D_TEMP, 1, { temp: true, pre: 273.15, id: "celsius", answerSym: "°C" })
U(["°F", "F", "degF"], ["fahrenheit", "degf"], D_TEMP, 5 / 9, { temp: true, pre: 459.67, id: "fahrenheit", answerSym: "°F" })
U(["°R", "R", "degR"], ["rankine", "degR"], D_TEMP, 5 / 9, { temp: true, pre: 0, id: "rankine", answerSym: "°R" })
// Short one-letter temperature spellings are common ("100 c to f", "70 f").
WORD_UNITS["c"] = WORD_UNITS["celsius"]
WORD_UNITS["f"] = WORD_UNITS["fahrenheit"]
WORD_UNITS["k"] = WORD_UNITS["kelvin"]
WORD_UNITS["r"] = WORD_UNITS["rankine"] // "r" only ever reaches here when no other unit matched

// --- amount of substance
U(["mol"], ["mol", "mole", "moles"], D_SUBSTANCE, 1, { prefix: "si", id: "mole" })

// --- angle
U(["rad"], ["rad", "radian", "radians"], D_ANGLE, 1, { prefix: "si", id: "radian" })
U(["deg"], ["deg", "degree", "degrees", "°"], D_ANGLE, Math.PI / 180, { id: "degree", answerSym: "°" })
U(["arcmin"], ["arcmin", "arcmins", "arcminute", "arcminutes"], D_ANGLE, Math.PI / 10800, { id: "arcminute" })
U(["arcsec"], ["arcsec", "arcsecs", "arcsecond", "arcseconds"], D_ANGLE, Math.PI / 648000, { id: "arcsecond" })
U(["grad"], ["grad", "grads", "gradian", "gradians", "gon", "gons"], D_ANGLE, Math.PI / 200, { id: "gradian" })
U(["turn"], ["turn", "turns", "revolution", "revolutions", "rev", "revs"], D_ANGLE, 2 * Math.PI, { id: "turn", answerSym: "turn" })
U(["°/s"], ["deg/s"], { angle: 1, time: -1 }, Math.PI / 180, { id: "degps" })

// --- data (base = bit)
U(["bit"], ["bit", "bits"], D_DATA, 1, { prefix: "data", id: "bit", answerSym: "bits" })
U(["B"], ["byte", "bytes"], D_DATA, 8, { prefix: "data", id: "byte", answerSym: "bytes" })
U(["nibble"], ["nibble", "nibbles"], D_DATA, 4, { id: "nibble", answerSym: "nibbles" })

// --- area / volume
U(["ha"], ["ha", "hectare", "hectares"], D_AREA, 10000, { id: "hectare" })
U(["acre"], ["acre", "acres"], D_AREA, 4046.8564224, { id: "acre" })
U(["are"], ["are", "ares"], D_AREA, 100, { id: "are" })
U(["L"], ["l", "L", "liter", "liters", "litre", "litres"], D_VOLUME, 0.001, { prefix: "si", id: "liter", answerSym: "L" })
U(["cc"], ["cc"], D_VOLUME, 1e-6, { id: "cc" })
U(["gal"], ["gal", "gallon", "gallons", "usgallon", "usgallons", "usgal"], D_VOLUME, 0.003785411784, { id: "gallon", answerSym: "gal" })
U(["ukgal"], ["ukgal", "imperialgallon", "imperialgallons", "ukgallon", "ukgallons"], D_VOLUME, 0.00454609, { id: "imperialgallon" })
U(["qt"], ["qt", "quart", "quarts"], D_VOLUME, 0.000946352946, { id: "quart" })
U(["pint"], ["pint", "pints"], D_VOLUME, 0.000473176473, { id: "pint" })
U(["ukpint"], ["ukpint", "imperialpint", "imperialpints"], D_VOLUME, 0.00056826125, { id: "imperialpint" })
U(["cup"], ["cup", "cups"], D_VOLUME, 0.0002365882365, { id: "cup" })
U(["uslegalcup"], ["uslegalcup", "uslegalcups"], D_VOLUME, 0.00024, { id: "uslegalcup" })
U(["metriccup"], ["metriccup", "metriccups"], D_VOLUME, 0.00025, { id: "metriccup" })
U(["floz"], ["floz", "fluidounce", "fluidounces"], D_VOLUME, 0.0000295735295625, { id: "fluidounce" })
U(["tbsp"], ["tbsp", "tbsps", "tablespoon", "tablespoons"], D_VOLUME, 0.00001478676478125, { id: "tablespoon" })
U(["tsp"], ["tsp", "tsps", "teaspoon", "teaspoons"], D_VOLUME, 0.00000492892159375, { id: "teaspoon" })
U(["ukfloz"], ["ukfloz", "imperialfluidounce", "imperialfluidounces"], D_VOLUME, 0.0000284130625, { id: "imperialfluidounce" })
U(["bbl"], ["bbl", "barrel", "barrels", "oilbarrel", "oilbarrels"], D_VOLUME, 0.158987294928, { id: "barrel" })
U(["bu"], ["bu", "bushel", "bushels"], D_VOLUME, 0.03523907016688, { id: "bushel" })

// --- speed
U(["mph"], ["mph"], D_SPEED, 0.44704, { id: "mph" })
U(["kph", "kmh"], ["kph", "kmh", "kmph"], D_SPEED, 1000 / 3600, { id: "kph" })
U(["knot"], ["knot", "knots", "kn", "kt", "kts"], D_SPEED, 1852 / 3600, { id: "knot" })
U(["mach"], ["mach"], D_SPEED, 340.29, { id: "mach" })
U(["fps"], ["fps"], D_SPEED, 0.3048, { id: "fps" })

// --- acceleration, pressure, energy, power, force
U(["gee"], ["gee", "gravity", "gforce"], D_ACCEL, 9.80665, { id: "gee" })
U(["Pa"], ["pa", "pascal", "pascals"], D_PRESSURE, 1, { prefix: "si", id: "pascal" })
U(["bar"], ["bar", "bars"], D_PRESSURE, 100000, { prefix: "si", id: "bar" })
U(["atm"], ["atm", "atmosphere", "atmospheres"], D_PRESSURE, 101325, { id: "atm" })
U(["psi"], ["psi"], D_PRESSURE, 6894.757293168, { id: "psi" })
U(["torr"], ["torr"], D_PRESSURE, 133.32236842105263, { id: "torr" })
U(["mmHg"], ["mmhg"], D_PRESSURE, 133.322387415, { id: "mmHg" })
U(["inHg"], ["inhg"], D_PRESSURE, 3386.389, { id: "inHg" })
U(["ksi"], ["ksi"], D_PRESSURE, 6894757.293168, { id: "ksi" })
U(["J"], ["j", "joule", "joules"], D_ENERGY, 1, { prefix: "si", id: "joule" })
U(["cal"], ["cal", "calorie", "calories"], D_ENERGY, 4.184, { prefix: "si", id: "calorie" })
U(["kcal"], ["kcal", "kilocalorie", "kilocalories"], D_ENERGY, 4184, { id: "kilocalorie" })
U(["Wh"], ["wh", "watthour", "watthours"], D_ENERGY, 3600, { prefix: "si", id: "watthour" })
U(["eV"], ["ev", "electronvolt", "electronvolts"], D_ENERGY, 1.602176634e-19, { prefix: "si", id: "electronvolt" })
U(["BTU", "btu"], ["btu", "btus"], D_ENERGY, 1055.05585262, { id: "btu" })
U(["erg"], ["erg", "ergs"], D_ENERGY, 1e-7, { id: "erg" })
U(["therm"], ["therm", "therms"], D_ENERGY, 105505585.262, { id: "therm" })
U(["W"], ["w", "watt", "watts"], D_POWER, 1, { prefix: "si", id: "watt" })
U(["hp"], ["hp", "horsepower"], D_POWER, 745.6998715822702, { id: "horsepower" })
U(["N"], ["n", "newton", "newtons"], D_FORCE, 1, { prefix: "si", id: "newton" })
U(["lbf"], ["lbf", "poundforce", "poundforces"], D_FORCE, 4.4482216152605, { id: "poundforce" })
U(["kgf"], ["kgf", "kilogramforce"], D_FORCE, 9.80665, { id: "kilogramforce" })
U(["dyn"], ["dyn", "dyne", "dynes"], D_FORCE, 1e-5, { id: "dyne" })
U(["pdl"], ["pdl", "poundal", "poundals"], D_FORCE, 0.138254954376, { id: "poundal" })

// --- electricity / frequency
U(["Hz"], ["hz", "hertz"], D_FREQ, 1, { prefix: "si", id: "hertz" })
U(["A"], ["amp", "amps", "ampere", "amperes"], D_CURRENT, 1, { prefix: "si", id: "ampere" })
U(["V"], ["volt", "volts"], D_VOLTAGE, 1, { prefix: "si", id: "volt" })
U(["ohm"], ["ohm", "ohms", "Ω", "ω"], D_RESISTANCE, 1, { prefix: "si", id: "ohm", answerSym: "Ω" })
U(["C"], ["coulomb", "coulombs"], D_CHARGE, 1, { prefix: "si", id: "coulomb" })
U(["farad"], ["farad", "farads"], D_CAPACITANCE, 1, { prefix: "si", id: "farad" })
U(["henry"], ["henry", "henries", "henrys"], D_INDUCTANCE, 1, { prefix: "si", id: "henry" })
U(["siemens"], ["siemens"], D_CONDUCTANCE, 1, { prefix: "si", id: "siemens" })
U(["weber"], ["weber", "webers"], D_MAGFLUX, 1, { prefix: "si", id: "weber" })
U(["tesla"], ["tesla", "teslas"], D_MAGFIELD, 1, { prefix: "si", id: "tesla" })
U(["mAh"], ["mah"], D_CHARGE, 3.6, { prefix: "si", id: "milliampHour" })

// --- data rates
U(["bps"], ["bps"], D_DATARATE, 1, { prefix: "data", id: "bps" })
U(["Bps"], ["Bps"], D_DATARATE, 8, { prefix: "data", id: "Bps" })

// --- fuel economy
U(["mpg"], ["mpg"], D_FUEL, 1609.344 / (3.785411784e-3) * 1, { id: "mpg" }) // not used in arithmetic directly

PHRASE_UNITS.sort(function(a, b) { return b[0].length - a[0].length })

// --- percentage helper
function pctFactor(rate) { return rate }

// --- SI and data prefixes
var PREFIXES = [
  { sym: "da", word: "deca", mult: 1e1, kind: "si" },
  { sym: "Y", word: "yotta", mult: 1e24, kind: "si" },
  { sym: "Z", word: "zetta", mult: 1e21, kind: "si" },
  { sym: "E", word: "exa", mult: 1e18, kind: "si" },
  { sym: "P", word: "peta", mult: 1e15, kind: "si" },
  { sym: "T", word: "tera", mult: 1e12, kind: "si" },
  { sym: "G", word: "giga", mult: 1e9, kind: "si" },
  { sym: "M", word: "mega", mult: 1e6, kind: "si" },
  { sym: "k", word: "kilo", mult: 1e3, kind: "si" },
  { sym: "K", word: "kilo", mult: 1e3, kind: "data" },
  { sym: "h", word: "hecto", mult: 1e2, kind: "si" },
  { sym: "d", word: "deci", mult: 1e-1, kind: "si" },
  { sym: "c", word: "centi", mult: 1e-2, kind: "si" },
  { sym: "m", word: "milli", mult: 1e-3, kind: "si" },
  { sym: "u", word: "micro", mult: 1e-6, kind: "si" },
  { sym: "µ", word: "micro", mult: 1e-6, kind: "si" },
  { sym: "μ", word: "micro", mult: 1e-6, kind: "si" },
  { sym: "n", word: "nano", mult: 1e-9, kind: "si" },
  { sym: "p", word: "pico", mult: 1e-12, kind: "si" },
  { sym: "f", word: "femto", mult: 1e-15, kind: "si" },
  { sym: "a", word: "atto", mult: 1e-18, kind: "si" },
  { sym: "z", word: "zepto", mult: 1e-21, kind: "si" },
  { sym: "y", word: "yocto", mult: 1e-24, kind: "si" },
  { sym: "Ki", word: "kibi", mult: 1024, kind: "binary" },
  { sym: "Mi", word: "mebi", mult: 1048576, kind: "binary" },
  { sym: "Gi", word: "gibi", mult: 1073741824, kind: "binary" },
  { sym: "Ti", word: "tebi", mult: 1099511627776, kind: "binary" },
  { sym: "Pi", word: "pebi", mult: 1125899906842624, kind: "binary" },
  { sym: "Ei", word: "exbi", mult: 1152921504606846976, kind: "binary" },
  { sym: "Zi", word: "zebi", mult: 1.1805916207174113e21, kind: "binary" },
  { sym: "Yi", word: "yobi", mult: 1.2089258196146292e24, kind: "binary" }
]
// longest symbol prefix first so "da"/"Ki" beat "d"/"K"
var PREFIX_BY_SYMBOL = PREFIXES.slice().sort(function(a, b) { return b.sym.length - a.sym.length })
var PREFIX_BY_WORD = PREFIXES.slice().sort(function(a, b) { return b.word.length - a.word.length })

function prefixAllowed(unit, prefix) {
  if (unit.prefix === "data") return true
  if (unit.prefix === "si") return prefix.kind === "si"
  return false
}

var lookupCache = {}

function makePrefixed(unit, prefix, kind) {
  var key = prefix.sym + "|" + unit.id + "|" + kind
  if (lookupCache[key]) return lookupCache[key]
  var p = {
    id: prefix.sym + unit.id,
    sym: (kind === "word" ? prefix.sym : prefix.sym) + (unit.symbols && unit.symbols[0] ? unit.symbols[0] : unit.sym),
    d: unit.d,
    factor: unit.factor * prefix.mult,
    prefix: unit.prefix,
    temp: false,
    currency: null,
    offset: null,
    pre: null,
    virtual: true
  }
  lookupCache[key] = p
  return p
}

// Resolve a unit token (no currency here). `ctx` carries dynamic factors.
function lookupUnit(name, ctx) {
  if (!name) return null
  var unit = null
  // Dynamic CSS / typography units
  if (name === "px" || name === "pixel" || name === "pixels") {
    var ppi = ctx && ctx.ppi ? ctx.ppi : 96
    return { id: "px", sym: "px", d: D_LENGTH, factor: 0.0254 / ppi, prefix: "", temp: false, currency: null }
  }
  if (name === "rem" || name === "rems" || name === "em" || name === "ems") {
    var remPx = ctx && ctx.remPx ? ctx.remPx : 16
    return { id: name.replace(/s$/, ""), sym: name.replace(/s$/, ""), d: D_LENGTH, factor: remPx * 0.0254 / 96, prefix: "", temp: false, currency: null }
  }
  if (name === "dbm" || name === "dBm" || name === "dbw" || name === "dBW") return null // handled by special conversion code

  if (Object.prototype.hasOwnProperty.call(SYMBOL_UNITS, name)) unit = SYMBOL_UNITS[name]
  if (!unit) {
    var lower = name.toLowerCase()
    if (Object.prototype.hasOwnProperty.call(WORD_UNITS, lower)) unit = WORD_UNITS[lower]
    else {
      // exact lowercase symbol that was registered only as a symbol (e.g. "mph" is both)
      if (Object.prototype.hasOwnProperty.call(SYMBOL_UNITS, lower)) unit = SYMBOL_UNITS[lower]
    }
  }
  if (unit) return unit

  // Prefix + symbol: "km", "kg", "mL", "kWh", "MB", "Mbps"
  for (var i = 0; i < PREFIX_BY_SYMBOL.length; i++) {
    var p = PREFIX_BY_SYMBOL[i]
    if (name.length > p.sym.length && name.indexOf(p.sym) === 0) {
      var rest = name.slice(p.sym.length)
      var base = SYMBOL_UNITS[rest] || WORD_UNITS[rest.toLowerCase()] || null
      if (base && prefixAllowed(base, p)) return makePrefixed(base, p, "symbol")
    }
  }
  // Prefix + word: "kilometers", "milliseconds", "megabytes"
  var lowerName = name.toLowerCase()
  for (var j = 0; j < PREFIX_BY_WORD.length; j++) {
    var pw = PREFIX_BY_WORD[j]
    if (lowerName.length > pw.word.length && lowerName.indexOf(pw.word) === 0) {
      var restWord = lowerName.slice(pw.word.length)
      var baseWord = WORD_UNITS[restWord] || null
      if (baseWord && prefixAllowed(baseWord, pw)) return makePrefixed(baseWord, pw, "word")
    }
  }
  return null
}

// ---------------------------------------------------------------------------
// Currencies

var CURRENCY_SYMBOLS = {
  "$": "USD", "€": "EUR", "£": "GBP", "¥": "JPY", "₹": "INR", "₩": "KRW", "₽": "RUB",
  "₺": "TRY", "₪": "ILS", "₫": "VND", "฿": "THB", "₱": "PHP", "₴": "UAH", "₦": "NGN",
  "₡": "CRC", "zł": "PLN", "Kč": "CZK"
}

var CURRENCY_DISPLAY_SYMBOL = {
  USD: "$", EUR: "€", GBP: "£", JPY: "¥", CNY: "CN¥", INR: "₹", KRW: "₩", RUB: "₽",
  TRY: "₺", ILS: "₪", VND: "₫", THB: "฿", PHP: "₱", UAH: "₴", NGN: "₦", CRC: "₡",
  BRL: "R$", CAD: "CA$", AUD: "A$", NZD: "NZ$", HKD: "HK$", TWD: "NT$",
  SGD: "S$", MXN: "MX$", ZAR: "R", CHF: "CHF ", IDR: "Rp", MYR: "RM", BTC: "₿", ETH: "Ξ"
}
// Currencies conventionally written after the amount.
var CURRENCY_SUFFIX_SYMBOL = {
  PLN: "zł", SEK: "kr", NOK: "kr", DKK: "kr", ISK: "kr", CZK: "Kč", HUF: "Ft"
}

var CURRENCY_BY_NAME = {
  dollar: "USD", dollars: "USD", buck: "USD", bucks: "USD", usd: "USD",
  euro: "EUR", euros: "EUR", eur: "EUR",
  "pound sterling": "GBP", sterling: "GBP", quid: "GBP", gbp: "GBP",
  yen: "JPY", jpy: "JPY", yuan: "CNY", rmb: "CNY", renminbi: "CNY", cny: "CNY",
  rupee: "INR", rupees: "INR", inr: "INR", won: "KRW", krw: "KRW",
  rupiah: "IDR", idr: "IDR", zl: "PLN", zloty: "PLN", zlotys: "PLN", pln: "PLN",
  baht: "THB", thb: "THB", ringgit: "MYR", myr: "MYR", peso: "MXN", pesos: "MXN", mxn: "MXN",
  real: "BRL", reais: "BRL", brl: "BRL", rand: "ZAR", zar: "ZAR", lira: "TRY", try: "TRY",
  ruble: "RUB", rubles: "RUB", rouble: "RUB", roubles: "RUB", rub: "RUB",
  hryvnia: "UAH", uah: "UAH", dong: "VND", vnd: "VND", naira: "NGN", ngn: "NGN",
  dirham: "AED", aed: "AED", riyal: "SAR", sar: "SAR", shekel: "ILS", shekels: "ILS", ils: "ILS",
  franc: "CHF", francs: "CHF", chf: "CHF", krona: "SEK", sek: "SEK",
  cedi: "GHS", ghs: "GHS", lev: "BGN", bgn: "BGN", kuna: "HRK", taka: "BDT", bdt: "BDT",
  bitcoin: "BTC", btc: "BTC", ethereum: "ETH", ether: "ETH", eth: "ETH",
  solana: "SOL", sol: "SOL", ripple: "XRP", xrp: "XRP", dogecoin: "DOGE", doge: "DOGE",
  cardano: "ADA", ada: "ADA", litecoin: "LTC", ltc: "LTC", monero: "XMR", xmr: "XMR",
  polkadot: "DOT", dot: "DOT", tether: "USDT", usdt: "USDT", usdcoin: "USDC", usdc: "USDC",
  binancecoin: "BNB", bnb: "BNB", tron: "TRX", trx: "TRX", shibainu: "SHIB", shib: "SHIB",
  avalanche: "AVAX", avax: "AVAX", bitcoinCash: "BCH", bch: "BCH", stellar: "XLM", xlm: "XLM",
  cosmos: "ATOM", atom: "ATOM", filecoin: "FIL", fil: "FIL", aptos: "APT", apt: "APT",
  arbitrum: "ARB", arb: "ARB", sui: "SUI", tezos: "XTZ", xtz: "XTZ", uniswap: "UNI", uni: "UNI",
  aave: "AAVE", maker: "MKR", mkr: "MKR", chainlink: "LINK", link: "LINK"
}

// Words that are also ordinary English / unit tokens; never treat their
// lowercase spelling as a currency code.
var AMBIGUOUS_CODES = {
  ALL: 1, TRY: 1, TOP: 1, CUP: 1, PEN: 1, BOB: 1, SOS: 1, GEL: 1, MAD: 1, STD: 1,
  ANG: 1, COP: 1, MOP: 1, PAB: 1, SVC: 1, NIO: 1, CUP: 1, "CVE": 1, "SLE": 1, "SLL": 1
}

var FIAT_CODES = ("AED AFN ALL AMD ANG AOA ARS AUD AWG AZN BAM BBD BDT BGN BHD BIF BMD BND BOB BRL BSD BTN BWP BYN BZD CAD CDF CHF CLP CNY COP CRC CUP CVE CZK DJF DKK DOP DZD EGP ERN ETB EUR FJD FKP GBP GEL GHS GIP GMD GNF GTQ GYD HKD HNL HTG HUF IDR ILS INR IQD IRR ISK JMD JOD JPY KES KGS KHR KMF KPW KRW KWD KYD KZT LAK LBP LKR LRD LSL LYD MAD MDL MGA MKD MMK MNT MOP MRU MUR MVR MWK MXN MYR MZN NAD NGN NIO NOK NPR NZD OMR PAB PEN PGK PHP PKR PLN PYG QAR RON RSD RUB RWF SAR SBD SCR SDG SEK SGD SHP SLE SOS SRD SSP STN SYP SZL THB TJS TMT TND TOP TRY TTD TWD TZS UAH UGX USD UYU UZS VES VND VUV WST XAF XAG XAU XCD XDR XOF XPF YER ZAR ZMW ZWL").split(" ")

var CRYPTO_CODES = ("BTC ETH SOL XRP USDT USDC DOGE ADA BNB LTC XMR DOT TRX SHIB AVAX BCH XLM ATOM FIL APT ARB SUI XTZ UNI AAVE MKR LINK").split(" ")

var CURRENCY_CODES = {}
var CURRENCY_LOWER_CODES = {}
;(function() {
  var i, c
  for (i = 0; i < FIAT_CODES.length; i++) CURRENCY_CODES[FIAT_CODES[i]] = true
  for (i = 0; i < CRYPTO_CODES.length; i++) CURRENCY_CODES[CRYPTO_CODES[i]] = true
  for (c in CURRENCY_CODES) {
    if (!AMBIGUOUS_CODES[c]) CURRENCY_LOWER_CODES[c.toLowerCase()] = c
  }
  CURRENCY_LOWER_CODES["usd"] = "USD"
  CURRENCY_LOWER_CODES["eur"] = "EUR"
  CURRENCY_LOWER_CODES["gbp"] = "GBP"
})()

var MINOR_UNITS = {
  cents: { code: "USD", factor: 0.01, sym: "cents" },
  cent: { code: "USD", factor: 0.01, sym: "cents" },
  penny: { code: "GBP", factor: 0.01, sym: "pence" },
  pence: { code: "GBP", factor: 0.01, sym: "pence" },
  eurocent: { code: "EUR", factor: 0.01, sym: "euro cents" },
  eurocents: { code: "EUR", factor: 0.01, sym: "euro cents" }
}

function currencyUnit(code, ctx) {
  if (!CURRENCY_CODES[code]) return null
  var key = "cur:" + code
  if (ctx._curUnits && ctx._curUnits[key]) return ctx._curUnits[key]
  var factor = 1
  if (code !== "USD") {
    var rates = ctx.rates
    var r = rates ? rates[code.toLowerCase()] : null
    if (typeof r !== "number" || !(r > 0)) fail("No exchange rate for " + code, "rates")
    factor = 1 / r
  }
  var unit = { id: code, sym: code, d: D_CURRENCY, factor: factor, prefix: "", temp: false, currency: code, virtual: true }
  if (!ctx._curUnits) ctx._curUnits = {}
  ctx._curUnits[key] = unit
  return unit
}

function minorUnit(name, ctx) {
  var info = MINOR_UNITS[name]
  if (!info) return null
  // Resolve the underlying currency so missing rates are reported.
  var base = currencyUnit(info.code, ctx)
  var key = "minor:" + name
  if (ctx._curUnits && ctx._curUnits[key]) return ctx._curUnits[key]
  // factor is base USD per one minor unit
  var unit = { id: name, sym: info.sym, d: D_CURRENCY, factor: info.factor * base.factor, prefix: "", temp: false, currency: null, minor: name, virtual: true }
  if (!ctx._curUnits) ctx._curUnits = {}
  ctx._curUnits[key] = unit
  return unit
}

function cryptoMinorUnit(name, ctx) {
  // "sats"/"satoshi" = 1e-8 BTC, priced off BTC's rate.
  if (name !== "sats" && name !== "satoshi" && name !== "satoshis") return null
  var btc = currencyUnit("BTC", ctx)
  var key = "sats"
  if (ctx._curUnits && ctx._curUnits[key]) return ctx._curUnits[key]
  var unit = { id: "sats", sym: "sats", d: D_CURRENCY, factor: btc.factor * 1e-8, prefix: "", temp: false, currency: null, minor: "sats", virtual: true }
  if (!ctx._curUnits) ctx._curUnits = {}
  ctx._curUnits[key] = unit
  return unit
}

// Resolve a currency alias token (not a unit symbol like $ which the
// tokenizer turns into an identifier already present in CURRENCY_SYMBOLS).
function lookupCurrency(name, ctx) {
  if (!name) return null
  var code = null
  if (Object.prototype.hasOwnProperty.call(CURRENCY_BY_NAME, name)) code = CURRENCY_BY_NAME[name]
  else if (Object.prototype.hasOwnProperty.call(CURRENCY_BY_NAME, name.toLowerCase())) code = CURRENCY_BY_NAME[name.toLowerCase()]
  else if (Object.prototype.hasOwnProperty.call(CURRENCY_SYMBOLS, name)) code = CURRENCY_SYMBOLS[name]
  else if (/^[A-Z]{3}$/.test(name) && CURRENCY_CODES[name]) code = name
  else if (CURRENCY_LOWER_CODES[name.toLowerCase()]) code = CURRENCY_LOWER_CODES[name.toLowerCase()]
  if (code) return currencyUnit(code, ctx)
  var lower = name.toLowerCase()
  if (MINOR_UNITS[lower]) return minorUnit(lower, ctx)
  if (lower === "sats" || lower === "satoshi") return cryptoMinorUnit(lower, ctx)
  return null
}

// ---------------------------------------------------------------------------
// Displays and quantities

function normExp(e) {
  if (Math.abs(e - Math.round(e)) < 1e-9) return Math.round(e)
  return Number(cleanFloat(e))
}

function isQty(x) { return !!x && typeof x === "object" && x.t === "q" }
function isPct(x) { return !!x && typeof x === "object" && x.t === "pct" }
function isTempUnit(x) { return !!x && typeof x === "object" && x.t === "tu" }

function scalarize(x) { return isPct(x) ? x.v : x }

function cloneQty(q) { return { t: "q", v: q.v, d: q.d, disp: q.disp, conv: !!q.conv } }

function cloneParts(parts) {
  var out = {}
  for (var k in parts) out[k] = parts[k]
  return out
}

function powerSym(sym, exp) {
  if (Math.abs(exp - 1) < 1e-9) return sym
  if (Math.abs(exp - Math.round(exp)) < 1e-9) return sym + superscript(Math.round(exp))
  return sym + "^" + cleanFloat(exp)
}

function dispSymbol(disp) {
  if (disp.temp) return disp.temp.sym
  var pos = []
  var neg = []
  for (var k in disp.parts) {
    var e = disp.parts[k]
    if (Math.abs(e) < 1e-12) continue
    if (e > 0) pos.push(powerSym(k, e))
    else neg.push(powerSym(k, -e))
  }
  var top = pos.length ? pos.join("·") : "1"
  if (!neg.length) return top
  if (neg.length === 1) return top + "/" + neg[0]
  return top + "/(" + neg.join("·") + ")"
}

function currencyFromParts(parts) {
  var cur = null
  for (var k in parts) {
    if (CURRENCY_CODES[k] && Math.abs(parts[k] - 1) < 1e-9) {
      if (cur) return null
      cur = k
    }
  }
  return cur
}

function singleDisplay(unit) {
  var parts = {}
  parts[unit.sym] = 1
  var disp = { f: unit.factor, parts: parts }
  if (unit.temp) disp.temp = unit
  if (unit.currency) disp.cur = unit.currency
  if (unit.minor) { disp.minor = unit.minor; disp.cur = null }
  return disp
}

function composeDisplay(a, b, sign) {
  if (a.temp || b.temp) fail("Temperature units can only be converted")
  var parts = {}
  var k
  for (k in a.parts) parts[k] = a.parts[k]
  for (k in b.parts) {
    var e = (parts[k] || 0) + sign * b.parts[k]
    if (Math.abs(e) < 1e-12) delete parts[k]
    else parts[k] = e
  }
  var disp = { f: a.f * (sign > 0 ? b.f : 1 / b.f), parts: parts }
  var cur = currencyFromParts(parts)
  if (cur) disp.cur = cur
  return disp
}

function invertDisplay(disp) {
  if (disp.temp) fail("Temperature units can only be converted")
  var parts = {}
  for (var k in disp.parts) parts[k] = -disp.parts[k]
  var out = { f: 1 / disp.f, parts: parts }
  var cur = currencyFromParts(parts)
  if (cur) out.cur = cur
  return out
}

function powerDisplay(disp, n) {
  if (disp.temp) fail("Temperature units can only be converted")
  var parts = {}
  for (var k in disp.parts) {
    var e = normExp(disp.parts[k] * n)
    if (Math.abs(e) > 1e-12) parts[k] = e
  }
  var out = { f: Math.pow(disp.f, n), parts: parts }
  var cur = currencyFromParts(parts)
  if (cur) out.cur = cur
  return out
}

function makeUnitQty(amount, unit) {
  if (unit.temp) {
    return {
      t: "q", v: (amount + unit.pre) * unit.factor, d: unit.d,
      disp: { f: unit.factor, parts: singlePart(unit.sym), temp: unit }
    }
  }
  return { t: "q", v: amount * unit.factor, d: unit.d, disp: singleDisplay(unit) }
}

function singlePart(sym) {
  var p = {}
  p[sym] = 1
  return p
}

function dispValue(q) {
  if (q.disp.temp) return q.v / q.disp.temp.factor - q.disp.temp.pre
  return q.v / q.disp.f
}

function isPureCurrencyQty(q) {
  if (!isQty(q) || q.disp.temp) return false
  var keys = Object.keys(q.d)
  return keys.length === 1 && keys[0] === "currency" && q.d.currency === 1 && !!q.disp.cur && !q.disp.minor
}

function isPureTimeQty(q) {
  if (!isQty(q)) return false
  var keys = Object.keys(q.d)
  return keys.length === 1 && keys[0] === "time" && q.d.time === 1 && !q.disp.temp
}

var BASE_UNIT_SYMBOL = {
  length: "m", mass: "kg", time: "s", temperature: "K", data: "bit", angle: "rad",
  currency: "USD", current: "A", substance: "mol"
}

function dimLabel(d) {
  var parts = {}
  for (var k in d) parts[BASE_UNIT_SYMBOL[k] || k] = d[k]
  return dispSymbol({ parts: parts, f: 1 })
}

// ---------------------------------------------------------------------------
// Formatting

function roundHalf(x) {
  return x >= 0 ? Math.floor(x + 0.5 + 1e-12) : -Math.floor(-x + 0.5 + 1e-12)
}

function fixed2(x) {
  var r = roundHalf(x * 100) / 100
  if (r === 0) r = 0
  var s = r.toFixed(2)
  if (s === "-0.00") s = "0.00"
  return s
}

function groupDecimalString(s, group) {
  var neg = s.charAt(0) === "-"
  if (neg) s = s.slice(1)
  var dot = s.indexOf(".")
  var intPart = dot < 0 ? s : s.slice(0, dot)
  var frac = dot < 0 ? "" : s.slice(dot)
  if (group) intPart = groupInteger(intPart)
  return (neg ? "-" : "") + intPart + frac
}

function formatCurrency(value, code, group) {
  var neg = value < 0
  var abs = Math.abs(value)
  var sym = CURRENCY_DISPLAY_SYMBOL[code] || null
  var suffix = CURRENCY_SUFFIX_SYMBOL[code] || null
  var numStr
  if (abs !== 0 && abs < 0.005) {
    // Sub-cent amounts keep precision and fall back to the ISO code.
    numStr = groupDecimalString(numberToPlainString(Number(abs.toPrecision(4))), group)
    return (neg ? "-" : "") + numStr + " " + code
  }
  numStr = groupDecimalString(fixed2(abs), group)
  if (sym) return (neg ? "-" : "") + sym + numStr
  if (suffix) return (neg ? "-" : "") + numStr + " " + suffix
  return (neg ? "-" : "") + numStr + " " + code
}

function formatCurrencyPlain(value, code) {
  var abs = Math.abs(value)
  var neg = value < 0
  if (abs !== 0 && abs < 0.005) return (neg ? "-" : "") + numberToPlainString(Number(abs.toPrecision(4)))
  var s = fixed2(abs)
  if (s === "0.00" && abs !== 0) s = "0"
  return (neg ? "-" : "") + s
}

function durationNumber(x) {
  var c = cleanFloat(x)
  if (c === null) return String(x)
  return formatNumber(c, false)
}

function durationUnit(n, singular, pluralShort) {
  return " " + (Math.abs(n - 1) < 1e-12 ? singular : pluralShort)
}

// "1 hour 30 min", "22 hours 13 min 20 s", "4 hours"
function formatDuration(seconds) {
  var neg = seconds < 0
  var s = Math.abs(seconds)
  var out
  if (s < 1e-9) return "0 s"
  if (s >= 3600 - 1e-9) {
    var h = Math.floor(s / 3600 + 1e-12)
    var rem = s - h * 3600
    var m = Math.floor(rem / 60 + 1e-9)
    var sec = rem - m * 60
    if (Math.abs(sec) < 1e-6) sec = 0
    else sec = cleanFloat(sec)
    out = durationNumber(h) + (h === 1 ? " hour" : " hours")
    if (m > 0 || sec > 0) out += " " + m + " min"
    if (sec > 0) out += " " + durationNumber(sec) + " s"
  } else if (s >= 60 - 1e-9) {
    var mm = Math.floor(s / 60 + 1e-12)
    var ss = s - mm * 60
    if (Math.abs(ss) < 1e-6) ss = 0
    else ss = cleanFloat(ss)
    out = mm + " min"
    if (ss > 0) out += " " + durationNumber(ss) + " s"
  } else {
    out = durationNumber(cleanFloat(s)) + " s"
  }
  return (neg ? "-" : "") + out
}

var DIM_NAMES = {
  "length:1": "length", "mass:1": "mass", "time:1": "time", "temperature:1": "temperature",
  "angle:1": "angle", "data:1": "data", "currency:1": "currency", "substance:1": "substance"
}

// Turn an evaluated value into the public result payload.
function valueToResult(val, ctx) {
  if (val === null || val === undefined) return null
  var raw = ctx.rawInput || ""
  if (isPct(val)) val = val.v
  if (typeof val === "number") {
    var c = cleanFloat(val)
    if (c === null) fail("Result is not a finite number", "math")
    return {
      answer: formatNumber(c, true), plain: numberToPlainString(c), chain: numberToPlainString(c),
      kind: "number", conv: false
    }
  }
  if (isTempUnit(val)) fail("Missing value for temperature unit", "incomplete")
  if (!isQty(val)) fail("Unsupported value", "incomplete")
  var q = val
  var sym = dispSymbol(q.disp)
  // Pure currency: format with its symbol and always two decimals.
  if (isPureCurrencyQty(q)) {
    var cv = q.v / q.disp.f
    if (cleanFloat(cv) === null) fail("Result is not finite", "math")
    var plainCur = formatCurrencyPlain(cv, q.disp.cur)
    return {
      answer: formatCurrency(cv, q.disp.cur, true), plain: plainCur,
      chain: plainCur + " " + q.disp.cur.toLowerCase(), kind: "currency", conv: !!q.conv,
      cur: q.disp.cur
    }
  }
  // Durations without an explicit target read naturally ("2 hours 25 min").
  if (isPureTimeQty(q) && !q.conv) {
    var dur = formatDurationFor(q)
    return { answer: dur, plain: dur, chain: dur, kind: "duration", conv: false }
  }
  var v = dispValue(q)
  var cleaned = cleanFloat(v)
  if (cleaned === null) fail("Result is not a finite number", "math")
  var grouped = formatNumber(cleaned, true)
  var plain = numberToPlainString(cleaned)
  var suffix = q.disp.minor ? q.disp.minor : dispSymbol(q.disp)
  if (!q.disp.minor && !q.disp.temp && !q.disp.cur) {
    // Single time units read as words ("1.5 hours", "120 minutes").
    var pkeys = Object.keys(q.disp.parts)
    if (pkeys.length === 1 && Math.abs(q.disp.parts[pkeys[0]] - 1) < 1e-9) {
      var su = lookupUnit(pkeys[0], null)
      if (su && su.d && dimEq(su.d, D_TIME) && TIME_UNIT_LABELS[su.id]) {
        suffix = timeUnitLabel(su, cleaned)
        sym = suffix
      }
    }
  }
  var ans = grouped + (suffix ? " " + suffix : "")
  var ch = plain + (suffix ? " " + suffix : "")
  return {
    answer: ans, plain: plain, chain: ch,
    kind: "unit", conv: !!q.conv, unit: sym, rawValue: cleaned
  }
}

function formatDurationFor(q) {
  if (q.disp.minor) return null
  var keys = Object.keys(q.disp.parts)
  if (keys.length === 1 && Math.abs(q.disp.parts[keys[0]] - 1) < 1e-9) {
    var key = keys[0]
    // Seconds / minutes / hours decompose into h/min/s; larger calendar-ish
    // units read naturally in the unit the user typed.
    if (key === "d") {
      var ds = Math.abs(q.v), dneg = q.v < 0
      var wholeDays = Math.floor(ds / 86400 + 1e-9)
      var dayRem = ds - wholeDays * 86400
      if (dayRem > 1e-6) {
        var dout = (wholeDays ? formatNumber(wholeDays, true) + (wholeDays === 1 ? " day " : " days ") : "") + formatDuration(dayRem)
        return (dneg ? "-" : "") + dout
      }
    }
    if (key !== "s" && key !== "min" && key !== "h") {
      var val = cleanFloat(q.v / q.disp.f)
      var unit = lookupUnit(key, null)
      var label = unit ? timeUnitLabel(unit, val) : key
      return formatNumber(val, true) + " " + label
    }
  }
  return formatDuration(q.v)
}

// ---------------------------------------------------------------------------
// Arithmetic

function coerceNumberToQty(n, ref) {
  if (ref.disp.temp) fail("Temperature units can only be converted")
  return { t: "q", v: n * ref.disp.f, d: ref.d, disp: ref.disp }
}

function scaleQty(q, n) {
  if (q.disp.temp) fail("Temperature units can only be converted")
  return { t: "q", v: q.v * n, d: q.d, disp: q.disp, conv: !!q.conv }
}

function applyAdd(a, b, op, keepLeft) {
  var sign = op === "-" ? -1 : 1
  if (isPct(a)) a = a.v
  if (isPct(b)) {
    var k = 1 + sign * b.v
    if (typeof a === "number") return a * k
    if (isQty(a)) return scaleQty(a, k)
    fail("Invalid percentage", "incomplete")
  }
  if (typeof a === "number" && typeof b === "number") return a + sign * b
  if (isTempUnit(a) || isTempUnit(b)) fail("Temperature units can only be converted")
  if (typeof a === "number" && isQty(b)) a = coerceNumberToQty(a, b)
  if (isQty(a) && typeof b === "number") b = coerceNumberToQty(b, a)
  if (isQty(a) && isQty(b)) {
    if (!dimEq(a.d, b.d)) fail("Cannot combine " + dimLabel(a.d) + " and " + dimLabel(b.d), "math")
    var disp = keepLeft ? a.disp : b.disp
    var v = a.v + sign * b.v
    if (dimIsEmpty(a.d)) return v / disp.f
    return { t: "q", v: v, d: a.d, disp: disp }
  }
  fail("Invalid addition", "incomplete")
}

function applyMul(a, b) {
  a = scalarize(a)
  b = scalarize(b)
  if (typeof a === "number" && typeof b === "number") return a * b
  if (typeof a === "number" && isTempUnit(b)) return makeUnitQty(a, b.unit)
  if (isTempUnit(a) || isTempUnit(b)) fail("Temperature units can only be converted")
  if (typeof a === "number" && isQty(b)) return scaleQty(b, a)
  if (isQty(a) && typeof b === "number") return scaleQty(a, b)
  if (isQty(a) && isQty(b)) {
    var d = dimAdd(a.d, b.d, 1)
    var v = a.v * b.v
    var disp = composeDisplay(a.disp, b.disp, 1)
    if (dimIsEmpty(d)) return v / disp.f
    return { t: "q", v: v, d: d, disp: disp }
  }
  fail("Invalid multiplication", "incomplete")
}

function applyDiv(a, b) {
  a = scalarize(a)
  b = scalarize(b)
  if (typeof b === "number" && b === 0) fail("Division by zero", "math")
  if (isQty(b) && b.v === 0) fail("Division by zero", "math")
  if (typeof a === "number" && typeof b === "number") return a / b
  if (isTempUnit(a) || isTempUnit(b)) fail("Temperature units can only be converted")
  if (isQty(a) && typeof b === "number") return scaleQty(a, 1 / b)
  if (typeof a === "number" && isQty(b)) {
    var dinv = dimScale(b.d, -1)
    var vinv = a / b.v
    var dinvDisp = invertDisplay(b.disp)
    if (dimIsEmpty(dinv)) return vinv / dinvDisp.f
    return { t: "q", v: vinv, d: dinv, disp: dinvDisp }
  }
  if (isQty(a) && isQty(b)) {
    var d = dimAdd(a.d, b.d, -1)
    var v = a.v / b.v
    var disp = composeDisplay(a.disp, b.disp, -1)
    if (dimIsEmpty(d)) return v / disp.f
    return { t: "q", v: v, d: d, disp: disp }
  }
  fail("Invalid division", "incomplete")
}

function applyMod(a, b) {
  a = scalarize(a)
  b = scalarize(b)
  if (typeof a !== "number" || typeof b !== "number") fail("mod works on plain numbers", "math")
  if (b === 0) fail("Division by zero", "math")
  return a % b
}

function applyPow(a, b) {
  a = scalarize(a)
  b = scalarize(b)
  if (isQty(b)) {
    if (dimIsEmpty(b.d)) b = b.v / b.disp.f
    else fail("Exponent must be dimensionless", "math")
  }
  if (typeof b !== "number") fail("Invalid exponent", "incomplete")
  if (typeof a === "number") {
    if (a === 0 && b < 0) fail("Division by zero", "math")
    if (a < 0 && Math.abs(b - Math.round(b)) > 1e-12) fail("Complex result", "math")
    return Math.pow(a, b)
  }
  if (isQty(a)) {
    if (a.disp.temp) fail("Temperature units can only be converted")
    var d = dimScale(a.d, b)
    var v = Math.pow(a.v, b)
    if (!isFinite(v) || isNaN(v)) fail("Result is not a finite number", "math")
    var disp = powerDisplay(a.disp, b)
    if (dimIsEmpty(d)) return v / disp.f
    return { t: "q", v: v, d: d, disp: disp }
  }
  fail("Invalid power", "incomplete")
}

function applyNegate(x) {
  if (isPct(x)) return { t: "pct", v: -x.v }
  if (typeof x === "number") return -x
  if (isQty(x)) {
    if (x.disp.temp) {
      var tv = x.v / x.disp.temp.factor - x.disp.temp.pre
      return makeUnitQty(-tv, x.disp.temp)
    }
    var q = cloneQty(x)
    q.v = -x.v
    return q
  }
  fail("Invalid negation", "incomplete")
}

function factorial(n) {
  if (typeof n !== "number" || n < 0 || Math.abs(n - Math.round(n)) > 1e-12 || n > 170) {
    fail("Factorial needs a whole number from 0 to 170", "math")
  }
  var r = 1
  for (var i = 2; i <= n; i++) r *= i
  return r
}

function roundTo(x, digits) {
  var d = digits || 0
  var f = Math.pow(10, d)
  return roundHalf(x * f) / f
}

// ---------------------------------------------------------------------------
// Functions

function asNumber(x, what) {
  x = scalarize(x)
  if (typeof x === "number") return x
  if (isQty(x) && dimIsEmpty(x.d)) return x.v / x.disp.f
  fail((what || "Function") + " expects a plain number", "math")
}

function asAngleRadians(x) {
  x = scalarize(x)
  if (typeof x === "number") return x
  if (isQty(x) && dimEq(x.d, D_ANGLE)) return x.v
  fail("Trigonometry expects a number (radians) or an angle", "math")
}

function unaryQtyFunc(x, fn) {
  x = scalarize(x)
  if (typeof x === "number") return fn(x)
  if (isQty(x)) {
    if (x.disp.temp) fail("Temperature units can only be converted")
    var q = cloneQty(x)
    q.v = fn(x.v)
    if (typeof q.v !== "number" || isNaN(q.v)) fail("Result is not a finite number", "math")
    return q
  }
  fail("Invalid argument", "incomplete")
}

function displayRoundFunc(x, digits) {
  x = scalarize(x)
  if (typeof x === "number") return roundTo(x, digits)
  if (isQty(x)) {
    if (x.disp.temp) {
      var tv = x.v / x.disp.temp.factor - x.disp.temp.pre
      var tr = roundTo(tv, digits)
      return { t: "q", v: (tr + x.disp.temp.pre) * x.disp.temp.factor, d: x.d, disp: x.disp }
    }
    var dv = x.v / x.disp.f
    var rv = roundTo(dv, digits)
    return { t: "q", v: rv * x.disp.f, d: x.d, disp: x.disp }
  }
  fail("Invalid argument", "incomplete")
}

function rootQty(x, n, fn) {
  x = scalarize(x)
  if (typeof x === "number") return fn(x)
  if (isQty(x)) {
    if (x.disp.temp) fail("Temperature units can only be converted")
    var out = {}
    for (var k in x.d) {
      var e = x.d[k] / n
      if (Math.abs(e - Math.round(e)) > 1e-9) fail("Cannot take that root of " + dimLabel(x.d), "math")
      out[k] = normExp(e)
    }
    var parts = {}
    for (var p in x.disp.parts) {
      var pe = x.disp.parts[p] / n
      if (Math.abs(pe - Math.round(pe)) < 1e-9) pe = Math.round(pe)
      if (Math.abs(pe) > 1e-12) parts[p] = pe
    }
    var v = fn(x.v)
    if (isNaN(v)) fail("Result is not a finite number", "math")
    var disp = { f: Math.pow(x.disp.f, 1 / n), parts: parts }
    var cur = currencyFromParts(parts)
    if (cur) disp.cur = cur
    if (dimIsEmpty(out)) return v / disp.f
    return { t: "q", v: v, d: out, disp: disp }
  }
  fail("Invalid argument", "incomplete")
}

function aggregateFunction(name, args) {
  if (args.length === 0) fail(name + " needs at least one value", "math")
  var i, first = scalarize(args[0])
  if (name === "count") return args.length
  if (name === "gcd" || name === "lcm") {
    var nums = []
    for (i = 0; i < args.length; i++) {
      var n = asNumber(args[i], name)
      if (Math.abs(n - Math.round(n)) > 1e-9) fail(name + " needs whole numbers", "math")
      nums.push(Math.round(n))
    }
    function gcd2(a, b) { a = Math.abs(a); b = Math.abs(b); while (b) { var t = a % b; a = b; b = t } return a }
    var acc = nums[0]
    for (i = 1; i < nums.length; i++) {
      if (name === "gcd") acc = gcd2(acc, nums[i])
      else acc = Math.abs(acc * nums[i]) / (gcd2(acc, nums[i]) || 1)
    }
    return acc
  }
  // All plain numbers?
  var allNumbers = true
  for (i = 0; i < args.length; i++) if (typeof scalarize(args[i]) !== "number") allNumbers = false
  if (allNumbers) {
    var vals = []
    for (i = 0; i < args.length; i++) vals.push(scalarize(args[i]))
    if (name === "min") return Math.min.apply(Math, vals)
    if (name === "max") return Math.max.apply(Math, vals)
    if (name === "sum") { var s = 0; for (i = 0; i < vals.length; i++) s += vals[i]; return s }
    if (name === "avg" || name === "mean" || name === "average") { var a = 0; for (i = 0; i < vals.length; i++) a += vals[i]; return a / vals.length }
    if (name === "median") {
      var sorted = vals.slice().sort(function(x, y) { return x - y })
      var mid = Math.floor(sorted.length / 2)
      return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
    }
    if (name === "hypot") return Math.hypot.apply(Math, vals)
  }
  // Quantities (or a mix) — every argument must be a compatible quantity.
  var qtys = []
  for (i = 0; i < args.length; i++) {
    var v = scalarize(args[i])
    if (!isQty(v)) fail(name + " cannot mix units and plain numbers", "math")
    if (v.disp.temp) fail(name + " does not accept temperatures", "math")
    if (!dimEq(v.d, qtys.length ? qtys[0].d : v.d)) fail(name + " needs arguments in the same unit", "math")
    qtys.push(v)
  }
  var ref = qtys[0]
  if (name === "min" || name === "max") {
    var best = qtys[0]
    for (i = 1; i < qtys.length; i++) {
      if ((name === "min" && qtys[i].v < best.v) || (name === "max" && qtys[i].v > best.v)) best = qtys[i]
    }
    return cloneQty(best)
  }
  if (name === "sum" || name === "avg" || name === "mean" || name === "average") {
    var total = 0
    for (i = 0; i < qtys.length; i++) total += qtys[i].v
    if (name !== "sum") total /= qtys.length
    return { t: "q", v: total, d: ref.d, disp: ref.disp }
  }
  if (name === "hypot") {
    var sq = 0
    for (i = 0; i < qtys.length; i++) sq += qtys[i].v * qtys[i].v
    return { t: "q", v: Math.sqrt(sq), d: ref.d, disp: ref.disp }
  }
  if (name === "median") {
    var order = qtys.slice().sort(function(x, y) { return x.v - y.v })
    var m = Math.floor(order.length / 2)
    if (order.length % 2) return cloneQty(order[m])
    return { t: "q", v: (order[m - 1].v + order[m].v) / 2, d: ref.d, disp: ref.disp }
  }
  fail(name + " is not supported for units", "math")
}

var FUNCTIONS = {
  sqrt: 1, cbrt: 1, abs: 1, round: 1, floor: 1, ceil: 1, trunc: 1, sign: 1, fact: 1,
  exp: 1, ln: 1, log: 1, log2: 1, log10: 1, sin: 1, cos: 1, tan: 1, cot: 1, csc: 1, sec: 1,
  asin: 1, acos: 1, atan: 1, atan2: 1, sinh: 1, cosh: 1, tanh: 1, coth: 1, csch: 1, sech: 1,
  asinh: 1, acosh: 1, atanh: 1, pow: 1, mod: 1, hypot: 1, min: 1, max: 1, sum: 1, avg: 1,
  mean: 1, average: 1, median: 1, count: 1, gcd: 1, lcm: 1, root: 1
}

function callFunction(name, args) {
  var n = args.length
  function need(count) {
    if (n !== count) fail(name + " expects " + count + " argument" + (count === 1 ? "" : "s"), "math")
  }
  if (name === "sqrt") { need(1); return rootQty(args[0], 2, function(x) { if (x < 0) fail("Square root of a negative number", "math"); return Math.sqrt(x) }) }
  if (name === "cbrt") { need(1); return rootQty(args[0], 3, function(x) { return Math.cbrt ? Math.cbrt(x) : (x < 0 ? -Math.pow(-x, 1 / 3) : Math.pow(x, 1 / 3)) }) }
  if (name === "root") {
    need(2)
    var rn = asNumber(args[1], "root")
    if (rn === 0) fail("root degree cannot be 0", "math")
    return rootQty(args[0], rn, function(x) {
      if (x < 0) {
        if (Math.abs(rn - Math.round(rn)) > 1e-9 || Math.round(rn) % 2 === 0) fail("Even root of a negative number", "math")
        return -Math.pow(-x, 1 / rn)
      }
      return Math.pow(x, 1 / rn)
    })
  }
  if (name === "abs") { need(1); return unaryQtyFunc(args[0], function(x) { return Math.abs(x) }) }
  if (name === "floor") { need(1); return displayRoundMode(args[0], Math.floor) }
  if (name === "ceil") { need(1); return displayRoundMode(args[0], Math.ceil) }
  if (name === "trunc") { need(1); return displayRoundMode(args[0], Math.trunc || function(x) { return x < 0 ? Math.ceil(x) : Math.floor(x) }) }
  if (name === "sign") { need(1); return unaryQtyFunc(args[0], function(x) { return x > 0 ? 1 : (x < 0 ? -1 : 0) }) }
  if (name === "round") {
    if (n !== 1 && n !== 2) fail("round expects 1 or 2 arguments", "math")
    var digits = n === 2 ? asNumber(args[1], "round") : 0
    if (Math.abs(digits - Math.round(digits)) > 1e-9) fail("round digits must be whole", "math")
    return displayRoundFunc(args[0], Math.round(digits))
  }
  if (name === "fact") { need(1); return factorial(asNumber(args[0], "fact")) }
  if (name === "exp") { need(1); return unaryQtyFunc(args[0], Math.exp) }
  if (name === "ln") { need(1); return unaryQtyFunc(args[0], function(x) { if (x <= 0) fail("Logarithm needs a positive number", "math"); return Math.log(x) }) }
  if (name === "log10") { need(1); return unaryQtyFunc(args[0], function(x) { if (x <= 0) fail("Logarithm needs a positive number", "math"); return Math.log(x) / Math.LN10 }) }
  if (name === "log2") { need(1); return unaryQtyFunc(args[0], function(x) { if (x <= 0) fail("Logarithm needs a positive number", "math"); return Math.log(x) / Math.LN2 }) }
  if (name === "log") {
    if (n !== 1 && n !== 2) fail("log expects 1 or 2 arguments", "math")
    var lx = asNumber(args[0], "log")
    if (lx <= 0) fail("Logarithm needs a positive number", "math")
    if (n === 1) return Math.log(lx) / Math.LN10
    var lb = asNumber(args[1], "log")
    if (lb <= 0 || lb === 1) fail("Invalid logarithm base", "math")
    return Math.log(lx) / Math.log(lb)
  }
  // Trig: plain numbers are radians; angle quantities convert to radians.
  if (name === "sin" || name === "cos" || name === "tan" || name === "cot" || name === "csc" || name === "sec") {
    need(1)
    var ang = asAngleRadians(args[0])
    var sv = Math.sin(ang), cv = Math.cos(ang), tv = Math.tan(ang)
    if (name === "sin") return Math.abs(sv) < 1e-15 ? 0 : sv
    if (name === "cos") return Math.abs(cv) < 1e-15 ? 0 : cv
    if (name === "tan") { if (Math.abs(cv) < 1e-12) fail("tan is undefined here", "math"); return Math.abs(tv) < 1e-15 ? 0 : tv }
    if (name === "cot") { if (Math.abs(sv) < 1e-12) fail("cot is undefined here", "math"); return cv / sv }
    if (name === "csc") { if (Math.abs(sv) < 1e-12) fail("csc is undefined here", "math"); return 1 / sv }
    if (Math.abs(cv) < 1e-12) fail("sec is undefined here", "math")
    return 1 / cv
  }
  if (name === "asin" || name === "acos" || name === "atan" || name === "atan2") {
    if (name === "atan2") {
      need(2)
      var ay = asNumber(args[0], "atan2"), ax = asNumber(args[1], "atan2")
      return Math.atan2(ay, ax)
    }
    need(1)
    var xv = asNumber(args[0], name)
    if ((name === "asin" || name === "acos") && (xv < -1 || xv > 1)) fail(name + " expects a value from -1 to 1", "math")
    if (name === "asin") return Math.asin(xv)
    if (name === "acos") return Math.acos(xv)
    return Math.atan(xv)
  }
  if (name === "sinh" || name === "cosh" || name === "tanh" || name === "coth" || name === "csch" || name === "sech") {
    need(1)
    var hx = asNumber(args[0], name)
    var sh = Math.sinh(hx), ch = Math.cosh(hx)
    if (name === "sinh") return sh
    if (name === "cosh") return ch
    if (name === "tanh") return Math.tanh(hx)
    if (name === "coth") { if (sh === 0) fail("coth is undefined here", "math"); return ch / sh }
    if (name === "csch") { if (sh === 0) fail("csch is undefined here", "math"); return 1 / sh }
    return 1 / ch
  }
  if (name === "asinh" || name === "acosh" || name === "atanh") {
    need(1)
    var ix = asNumber(args[0], name)
    if (name === "acosh") { if (ix < 1) fail("acosh expects a value >= 1", "math"); return Math.acosh(ix) }
    if (name === "atanh") { if (ix <= -1 || ix >= 1) fail("atanh expects a value between -1 and 1", "math"); return Math.atanh(ix) }
    return Math.asinh(ix)
  }
  if (name === "pow") { need(2); return applyPow(args[0], args[1]) }
  if (name === "mod") { need(2); return applyMod(args[0], args[1]) }
  if (name === "min" || name === "max" || name === "sum" || name === "avg" || name === "mean" || name === "average" ||
      name === "median" || name === "count" || name === "hypot" || name === "gcd" || name === "lcm") {
    return aggregateFunction(name, args)
  }
  fail("Unknown function " + name, "incomplete")
}

// Round a number, or a quantity in its own display unit (temperature in its
// own scale), using floor/ceil/trunc.
function displayRoundMode(x, fn) {
  x = scalarize(x)
  if (typeof x === "number") return fn(x)
  if (isQty(x)) {
    if (x.disp.temp) {
      var tv = x.v / x.disp.temp.factor - x.disp.temp.pre
      var tr = fn(tv + 1e-12)
      return { t: "q", v: (tr + x.disp.temp.pre) * x.disp.temp.factor, d: x.d, disp: x.disp }
    }
    var dv = x.v / x.disp.f
    return { t: "q", v: fn(dv + 1e-12) * x.disp.f, d: x.d, disp: x.disp }
  }
  fail("Invalid argument", "incomplete")
}

// ---------------------------------------------------------------------------
// Tokenizer

var CURRENCY_SYMBOL_CHARS = "$€£¥₹₩₽₺₪₫฿₱₴₦₡₿"

function normalizeInput(src, ctx) {
  var s = String(src == null ? "" : src)
  s = s.replace(/[\u00d7\u22c5]/g, "*").replace(/[\u00f7]/g, "/")
  s = s.replace(/[\u2212\u2013\u2014]/g, "-")
  s = s.replace(/\*\*/g, "^")
  s = s.replace(/\u00b2/g, "^2").replace(/\u00b3/g, "^3")
  // Unicode minus/plus variants inside numbers
  s = s.replace(/\u2044/g, "/")
  return expandShorthand(s)
}

// "$1K" / "USD1K" / "2.5M" / "10k" magnitude shorthand.
function expandShorthand(s) {
  s = s.replace(/\b([A-Z]{3})(?=\d)/g, "$1 ")
  s = s.replace(/\b(\d+(?:\.\d+)?)([kKMBT])\b/g, function(m, num, suf) {
    var mult = (suf === "k" || suf === "K") ? 1e3 : suf === "M" ? 1e6 : suf === "B" ? 1e9 : 1e12
    return "(" + num + "*" + mult + ")"
  })
  return s
}

function isDigit(ch) { return ch >= "0" && ch <= "9" }
function isLetterChar(code) {
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122) ||
    (code >= 0xc0 && code <= 0x2ff) || (code >= 0x370 && code <= 0x3ff) ||
    (code >= 0x400 && code <= 0x4ff) || code === 0x5f
}
function isWordChar(ch) {
  var c = ch.charCodeAt(0)
  return isLetterChar(c) || isDigit(ch)
}

function tokenize(src, ctx) {
  var s = normalizeInput(src, ctx)
  var toks = []
  var i = 0
  var n = s.length
  while (i < n) {
    var ch = s.charAt(i)
    if (/\s/.test(ch)) { i++; continue }
    var code = ch.charCodeAt(0)
    if (isDigit(ch) || (ch === "." && isDigit(s.charAt(i + 1)))) {
      var rest = s.slice(i)
      var m = /^(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(rest)
      if (!m) fail("Bad number", "syntax")
      toks.push({ t: "num", v: Number(m[0].replace(/,/g, "")) })
      i += m[0].length
      continue
    }
    if (CURRENCY_SYMBOL_CHARS.indexOf(ch) >= 0) {
      toks.push({ t: "id", v: ch, cur: true })
      i++
      continue
    }
    if (ch === "\u2032" || ch === "'") { toks.push({ t: "prime", v: 1 }); i++; continue }
    if (ch === "\u2033" || ch === '"') { toks.push({ t: "prime", v: 2 }); i++; continue }
    if (ch === "(" || ch === "[") { toks.push({ t: "lp" }); i++; continue }
    if (ch === ")" || ch === "]") { toks.push({ t: "rp" }); i++; continue }
    if (ch === ",") { toks.push({ t: "comma" }); i++; continue }
    if ("+-*/^!%".indexOf(ch) >= 0) { toks.push({ t: "op", v: ch }); i++; continue }
    if (ch === ":" || ch === "=" || ch === "<" || ch === ">" || ch === "&" || ch === "|" || ch === "@" || ch === "#") {
      fail("Unsupported symbol " + ch, "syntax")
    }
    if (isLetterChar(code) || ch === "\u00b0" || ch === "\u00b5") {
      var j = i + 1
      while (j < n) {
        var c2 = s.charAt(j)
        if (c2 === "\u00d7" || c2 === "\u00f7" || c2 === "\u2212") break
        if (!isWordChar(c2) && c2 !== "\u00b0" && c2 !== "\u00b5" && c2 !== "\u03c0" && c2 !== "\u03c4" && c2 !== "\u03c6") break
        j++
      }
      var word = s.slice(i, j)
      i = j
      // "20kg" splits into number and word already; "2e3" stays number.
      // Leading currency symbol glued to digits (e.g. "zł") is a word.
      toks.push({ t: "id", v: word })
      continue
    }
    fail("Unexpected character " + ch, "syntax")
  }
  return toks
}

function isIdTok(tok, name) {
  return !!tok && tok.t === "id" && String(tok.v).toLowerCase() === name
}

// Split at top-level conversion keywords. Returns null when none found.
function splitTopKeyword(toks, keywords) {
  var depth = 0
  for (var i = 0; i < toks.length; i++) {
    var tok = toks[i]
    if (tok.t === "lp") depth++
    else if (tok.t === "rp") depth--
    else if (depth === 0 && tok.t === "id" && keywords.indexOf(String(tok.v).toLowerCase()) >= 0) {
      var w = String(tok.v).toLowerCase()
      if (w === "in") {
        if (i === 0) continue
        var prev = toks[i - 1]
        // "5 in" is inches, not a conversion keyword. "5 m^2 in …" is a conversion.
        var afterExponent = i >= 2 && toks[i - 2].t === "op" && toks[i - 2].v === "^"
        var nextTok = toks[i + 1]
        var nextW = nextTok && nextTok.t === "id" ? String(nextTok.v).toLowerCase() : ""
        var formatHint = /^(binary|octal|hex|hexadecimal|decimal|base|percent|percentage|fraction|fractions|mixed|improper|timespan|duration|nearest)$/.test(nextW)
        if (prev.t === "num" && !afterExponent && !formatHint) continue
      }
      return { lhs: toks.slice(0, i), rhs: toks.slice(i + 1), kw: w, index: i }
    }
  }
  return null
}

// ---------------------------------------------------------------------------
// Unit resolution for identifiers

var CONSTANTS = { pi: Math.PI, "\u03c0": Math.PI, tau: Math.PI * 2, "\u03c4": Math.PI * 2, e: Math.E, phi: (1 + Math.sqrt(5)) / 2 }

// Resolve an identifier token to a unit, currency or minor unit in context.
// Returns {unit} descriptor or null. Throws CalcError("rates") when a currency
// is recognised but exchange rates are unavailable.
function resolveUnitName(name, ctx) {
  var u = lookupUnit(name, ctx)
  if (u) return u
  var c = lookupCurrency(name, ctx)
  if (c) return c
  return null
}

// A qty for one unit (coefficient 1), with currency rates applied lazily.
function unitValue(unit, coeff) {
  return makeUnitQty(coeff === undefined ? 1 : coeff, unit)
}

function markJuxt(q, coeff) {
  if (isQty(q)) {
    q._juxt = true
    q._coeff = coeff
  }
  return q
}

// ---------------------------------------------------------------------------
// Parser

function Parser(toks, ctx, unitMode) {
  this.t = toks
  this.i = 0
  this.ctx = ctx
  this.unitMode = !!unitMode
}
Parser.prototype.peek = function(k) { return this.t[this.i + (k || 0)] || null }
Parser.prototype.take = function() { return this.t[this.i++] }
Parser.prototype.done = function() { return this.i >= this.t.length }

Parser.prototype.parse = function() {
  if (this.t.length === 0) fail("Empty expression", "incomplete")
  var v = this.parseAdditive()
  if (!this.done()) {
    var tok = this.peek()
    fail("Unexpected " + (tok.v !== undefined ? tok.v : "token"), "syntax")
  }
  return v
}

Parser.prototype.parseAdditive = function() {
  var left = this.parseMultiplicative()
  for (;;) {
    var tok = this.peek()
    if (!tok) break
    if (tok.t === "op" && (tok.v === "+" || tok.v === "-")) {
      if (this.unitMode) fail("Units cannot be added here", "syntax")
      this.take()
      var right = this.parseMultiplicative()
      left = applyAdd(left, right, tok.v, true)
      continue
    }
    if (isIdTok(tok, "plus") || isIdTok(tok, "minus")) {
      if (this.unitMode) fail("Units cannot be added here", "syntax")
      this.take()
      var r2 = this.parseMultiplicative()
      left = applyAdd(left, r2, isIdTok(tok, "plus") ? "+" : "-", true)
      continue
    }
    if (isIdTok(tok, "and") && !this.unitMode && isQty(left)) {
      this.take()
      var ra = this.parseMultiplicative()
      if (isQty(ra) && dimEq(left.d, ra.d)) left = applyAdd(left, ra, "+", true)
      else left = combineAdjacent(left, ra)
      continue
    }
    // "20% off 80" -> 64; "20% on 80" -> 96
    if (isPct(left) && (isIdTok(tok, "off") || isIdTok(tok, "on"))) {
      this.take()
      var base = this.parseMultiplicative()
      var k = isIdTok(tok, "off") ? 1 - left.v : 1 + left.v
      left = typeof base === "number" ? base * k : isQty(base) ? scaleQty(base, k) : fail("Invalid percentage", "incomplete")
      continue
    }
    break
  }
  return left
}

Parser.prototype.parseMultiplicative = function() {
  var left = this.parseImplicitChain()
  for (;;) {
    var tok = this.peek()
    if (!tok) break
    if (tok.t === "op" && (tok.v === "*" || tok.v === "/")) {
      this.take()
      var rhs = this.parseImplicitChain()
      if (tok.v === "*") {
        left = applyMul(left, rhs)
      } else {
        // "1/2 h" reads as half an hour: plain numerator / coefficient unit.
        if (typeof left === "number" && isQty(rhs) && rhs._juxt && typeof rhs._coeff === "number" && rhs._coeff !== 0) {
          var c = left / rhs._coeff
          var q = cloneQty(rhs)
          q.v = c * rhs.disp.f
          q.conv = false
          q._juxt = false
          left = q
        } else {
          left = applyDiv(left, rhs)
        }
      }
      continue
    }
    if (isIdTok(tok, "mod")) {
      this.take()
      var rm = this.parseImplicitChain()
      left = applyMod(left, rm)
      continue
    }
    if (isIdTok(tok, "of") && isPct(left)) {
      this.take()
      var ro = this.parseImplicitChain()
      left = applyMul(left, ro)
      continue
    }
    if ((isIdTok(tok, "times") || isIdTok(tok, "multiplied")) && !this.unitMode) {
      this.take()
      if (isIdTok(tok, "multiplied") && isIdTok(this.peek(), "by")) this.take()
      left = applyMul(left, this.parseImplicitChain())
      continue
    }
    if (isIdTok(tok, "divided") && !this.unitMode) {
      this.take()
      if (isIdTok(this.peek(), "by")) this.take()
      left = applyDiv(left, this.parseImplicitChain())
      continue
    }
    if (isIdTok(tok, "over") && !this.unitMode) {
      this.take()
      left = applyDiv(left, this.parseImplicitChain())
      continue
    }
    break
  }
  return left
}

function startsImplicitFactor(tok) {
  if (!tok) return false
  if (tok.t === "num" || tok.t === "lp") return true
  if (tok.t === "id") {
    var w = String(tok.v).toLowerCase()
    if (w === "of" || w === "off" || w === "on" || w === "mod" || w === "plus" || w === "minus" ||
        w === "times" || w === "divided" || w === "over" || w === "multiplied" || w === "and") return false
    return true
  }
  return false
}

Parser.prototype.parseImplicitChain = function() {
  var left = this.parseUnary()
  for (;;) {
    var tok = this.peek()
    if (!startsImplicitFactor(tok)) break
    var right = this.parseUnary()
    left = combineAdjacent(left, right)
  }
  return left
}

Parser.prototype.parseUnary = function() {
  var tok = this.peek()
  if (tok && tok.t === "op" && (tok.v === "-" || tok.v === "+")) {
    if (this.unitMode) fail("Unexpected sign in unit", "syntax")
    this.take()
    var v = this.parseUnary()
    return tok.v === "-" ? applyNegate(v) : v
  }
  return this.parsePower()
}

Parser.prototype.parsePower = function() {
  var base = this.parsePostfix()
  var tok = this.peek()
  if (tok && tok.t === "op" && tok.v === "^") {
    this.take()
    var exp = this.parseUnary()
    return applyPow(base, exp)
  }
  return base
}

Parser.prototype.parsePostfix = function() {
  var v = this.parseAtom()
  for (;;) {
    var tok = this.peek()
    if (!tok || tok.t !== "op") break
    if (tok.v === "!") {
      this.take()
      if (isTempUnit(v)) fail("Incomplete expression", "incomplete")
      v = factorial(asNumber(v, "!"))
      continue
    }
    if (tok.v === "%") {
      this.take()
      if (isTempUnit(v)) fail("Incomplete expression", "incomplete")
      if (isPct(v)) fail("Invalid percent", "syntax")
      if (typeof v === "number") { v = { t: "pct", v: v / 100 }; continue }
      if (isQty(v)) fail("Percent needs a plain number", "syntax")
      fail("Invalid percent", "syntax")
    }
    break
  }
  return v
}

// Try to resolve a token as a unit for juxtaposition after a number, e.g.
// "5 km", "10 USD", "6 ft", "3′". Returns a unit descriptor or null.
Parser.prototype.unitAfterNumber = function(tok) {
  if (!tok) return null
  if (tok.t === "prime") return { prime: tok.v }
  if (tok.t !== "id") return null
  // Do not swallow keywords / functions.
  var w = String(tok.v).toLowerCase()
  if (w === "of" || w === "off" || w === "on" || w === "mod" || w === "plus" || w === "minus" ||
      w === "times" || w === "divided" || w === "over" || w === "multiplied" ||
      w === "and" || w === "to" || w === "as" || w === "is" || w === "per") return null
  if (FUNCTIONS[w] && this.peek(1) && this.peek(1).t === "lp") return null
  if (Object.prototype.hasOwnProperty.call(CONSTANTS, w)) return null
  // Ambiguous single letters that are SI prefixes are resolved only when a
  // real unit; lookupUnit handles exact matches first.
  try {
    return resolveUnitName(tok.v, this.ctx)
  } catch (e) {
    if (e instanceof CalcError && e.kind === "rates") return { ratesError: e }
    throw e
  }
}

Parser.prototype.parseAtom = function() {
  var tok = this.take()
  if (!tok) fail("Incomplete expression", "incomplete")
  if (tok.t === "num") {
    var n = tok.v
    if (this.unitMode) return n
    var next = this.peek()
    var unit = this.unitAfterNumber(next)
    if (unit) {
      if (unit.ratesError) throw unit.ratesError
      if (unit.prime) {
        this.take()
        var pu = lookupUnit(unit.prime === 1 ? "ft" : "in", this.ctx)
        return markJuxt(unitValue(pu, n), n)
      }
      this.take()
      if (unit.temp) return markJuxt(makeUnitQty(n, unit), n)
      var uq = unitValue(unit, 1)
      var expTok = this.peek()
      if (expTok && expTok.t === "op" && expTok.v === "^") {
        // "5 m^2" -> 5 * (m^2)
        this.take()
        var e = this.parseUnary()
        uq = applyPow(uq, e)
      }
      return markJuxt(applyMul(n, uq), n)
    }
    return n
  }
  if (tok.t === "lp") {
    if (this.unitMode) {
      var inner = this.parseAdditive()
      var rp0 = this.take()
      if (!rp0 || rp0.t !== "rp") fail("Missing )", "incomplete")
      return inner
    }
    var v = this.parseAdditive()
    var rp = this.take()
    if (!rp || rp.t !== "rp") fail("Missing )", "incomplete")
    return v
  }
  if (tok.t === "id") {
    var word = String(tok.v)
    var lower = word.toLowerCase()
    if (this.unitMode) {
      var unitM = this.unitAfterNumber(tok)
      if (unitM && !unitM.prime) return unitValue(unitM, 1)
      if (unitM && unitM.ratesError) throw unitM.ratesError
      fail("Unknown unit " + word, "incomplete")
    }
    if (Object.prototype.hasOwnProperty.call(FUNCTIONS, lower)) {
      var nextTok = this.peek()
      if (nextTok && nextTok.t === "lp") {
        this.take()
        var args = []
        if (this.peek() && this.peek().t === "rp") {
          this.take()
        } else {
          for (;;) {
            args.push(this.parseAdditive())
            var sep = this.take()
            if (!sep) fail("Missing )", "incomplete")
            if (sep.t === "rp") break
            if (sep.t !== "comma") fail("Expected , or )", "syntax")
          }
        }
        return callFunction(lower, args)
      }
      // Single-argument functions tolerate a missing paren: "sqrt 16".
      if (nextTok && !this.unitAfterNumber(tok)) {
        // Only for names that are never units.
        if (!lookupUnit(lower, this.ctx)) {
          return callFunction(lower, [this.parseUnary()])
        }
      }
    }
    if (Object.prototype.hasOwnProperty.call(CONSTANTS, lower)) return CONSTANTS[lower]
    var unit = this.unitAfterNumber(tok)
    if (unit) {
      if (unit.ratesError) throw unit.ratesError
      if (unit.prime) return unitValue(lookupUnit(unit.prime === 1 ? "ft" : "in", this.ctx), 1)
      return unitValue(unit, 1)
    }
    fail("Unknown word " + word, "unknown")
  }
  fail("Unexpected token", "syntax")
}

// Combine juxtaposed values: "2 h 30 min" adds compatible quantities,
// everything else multiplies.
function combineAdjacent(a, b) {
  if (isQty(a) && isQty(b) && b._juxt && !a.disp.temp && !b.disp.temp && dimEq(a.d, b.d)) {
    return { t: "q", v: a.v + b.v, d: a.d, disp: a.disp, conv: false }
  }
  return applyMul(a, b)
}

// ---------------------------------------------------------------------------
// Unit expression evaluation (conversion targets)

function parseUnitTarget(toks, ctx) {
  // Normalize phrase units: "square meters" -> "meters^2", "meters per second"
  // -> "meters/second", "sq ft" -> "ft^2", "cubic feet" -> "feet^3".
  var flat = []
  for (var i = 0; i < toks.length; i++) {
    var tok = toks[i]
    if (tok.t === "id") {
      var w = String(tok.v).toLowerCase()
      if (w === "square" || w === "sq") {
        var nxt = toks[i + 1]
        if (nxt && nxt.t === "id") {
          flat.push({ t: "lp" }, nxt, { t: "rp" }, { t: "op", v: "^" }, { t: "num", v: 2 })
          i++
          continue
        }
      }
      if (w === "cubic" || w === "cu") {
        var nxt2 = toks[i + 1]
        if (nxt2 && nxt2.t === "id") {
          flat.push({ t: "lp" }, nxt2, { t: "rp" }, { t: "op", v: "^" }, { t: "num", v: 3 })
          i++
          continue
        }
      }
      if (w === "per") { flat.push({ t: "op", v: "/" }); continue }
    }
    flat.push(tok)
  }
  var p = new Parser(flat, ctx, true)
  var v = p.parse()
  if (!isQty(v)) fail("Invalid conversion target", "incomplete")
  if (v.disp.temp) {
    // Temperature target: must be a single affine unit.
    return v
  }
  // Reject numeric coefficients in the target ("to 1000 m") and scales.
  if (Math.abs(v.v - v.disp.f) > 1e-9 * Math.max(1, Math.abs(v.v), Math.abs(v.disp.f))) {
    fail("Invalid conversion target", "incomplete")
  }
  return v
}

// Convert qty q to target qty produced by parseUnitTarget.
function convertToTarget(q, target) {
  if (!isQty(q)) fail("Nothing to convert", "incomplete")
  if (isQty(target) && target.disp.temp) {
    if (!dimEq(q.d, target.d)) fail("Cannot convert " + dimLabel(q.d) + " to " + dispSymbol(target.disp), "math")
    if (q.disp.temp) {
      // Temperature to temperature: rebase display on the same Kelvin value.
      return { t: "q", v: q.v, d: q.d, disp: target.disp, conv: true }
    }
    return { t: "q", v: q.v, d: q.d, disp: target.disp, conv: true }
  }
  if (q.disp.temp) fail("Temperature can only be converted to another temperature", "math")
  if (dimEq(q.d, target.d)) {
    return { t: "q", v: q.v, d: q.d, disp: target.disp, conv: true }
  }
  // Reciprocal dimensions: pace (min/mile) -> speed (mph).
  if (dimEq(q.d, dimScale(target.d, -1))) {
    if (q.v === 0) fail("Division by zero", "math")
    return { t: "q", v: 1 / q.v, d: target.d, disp: target.disp, conv: true }
  }
  fail("Cannot convert " + dimLabel(q.d) + " to " + dimLabel(target.d), "math")
}

// ---------------------------------------------------------------------------
// Output format conversions (fraction, rounding, base, percent, ...)

var VULGAR = {
  "1/2": "\u00bd", "1/3": "\u2153", "2/3": "\u2154", "1/4": "\u00bc", "3/4": "\u00be",
  "1/5": "\u2155", "2/5": "\u2156", "3/5": "\u2157", "4/5": "\u2158", "1/6": "\u2159",
  "5/6": "\u215a", "1/8": "\u215b", "3/8": "\u215c", "5/8": "\u215d", "7/8": "\u215e",
  "1/7": "\u2150", "1/9": "\u2151", "1/10": "\u2152"
}

function approxFraction(x) {
  if (x === 0) return { n: 0, d: 1 }
  var neg = x < 0
  var ax = Math.abs(x)
  // Continued fraction convergents give clean small denominators quickly.
  var h1 = 1, h0 = 0, k1 = 0, k0 = 1
  var b = ax
  var best = null
  for (var i = 0; i < 40; i++) {
    var a = Math.floor(b + 1e-12)
    var h2 = a * h1 + h0
    var k2 = a * k1 + k0
    if (k2 > 100000) break
    var approx = h2 / k2
    if (best === null || Math.abs(approx - ax) <= Math.abs(best.n / best.d - ax)) best = { n: h2, d: k2 }
    if (Math.abs(approx - ax) < 1e-10) break
    var frac = b - a
    if (frac < 1e-12) break
    b = 1 / frac
    h0 = h1; h1 = h2; k0 = k1; k1 = k2
  }
  if (!best) best = { n: Math.round(ax), d: 1 }
  // Prefer a simpler fraction when it is visually exact.
  if (best.d > 64) {
    for (var d = 1; d <= 64; d++) {
      var nn = Math.round(ax * d)
      if (Math.abs(ax - nn / d) < 1e-9) { best = { n: nn, d: d }; break }
    }
  }
  best.n = neg ? -best.n : best.n
  return best
}

function gcdInt(a, b) { a = Math.abs(a); b = Math.abs(b); while (b) { var t = a % b; a = b; b = t } return a || 1 }

function formatFraction(x, style) {
  if (Math.abs(x - Math.round(x)) < 1e-9) return { text: formatNumber(Math.round(x), false), frac: false }
  var f = approxFraction(x)
  var neg = f.n < 0
  var n = Math.abs(f.n)
  var d = f.d
  var g = gcdInt(n, d); n /= g; d /= g
  var sign = neg ? "-" : ""
  var glyph = VULGAR[n + "/" + d]
  if (style === "improper") return { text: sign + n + "/" + d, frac: true }
  // mixed (and plain "as fraction")
  var whole = Math.floor(n / d)
  var rem = n - whole * d
  if (whole === 0) return { text: sign + (glyph || n + "/" + d), frac: true }
  if (rem === 0) return { text: sign + whole, frac: false }
  var partGlyph = VULGAR[rem + "/" + d]
  var part = partGlyph || rem + "/" + d
  return { text: sign + whole + " " + part, frac: true }
}

function baseString(n, base) {
  n = Math.round(n)
  if (n === 0) return "0"
  var digits = "0123456789abcdefghijklmnopqrstuvwxyz"
  var neg = n < 0
  n = Math.abs(n)
  var out = ""
  while (n > 0) {
    var r = n % base
    out = digits.charAt(r) + out
    n = Math.floor(n / base)
  }
  return (neg ? "-" : "") + out
}

var ROUND_WORDS = {
  whole: 0, integer: 0, ones: 0, one: 0,
  tenth: 1, tenths: 1, hundredth: 2, hundredths: 2, thousandth: 3, thousandths: 3,
  "ten-thousandth": 4, "ten-thousandths": 4, "hundred-thousandth": 5, "hundred-thousandths": 5,
  millionth: 6, millionths: 6,
  ten: -1, tens: -1, hundred: -2, hundreds: -2, thousand: -3, thousands: -3,
  million: -6, millions: -6, billion: -9, billions: -9
}

// Inspect the RHS of a conversion for a format directive. Returns a descriptor
// or null when the RHS looks like an ordinary unit expression.
function parseFormatTarget(rhsToks) {
  if (!rhsToks || rhsToks.length === 0) return null
  // Tolerate "as a fraction", "to the nearest tenth", "as an improper fraction".
  while (rhsToks.length > 1 && rhsToks[0].t === "id") {
    var lead = String(rhsToks[0].v).toLowerCase()
    if (lead === "a" || lead === "an" || lead === "the") rhsToks = rhsToks.slice(1)
    else break
  }
  var i, words = []
  for (i = 0; i < rhsToks.length; i++) {
    if (rhsToks[i].t === "id") words.push(String(rhsToks[i].v).toLowerCase())
  }
  var first = rhsToks[0]
  if (words.length >= 2 && words.length === rhsToks.length) {
    var phrase = words.join(" ")
    if (phrase === "mixed number" || phrase === "mixed fraction" || phrase === "mixed numbers") return { format: "fraction", style: "mixed" }
    if (phrase === "improper fraction" || phrase === "improper fractions") return { format: "fraction", style: "improper" }
    if (phrase === "decimal number" || phrase === "decimal form") return { format: "decimal" }
    if (phrase === "percentage" || phrase === "percent") return { format: "percent" }
  }
  if (rhsToks.length === 1) {
    if (first.t === "op" && first.v === "%") return { format: "percent" }
    if (first.t === "id") {
      var w = String(first.v).toLowerCase()
      if (w === "fraction" || w === "fractions") return { format: "fraction", style: "mixed" }
      if (w === "improper") return { format: "fraction", style: "improper" }
      if (w === "mixed") return { format: "fraction", style: "mixed" }
      if (w === "percent" || w === "percentage") return { format: "percent" }
      if (w === "timespan" || w === "time" || w === "duration") return { format: "timespan" }
      if (w === "binary") return { format: "base", base: 2 }
      if (w === "octal") return { format: "base", base: 8 }
      if (w === "hex" || w === "hexadecimal") return { format: "base", base: 16 }
      if (w === "decimal") return { format: "decimal" }
      if (w === "integer" || w === "whole") return { format: "round", digits: 0 }
    }
  }
  // base N
  if (words[0] === "base" && rhsToks.length === 2 && rhsToks[1].t === "num") {
    var base = rhsToks[1].v
    if (base >= 2 && base <= 36 && Math.abs(base - Math.round(base)) < 1e-9) return { format: "base", base: Math.round(base) }
    return null
  }
  // nearest <measure>
  if (words[0] === "nearest" && words.length >= 2) {
    var key = words.slice(1).join(" ")
    if (Object.prototype.hasOwnProperty.call(ROUND_WORDS, key)) return { format: "round", digits: ROUND_WORDS[key] }
    if (/^\d+$/.test(key)) return { format: "round", digits: -phaseRoundMultiple(Number(key)) }
    return null
  }
  // N decimal places / N dp
  if (rhsToks.length >= 2 && rhsToks[0].t === "num" && (words[1] === "decimal" || words[1] === "dp" || words[1] === "places" || words[1] === "decimals")) {
    var dg = rhsToks[0].v
    if (dg >= 0 && dg <= 15 && Math.abs(dg - Math.round(dg)) < 1e-9) return { format: "round", digits: Math.round(dg) }
    return null
  }
  // percent of <expr>
  var isPctTok = (first.t === "op" && first.v === "%") || words[0] === "percent" || words[0] === "percentage"
  if (isPctTok && rhsToks.length >= 3 && isIdTok(rhsToks[1], "of")) {
    return { format: "percentOf", exprToks: rhsToks.slice(2) }
  }
  // "X and Y" compound duration units
  var andIdx = -1
  for (i = 0; i < rhsToks.length; i++) if (isIdTok(rhsToks[i], "and")) { andIdx = i; break }
  if (andIdx > 0 && andIdx === rhsToks.length - 2 && rhsToks[andIdx - 1].t === "id" && rhsToks[andIdx + 1].t === "id") {
    return { format: "compoundDuration", first: String(rhsToks[andIdx - 1].v), second: String(rhsToks[andIdx + 1].v) }
  }
  return null
}

// "nearest 5" style rounding helpers are out of scope; return a harmless
// digit count so parseFormatTarget never emits NaN.
function phaseRoundMultiple(n) { return n > 0 ? 0 : 0 }

var TIME_UNIT_LABELS = {
  year: ["year", "years"], month: ["month", "months"], week: ["week", "weeks"], day: ["day", "days"],
  hour: ["hour", "hours"], minute: ["minute", "minutes"], second: ["second", "seconds"],
  workday: ["workday", "workdays"], workweek: ["workweek", "workweeks"], workyear: ["workyear", "workyears"],
  decade: ["decade", "decades"], century: ["century", "centuries"], fortnight: ["fortnight", "fortnights"]
}

function timeUnitLabel(unit, count) {
  var pair = TIME_UNIT_LABELS[unit.id]
  if (!pair) pair = [unit.sym, unit.sym]
  return Math.abs(count - 1) < 1e-9 ? pair[0] : pair[1]
}

function applyFormatConversion(lhs, fmt, ctx) {
  // Convert the LHS into its display-scalar + suffix info.
  var value, suffix = "", isQtyLhs = false
  if (typeof lhs === "number") {
    value = lhs
  } else if (isPct(lhs)) {
    value = lhs.v
  } else if (isQty(lhs)) {
    isQtyLhs = true
    if (lhs.disp.temp) {
      var tu = lhs.disp.temp
      value = lhs.v / tu.factor - tu.pre
      suffix = " " + tu.sym
    } else {
      value = lhs.v / lhs.disp.f
      suffix = " " + dispSymbol(lhs.disp)
    }
  } else fail("Nothing to format", "incomplete")

  if (fmt.format === "fraction") {
    if (isQtyLhs) {
      // Convert the fractional display value back through the unit suffix.
      var fr = formatFraction(value, fmt.style)
      return { answer: fr.text + suffix, plain: fr.text, chain: fr.text + suffix, kind: fr.frac ? "fraction" : "number", conv: true }
    }
    var f = formatFraction(value, fmt.style)
    return { answer: f.text, plain: f.text, chain: f.text, kind: f.frac ? "fraction" : "number", conv: true }
  }
  if (fmt.format === "round") {
    var digits = fmt.digits
    var f2 = Math.pow(10, digits)
    var rounded = roundHalf(value * f2 + (value >= 0 ? 1e-12 : -1e-12)) / f2
    if (rounded === 0) rounded = 0
    var txt = formatNumber(cleanFloat(rounded), true)
    return { answer: txt + suffix, plain: numberToPlainString(cleanFloat(rounded)), chain: txt + suffix, kind: "number", conv: true }
  }
  if (fmt.format === "base") {
    if (Math.abs(value - Math.round(value)) > 1e-9) fail("Base conversion needs a whole number", "math")
    var bs = baseString(Math.round(value), fmt.base)
    return { answer: bs, plain: bs, chain: bs + " (base " + fmt.base + ")", kind: "number", conv: true }
  }
  if (fmt.format === "decimal") {
    var dcl = cleanFloat(value)
    var dtxt = formatNumber(dcl, true)
    return { answer: dtxt + (isQtyLhs ? "" : ""), plain: numberToPlainString(dcl), chain: dtxt + suffix, kind: "number", conv: true }
  }
  if (fmt.format === "percent") {
    var pv = cleanFloat(value * 100)
    if (pv === null) fail("Result is not a finite number", "math")
    var ptxt = formatNumber(pv, true) + "%"
    return { answer: ptxt, plain: numberToPlainString(pv), chain: ptxt, kind: "percent", conv: true }
  }
  if (fmt.format === "percentOf") {
    var den = new Parser(fmt.exprToks, ctx, false).parse()
    if (isPct(den)) den = den.v
    var ratio
    if (typeof lhs === "number" && typeof den === "number") {
      if (den === 0) fail("Division by zero", "math")
      ratio = lhs / den
    } else if (isQty(lhs) && isQty(den)) {
      if (!dimEq(lhs.d, den.d)) fail("Cannot compare " + dimLabel(lhs.d) + " with " + dimLabel(den.d), "math")
      if (den.v === 0) fail("Division by zero", "math")
      ratio = lhs.v / den.v
    } else fail("Percent-of needs compatible values", "math")
    var pvv = cleanFloat(ratio * 100)
    var pvtxt = formatNumber(pvv, true) + "%"
    return { answer: pvtxt, plain: numberToPlainString(pvv), chain: pvtxt, kind: "percent", conv: true }
  }
  if (fmt.format === "timespan") {
    if (!isQty(lhs) || !dimEq(lhs.d, D_TIME)) fail("Timespan needs a duration", "math")
    var sp = formatDuration(lhs.v)
    return { answer: sp, plain: sp, chain: sp, kind: "duration", conv: true }
  }
  if (fmt.format === "compoundDuration") {
    if (!isQty(lhs) || !dimEq(lhs.d, D_TIME)) fail("Duration conversion needs a duration", "math")
    var u1 = lookupUnit(fmt.first, ctx), u2 = lookupUnit(fmt.second, ctx)
    if (!u1 || !u2) fail("Unknown duration units", "incomplete")
    if (!dimEq(u1.d, D_TIME) || !dimEq(u2.d, D_TIME)) fail("Expected time units", "math")
    if (u1.factor < u2.factor) { var tmp = u1; u1 = u2; u2 = tmp }
    var total = lhs.v
    var neg = total < 0
    total = Math.abs(total)
    var high = Math.floor(total / u1.factor + 1e-9)
    var remS = total - high * u1.factor
    var low = cleanFloat(remS / u2.factor)
    var parts = []
    if (high !== 0 || low === 0) parts.push(formatNumber(high, true) + " " + timeUnitLabel(u1, high))
    if (low !== 0) parts.push(formatNumber(low, true) + " " + timeUnitLabel(u2, low))
    var cd = (neg ? "-" : "") + parts.join(" ")
    return { answer: cd, plain: cd, chain: cd, kind: "duration", conv: true }
  }
  fail("Unknown format", "incomplete")
}

// ---------------------------------------------------------------------------
// Core expression evaluation

function rawResult(res) { return { t: "res", res: res } }

function dbWord(tok) {
  if (!tok || tok.t !== "id") return null
  var w = String(tok.v).toLowerCase()
  return w === "dbm" || w === "dbw" ? w : null
}

// Detect "<number> dBm" / "<number> dBW" (optionally negative) → power Qty.
function detectDbLhs(toks) {
  var sign = 1, i = 0
  if (toks.length && toks[0].t === "op" && (toks[0].v === "-" || toks[0].v === "+")) {
    sign = toks[0].v === "-" ? -1 : 1
    i = 1
  }
  if (toks.length !== i + 2) return null
  if (toks[i].t !== "num") return null
  var w = dbWord(toks[i + 1])
  if (!w) return null
  var x = sign * toks[i].v
  var watts = w === "dbm" ? Math.pow(10, (x - 30) / 10) : Math.pow(10, x / 10)
  var wu = lookupUnit("W")
  return { t: "q", v: watts, d: D_POWER, disp: singleDisplay(wu) }
}

function evalTokens(toks, ctx, allowConversion) {
  if (!toks.length) fail("Empty expression", "incomplete")
  var split = allowConversion === false ? null : splitTopKeyword(toks, ["to", "in", "into", "as"])
  if (split) {
    if (!split.rhs.length) fail("Incomplete conversion", "incomplete")
    var lhsVal = detectDbLhs(split.lhs)
    if (!lhsVal) lhsVal = evalTokens(split.lhs, ctx, false)
    var rhs = split.rhs
    // dBm / dBW as conversion target: power quantity -> dB value.
    if (rhs.length === 1) {
      var tw = dbWord(rhs[0])
      if (tw) {
        if (!isQty(lhsVal) || !dimEq(lhsVal.d, D_POWER)) fail("dB conversion needs a power value", "math")
        if (lhsVal.v <= 0) fail("dB conversion needs a positive power", "math")
        var db = 10 * Math.log(lhsVal.v / 1) / Math.LN10
        if (tw === "dbm") db += 30
        var dbTxt = formatNumber(cleanFloat(db), true) + " " + (tw === "dbm" ? "dBm" : "dBW")
        return rawResult({ answer: dbTxt, plain: dbTxt, kind: "unit", conv: true })
      }
    }
    var fmt = parseFormatTarget(rhs)
    if (fmt) return rawResult(applyFormatConversion(lhsVal, fmt, ctx))
    var target = parseUnitTarget(rhs, ctx)
    return convertToTarget(lhsVal, target)
  }
  return new Parser(toks, ctx, false).parse()
}

// Attach standard metadata and keep the public shape stable.
function withMeta(res, query) {
  if (!res) return null
  res.query = query
  res.copyText = res.answer
  return res
}

var PREFIX_WORDS = /^(?:what\s+is|what's|whats|what\s+are|calculate|calc|compute|evaluate|eval|how\s+much\s+is|solve|answer)\s+/i

function evaluateArithmetic(text, ctx) {
  var s = text.trim().replace(/\?+\s*$/, "").trim()
  s = s.replace(PREFIX_WORDS, "")
  if (!/\d/.test(s)) {
    // Allow constant/function expressions like "pi", "ln(e)", "sqrt(2)+sqrt(2)"
    // but never bare "e", which is a common menu search prefix.
    var hasCall = /[a-z]\s*\(/i.test(s)
    var hasNamedConst = /\b(?:pi|tau|phi)\b/i.test(s)
    var hasEWithOp = /(?:^|[^a-z])e(?:[^a-z]|$)/.test(s) && /[+\-*/^!%]/.test(s)
    if (!hasCall && !hasNamedConst && !hasEWithOp) return null
  }
  var toks = tokenize(s, ctx)
  if (!toks.length) return null
  var val = evalTokens(toks, ctx, true)
  if (val && val.t === "res") return val.res
  return valueToResult(val, ctx)
}

// ---------------------------------------------------------------------------
// Public entry point

function normalizeNow(opts) {
  if (opts && opts.now !== undefined) {
    if (opts.now instanceof Date) return opts.now.getTime()
    if (typeof opts.now === "number") return opts.now
    var t = Date.parse(opts.now)
    if (!isNaN(t)) return t
  }
  return Date.now()
}

function calculate(raw, opts) {
  opts = opts || {}
  if (raw === null || raw === undefined) return null
  var text = String(raw).trim()
  if (!text || text.length > 300) return null
  var ctx = {
    nowMs: normalizeNow(opts),
    localOffsetMinutes: typeof opts.localOffsetMinutes === "number" ? opts.localOffsetMinutes : -new Date(normalizeNow(opts)).getTimezoneOffset(),
    localZone: opts.localZone || null,
    tzOffsets: opts.tzOffsets || null,
    rates: opts.rates || null,
    rateDate: opts.rateDate || null,
    remPx: opts.remPx || 16,
    ppi: opts.ppi || null,
    rawInput: text
  }
  try {
    // 1. High-level recognizers (dates, times, time zones, finance, spoken
    //    math, rounding/fraction phrasing). Added below.
    var recognized = evaluateRecognizers(text, ctx)
    if (recognized) return withMeta(recognized, text)
    // 2. Generic arithmetic / units / currencies.
    var res = evaluateArithmetic(text, ctx)
    if (res) return withMeta(res, text)
    return null
  } catch (e) {
    if (e instanceof CalcError) {
      if (e.kind === "rates" && /\d/.test(text)) {
        return withMeta({ answer: "Exchange rates unavailable", plain: "", kind: "error", error: e.message, conv: false }, text)
      }
      return null
    }
    return null
  }
}

// ---------------------------------------------------------------------------
// Natural-language recognizers

function evalSubValue(text, ctx) {
  var s = String(text).trim().replace(/\?+\s*$/, "").replace(PREFIX_WORDS, "")
  var toks = tokenize(s, ctx)
  var v = evalTokens(toks, ctx, true)
  if (v && v.t === "res") fail("Unexpected formatted value", "incomplete")
  return v
}

function plainNumberValue(v, what) {
  if (isPct(v)) v = v.v
  if (typeof v === "number") return v
  if (isQty(v) && dimIsEmpty(v.d)) return v.v / v.disp.f
  fail((what || "Value") + " must be a plain number", "math")
}

function scaleAny(v, k) {
  v = scalarize(v)
  if (typeof v === "number") return v * k
  if (isQty(v)) return scaleQty(v, k)
  fail("Invalid value", "math")
}

function percentResult(p) {
  var cleaned = cleanFloat(p)
  if (cleaned === null) fail("Result is not finite", "math")
  var txt = formatNumber(cleaned, true) + "%"
  return { answer: txt, plain: numberToPlainString(cleaned), chain: txt, kind: "percent", conv: false }
}

function rVal(val, ctx) {
  if (val && val.t === "res") return val.res
  return valueToResult(val, ctx)
}

function recSpokenMath(text, ctx) {
  var t = text.trim().replace(/\?+\s*$/, "").replace(PREFIX_WORDS, "")
  var m
  if ((m = /^(?:square root|sqrt|root)\s+of\s+(.+)$/i.exec(t))) {
    return rVal(callFunction("sqrt", [evalSubValue(m[1], ctx)]), ctx)
  }
  if ((m = /^cube root\s+of\s+(.+)$/i.exec(t))) {
    return rVal(callFunction("cbrt", [evalSubValue(m[1], ctx)]), ctx)
  }
  if ((m = /^(.+?)\s+(?:to the power of|raised to(?: the power of)?|power)\s+(.+)$/i.exec(t)) && /\d/.test(t)) {
    return rVal(applyPow(evalSubValue(m[1], ctx), evalSubValue(m[2], ctx)), ctx)
  }
  if ((m = /^(.+?)\s+squared$/i.exec(t)) && /\d/.test(t)) {
    return rVal(applyPow(evalSubValue(m[1], ctx), 2), ctx)
  }
  if ((m = /^(.+?)\s+cubed$/i.exec(t)) && /\d/.test(t)) {
    return rVal(applyPow(evalSubValue(m[1], ctx), 3), ctx)
  }
  if ((m = /^(.+?)\s+factorial$/i.exec(t)) && /\d/.test(t)) {
    return rVal(factorial(plainNumberValue(evalSubValue(m[1], ctx), "Factorial")), ctx)
  }
  if ((m = /^(.+?)\s+percent\s+of\s+(.+)$/i.exec(t))) {
    var pv = plainNumberValue(evalSubValue(m[1], ctx), "Percent")
    return rVal(scaleAny(evalSubValue(m[2], ctx), pv / 100), ctx)
  }
  if ((m = /^(half|quarter|double|triple)\s+(?:of\s+)?(.+)$/i.exec(t)) && /\d/.test(t)) {
    var k = m[1].toLowerCase() === "half" ? 0.5 : m[1].toLowerCase() === "quarter" ? 0.25 : m[1].toLowerCase() === "double" ? 2 : 3
    return rVal(scaleAny(evalSubValue(m[2], ctx), k), ctx)
  }
  return null
}

function findTimeName(s) {
  var m = /\b(tip|tax|vat|gst)\b/i.exec(s)
  return m ? m[1].toLowerCase() : null
}

function recFinance(text, ctx) {
  var t = text.trim().replace(/\?+\s*$/, "").replace(PREFIX_WORDS, "")
  var m
  // "20% tip on $50", "8% tax on $100", "15% tip on $80 split by 4"
  if ((m = /^(\d+(?:\.\d+)?)\s*%\s*(tip|tax|vat|gst)\s+(?:on\s+)?(.+?)(?:\s+split\s+(?:by|between|among|with|ways)?\s*(\d+))?$/i.exec(t))) {
    var pct = Number(m[1]), base = evalSubValue(m[3], ctx), split = m[4] ? Number(m[4]) : 0
    var total = scaleAny(base, 1 + pct / 100)
    if (split > 0) total = scaleAny(total, 1 / split)
    return rVal(total, ctx)
  }
  // "tip on $50 at 20%", "tip on $50 split by 4" (default 20%), "tax on $100 at 8%"
  if ((m = /^(tip|tax|vat|gst)\s+on\s+(.+?)(?:\s+(?:at|of)\s+(\d+(?:\.\d+)?)\s*%)?(?:\s+split\s+(?:by|between|among|with|ways)?\s*(\d+))?$/i.exec(t))) {
    var kind = m[1].toLowerCase()
    var base2 = evalSubValue(m[2], ctx)
    var pct2 = m[3] ? Number(m[3]) : (kind === "tip" ? 20 : NaN)
    if (isNaN(pct2)) return null
    var total2 = scaleAny(base2, 1 + pct2 / 100)
    if (m[4]) total2 = scaleAny(total2, 1 / Number(m[4]))
    return rVal(total2, ctx)
  }
  // "20% discount on 80"
  if ((m = /^(\d+(?:\.\d+)?)\s*%\s*(?:discount|off)\s+(?:on\s+)?(.+)$/i.exec(t))) {
    return rVal(scaleAny(evalSubValue(m[2], ctx), 1 - Number(m[1]) / 100), ctx)
  }
  // "$100 + 8% tax", "50 + 20% tip"
  if ((m = /^(.+?)\s*\+\s*(\d+(?:\.\d+)?)\s*%\s*(?:sales\s+)?(?:tax|vat|tip|gst)$/i.exec(t))) {
    return rVal(scaleAny(evalSubValue(m[1], ctx), 1 + Number(m[2]) / 100), ctx)
  }
  // "compound interest" / "1000 at 5% for 10 years compounded monthly"
  if (/\bcompound(?:ed)?\b/i.test(t) || (/\bat\s+\d+(?:\.\d+)?\s*%/.test(t) && /\bfor\s+.+\b(?:year|month|week|day|yr|mo)s?\b/i.test(t))) {
    var mc = /^(?:compound interest(?: on)?\s+)?(.+?)\s+at\s+(\d+(?:\.\d+)?)\s*%\s*(?:compounded\s+|compounding\s+)?(annually|yearly|semi-?annually|half[- ]yearly|quarterly|monthly|weekly|daily)?\s*for\s+(.+?)(?:\s+compounded\s+(annually|yearly|semi-?annually|quarterly|monthly|weekly|daily))?$/i.exec(t)
    if (mc) {
      var principal = evalSubValue(mc[1], ctx)
      if (!isQty(principal) && typeof principal !== "number") return null
      var rate = Number(mc[2]) / 100
      var freqWord = (mc[5] || mc[3] || "annually").toLowerCase()
      var n = /daily/.test(freqWord) ? 365 : /weekly/.test(freqWord) ? 52 : /monthly/.test(freqWord) ? 12 : /quarter/.test(freqWord) ? 4 : /semi|half/.test(freqWord) ? 2 : 1
      var termVal = evalSubValue(mc[4], ctx)
      if (!isQty(termVal) || !dimEq(termVal.d, D_TIME)) return null
      var years = termVal.v / YEAR_S
      var growth = Math.pow(1 + rate / n, n * years)
      var finalVal = scaleAny(principal, growth)
      // Interest-only phrasing ("interest on 1000 …" without "compound") is
      // treated as the total balance for consistency.
      return rVal(finalVal, ctx)
    }
  }
  return null
}

function recPercentPhrases(text, ctx) {
  var t = text.trim().replace(/\?+\s*$/, "").replace(PREFIX_WORDS, "")
  var m
  if ((m = /^what\s+(?:percent|percentage|%)\s+of\s+(.+?)\s+is\s+(.+)$/i.exec(t)) ||
      (m = /^what\s+(?:percent|percentage|%)\s+is\s+(.+?)\s+of\s+(.+)$/i.exec(t))) {
    // Both forms: first group is the base in form A, the part in form B.
    var isFormB = /^what\s+(?:percent|percentage|%)\s+is/i.test(t)
    var partText = isFormB ? m[1] : m[2]
    var baseText = isFormB ? m[2] : m[1]
    var part = evalSubValue(partText, ctx), base = evalSubValue(baseText, ctx)
    if (isQty(part) && isQty(base)) {
      if (!dimEq(part.d, base.d)) fail("Percent comparison needs matching units", "math")
      if (base.v === 0) fail("Division by zero", "math")
      return percentResult(part.v / base.v * 100)
    }
    var pn = plainNumberValue(part, "Percent"), bn = plainNumberValue(base, "Percent")
    if (bn === 0) fail("Division by zero", "math")
    return percentResult(pn / bn * 100)
  }
  if ((m = /^(.+?)\s+is\s+what\s+(?:percent|percentage|%)(?:\s+of\s+(.+))?$/i.exec(t))) {
    var a = evalSubValue(m[1], ctx)
    if (!m[2]) {
      return percentResult(plainNumberValue(a, "Percent") * 100)
    }
    var b = evalSubValue(m[2], ctx)
    if (isQty(a) && isQty(b)) {
      if (!dimEq(a.d, b.d)) fail("Percent comparison needs matching units", "math")
      if (b.v === 0) fail("Division by zero", "math")
      return percentResult(a.v / b.v * 100)
    }
    var an = plainNumberValue(a, "Percent"), cn = plainNumberValue(b, "Percent")
    if (cn === 0) fail("Division by zero", "math")
    return percentResult(an / cn * 100)
  }
  return null
}

// ---------------------------------------------------------------------------
// Date and time helpers

var MONTH_LOOKUP = (function() {
  var out = {}
  for (var i = 0; i < 12; i++) {
    out[MONTHS_LONG[i].toLowerCase()] = i + 1
    out[MONTHS_SHORT[i].toLowerCase()] = i + 1
  }
  out.sept = 9
  return out
})()

var WEEKDAY_LOOKUP = (function() {
  var out = {}
  var keys = [
    ["sunday", "sun"], ["monday", "mon"], ["tuesday", "tue", "tues"], ["wednesday", "wed"],
    ["thursday", "thu", "thur", "thurs"], ["friday", "fri"], ["saturday", "sat"]
  ]
  for (var i = 0; i < 7; i++) for (var j = 0; j < keys[i].length; j++) out[keys[i][j]] = i
  return out
})()

function monthFromWord(w) { return Object.prototype.hasOwnProperty.call(MONTH_LOOKUP, w) ? MONTH_LOOKUP[w] : 0 }
function weekdayFromWord(w) { return Object.prototype.hasOwnProperty.call(WEEKDAY_LOOKUP, w) ? WEEKDAY_LOOKUP[w] : -1 }

function validDate(y, m, d) {
  if (!(y >= 1 && y <= 9999 && m >= 1 && m <= 12 && d >= 1)) return null
  if (d > daysInMonth(y, m)) return null
  return { y: y, m: m, d: d }
}

function addCalendar(date, n, unit) {
  if (unit === "day" || unit === "days") return addDays(date, n)
  if (unit === "week" || unit === "weeks") return addDays(date, 7 * n)
  if (unit === "month" || unit === "months") {
    var total = date.y * 12 + (date.m - 1) + n
    var y2 = Math.floor(total / 12)
    var m2 = total - y2 * 12 + 1
    var d2 = Math.min(date.d, daysInMonth(y2, m2))
    return { y: y2, m: m2, d: d2 }
  }
  if (unit === "year" || unit === "years") {
    var y3 = date.y + n
    var d3 = Math.min(date.d, daysInMonth(y3, date.m))
    return { y: y3, m: date.m, d: d3 }
  }
  return null
}

// Parse a date phrase relative to ctx.nowMs. Returns {y, m, d, explicitYear}
// or null. Does not roll forward; callers decide how to treat past dates.
function parseDatePhrase(raw, ctx) {
  var today = todayOf(ctx)
  var s = String(raw).trim().toLowerCase().replace(/[?!.]+$/, "").replace(/,/g, " ").replace(/\s+/g, " ")
  s = s.replace(/^on\s+/, "")
  if (!s) return null
  if (s === "today") return { y: today.y, m: today.m, d: today.d, explicitYear: false }
  if (s === "tomorrow") { var tm = addDays(today, 1); return { y: tm.y, m: tm.m, d: tm.d, explicitYear: false } }
  if (s === "yesterday") { var ys = addDays(today, -1); return { y: ys.y, m: ys.m, d: ys.d, explicitYear: false } }
  var named = { christmas: [12, 25], xmas: [12, 25], halloween: [10, 31], "valentine's day": [2, 14], valentines: [2, 14], valentine: [2, 14], "new year's day": [1, 1], "new years day": [1, 1], "new year": [1, 1] }
  if (Object.prototype.hasOwnProperty.call(named, s)) {
    return { y: today.y, m: named[s][0], d: named[s][1], explicitYear: false }
  }
  var m
  if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s))) {
    var v = validDate(Number(m[1]), Number(m[2]), Number(m[3]))
    if (v) { v.explicitYear = true; return v }
    return null
  }
  if ((m = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?$/.exec(s))) {
    var yy = m[3] ? Number(m[3]) : today.y
    if (yy < 100) yy += 2000
    var v2 = validDate(yy, Number(m[1]), Number(m[2]))
    if (v2) { v2.explicitYear = !!m[3]; return v2 }
    return null
  }
  // "march 5", "mar 5th 2027"
  if ((m = /^([a-z]+)\s+(\d{1,2})(?:st|nd|rd|th)?(?:\s+(\d{4}))?$/.exec(s))) {
    var mo = monthFromWord(m[1]); var dd = Number(m[2])
    var v3 = mo ? validDate(m[3] ? Number(m[3]) : today.y, mo, dd) : null
    if (v3) { v3.explicitYear = !!m[3]; return v3 }
  }
  // "5 march", "31st of mar 2027"
  if ((m = /^(\d{1,2})(?:st|nd|rd|th)?\s+(?:of\s+)?([a-z]+)(?:\s+(\d{4}))?$/.exec(s))) {
    var mo2 = monthFromWord(m[2]); var dd2 = Number(m[1])
    var v4 = mo2 ? validDate(m[3] ? Number(m[3]) : today.y, mo2, dd2) : null
    if (v4) { v4.explicitYear = !!m[3]; return v4 }
  }
  // Month alone → first of that month
  if ((m = /^([a-z]+)(?:\s+(\d{4}))?$/.exec(s)) && monthFromWord(m[1])) {
    var mo3 = monthFromWord(m[1])
    return { y: m[2] ? Number(m[2]) : today.y, m: mo3, d: 1, explicitYear: !!m[2] }
  }
  // Weekday alone → next occurrence including today
  if (Object.prototype.hasOwnProperty.call(WEEKDAY_LOOKUP, s)) {
    var target = WEEKDAY_LOOKUP[s]
    var diff = (target - weekdayOf(today) + 7) % 7
    var wd = addDays(today, diff)
    return { y: wd.y, m: wd.m, d: wd.d, explicitYear: false }
  }
  return null
}

function parseDatePhraseRolling(raw, ctx) {
  var d = parseDatePhrase(raw, ctx)
  if (!d) return null
  var today = todayOf(ctx)
  if (!d.explicitYear && dayNumber(d) < dayNumber(today)) {
    // Weekday names already resolve to the upcoming occurrence.
    var s = String(raw).trim().toLowerCase()
    var isWeekday = Object.prototype.hasOwnProperty.call(WEEKDAY_LOOKUP, s)
    if (!isWeekday) d = { y: d.y + 1, m: d.m, d: d.d }
  }
  return d
}

function formatDayRange(a, b) {
  if (a.y !== b.y) {
    return a.d + " " + MONTHS_SHORT[a.m - 1] + " " + a.y + " \u2013 " + b.d + " " + MONTHS_SHORT[b.m - 1] + " " + b.y
  }
  if (a.m !== b.m) {
    return MONTHS_SHORT[a.m - 1] + " " + a.d + " \u2013 " + MONTHS_SHORT[b.m - 1] + " " + b.d + ", " + a.y
  }
  return MONTHS_SHORT[a.m - 1] + " " + a.d + " \u2013 " + b.d + ", " + a.y
}

function isoWeekYearOf(date) {
  var wd = weekdayOf(date)
  var thursday = addDays(date, 4 - (wd === 0 ? 7 : wd))
  return thursday.y
}

function isoWeekMonday(year, week) {
  var jan4 = { y: year, m: 1, d: 4 }
  var wd = weekdayOf(jan4)
  var week1Mon = addDays(jan4, -((wd === 0 ? 7 : wd) - 1))
  var monday = addDays(week1Mon, (week - 1) * 7)
  if (isoWeekYearOf(monday) !== year) return null
  return monday
}

function countWeekdaysInclusive(from, to) {
  var n = daysBetween(from, to)
  if (n < 0) return 0
  var days = n + 1
  var fullWeeks = Math.floor(days / 7)
  var count = fullWeeks * 5
  var rem = days - fullWeeks * 7
  var start = addDays(from, fullWeeks * 7)
  for (var i = 0; i < rem; i++) {
    var wd = weekdayOf(addDays(start, i))
    if (wd >= 1 && wd <= 5) count++
  }
  return count
}

function dateResult(answer, plain, kind) {
  return { answer: answer, plain: plain === undefined ? answer : plain, chain: answer, kind: kind || "date", conv: false }
}

function localWallNow(ctx) { return ctx.nowMs + ctx.localOffsetMinutes * 60000 }

function recDateTime(text, ctx) {
  var t = text.trim().replace(/\?+\s*$/, "").replace(PREFIX_WORDS, "").trim()
  var tl = t.toLowerCase().replace(/\s+/g, " ")
  var today = todayOf(ctx)
  var m
  if (tl === "now") {
    var s = formatWallDateTime(localWallNow(ctx))
    return dateResult(s, undefined, "datetime")
  }
  if (tl === "today" || tl === "tomorrow" || tl === "yesterday") {
    var dd = parseDatePhrase(tl, ctx)
    var ds = formatDateFull(dd, today)
    return dateResult(ds)
  }
  if (tl === "time" || tl === "current time" || tl === "what time is it" || tl === "what's the time") {
    var ts = formatWallTime(localWallNow(ctx), true)
    return dateResult(ts, undefined, "time")
  }
  // ISO week range: "week 44 2026"
  if ((m = /^week\s+(\d{1,2})(?:\s+(?:of\s+)?(\d{4}))?$/.exec(tl))) {
    var wk = Number(m[1]), yr = m[2] ? Number(m[2]) : isoWeekYearOf(today)
    if (wk >= 1 && wk <= 53) {
      var mon = isoWeekMonday(yr, wk)
      if (mon) {
        var sun = addDays(mon, 6)
        var txt = formatDayRange(mon, sun)
        return dateResult(txt)
      }
    }
    return null
  }
  // days until / since / between
  if ((m = /^days?\s+(?:until|till|to)\s+(.+)$/.exec(tl))) {
    var target = parseDatePhraseRolling(m[1], ctx)
    if (!target) return null
    var diff = daysBetween(today, target)
    var dtxt = formatNumber(diff, true) + (Math.abs(diff) === 1 ? " day" : " days")
    return dateResult(dtxt, numberToPlainString(diff))
  }
  if ((m = /^days?\s+(?:since|after)\s+(.+)$/.exec(tl))) {
    var target2 = parseDatePhrase(m[1], ctx)
    if (!target2) return null
    // Weekday names refer backwards for "since".
    var s2 = m[1].trim()
    if (!target2.explicitYear && Object.prototype.hasOwnProperty.call(WEEKDAY_LOOKUP, s2) && dayNumber(target2) > dayNumber(today)) {
      target2 = addDays(target2, -7)
    }
    var diff2 = daysBetween(target2, today)
    var dtxt2 = formatNumber(diff2, true) + (Math.abs(diff2) === 1 ? " day" : " days")
    return dateResult(dtxt2, numberToPlainString(diff2))
  }
  if ((m = /^days?\s+between\s+(.+?)\s+and\s+(.+)$/.exec(tl))) {
    var da = parseDatePhrase(m[1], ctx), db = parseDatePhrase(m[2], ctx)
    if (!da || !db) return null
    var diff3 = daysBetween(da, db)
    var adiff = Math.abs(diff3)
    var dtxt3 = formatNumber(adiff, true) + (adiff === 1 ? " day" : " days")
    return dateResult(dtxt3, numberToPlainString(adiff))
  }
  if ((m = /^(?:days?|days?\s+left)\s+(?:left\s+)?in\s+(?:this|the\s+current)\s+month$/.exec(tl))) {
    var left = daysInMonth(today.y, today.m) - today.d
    return dateResult(formatNumber(left, true) + (left === 1 ? " day" : " days"), numberToPlainString(left))
  }
  if ((m = /^workdays?\s+left\s+in\s+(?:this|the\s+current)\s+month$/.exec(tl))) {
    var endMonth = { y: today.y, m: today.m, d: daysInMonth(today.y, today.m) }
    var startNext = addDays(today, 1)
    var wl = dayNumber(startNext) > dayNumber(endMonth) ? 0 : countWeekdaysInclusive(startNext, endMonth)
    return dateResult(formatNumber(wl, true) + (wl === 1 ? " workday" : " workdays"), numberToPlainString(wl))
  }
  if ((m = /^workdays?\s+in\s+(\d{4})$/.exec(tl))) {
    var wy = Number(m[1])
    var wn = countWeekdaysInclusive({ y: wy, m: 1, d: 1 }, { y: wy, m: 12, d: 31 })
    return dateResult(formatNumber(wn, true) + (wn === 1 ? " workday" : " workdays"), numberToPlainString(wn))
  }
  if ((m = /^workdays?\s+in\s+([a-z]+)(?:\s+(\d{4}))?$/.exec(tl)) && monthFromWord(m[1])) {
    var wm = monthFromWord(m[1]), wy2 = m[2] ? Number(m[2]) : today.y
    var wn2 = countWeekdaysInclusive({ y: wy2, m: wm, d: 1 }, { y: wy2, m: wm, d: daysInMonth(wy2, wm) })
    return dateResult(formatNumber(wn2, true) + (wn2 === 1 ? " workday" : " workdays"), numberToPlainString(wn2))
  }
  if ((m = /^(?:work\s*)?hours?\s+in\s+(\d{4})$/.exec(tl))) {
    var hy = Number(m[1])
    var hwd = countWeekdaysInclusive({ y: hy, m: 1, d: 1 }, { y: hy, m: 12, d: 31 })
    var hrs = hwd * 8
    var htxt = formatNumber(hrs, true) + (hrs === 1 ? " work hour" : " work hours")
    return { answer: htxt, plain: numberToPlainString(hrs), chain: htxt + " (" + hwd + " workdays)", kind: "duration", conv: false }
  }
  if ((m = /^days?\s+in\s+(\d{4})$/.exec(tl))) {
    var dy = Number(m[1]); var dn = isLeapYear(dy) ? 366 : 365
    return dateResult(formatNumber(dn, true) + " days", numberToPlainString(dn))
  }
  if ((m = /^days?\s+in\s+([a-z]+)(?:\s+(\d{4}))?$/.exec(tl)) && monthFromWord(m[1])) {
    var dm = monthFromWord(m[1]), dyy = m[2] ? Number(m[2]) : today.y
    var dn2 = daysInMonth(dyy, dm)
    return dateResult(formatNumber(dn2, true) + " days", numberToPlainString(dn2))
  }
  // Weekday inside a future/relative week: "monday in 3 weeks"
  if ((m = /^(sun(?:day)?|mon(?:day)?|tue(?:sday|s)?|wed(?:nesday)?|thu(?:rsday|rs)?|fri(?:day)?|sat(?:urday)?)\s+in\s+(\d+)\s+(day|week|month|year)s?$/.exec(tl))) {
    var twd = weekdayFromWord(m[1]); var count = Number(m[2]); var unit = m[3]
    var landing = addCalendar(today, count, unit)
    var lwd = weekdayOf(landing)
    var weekStart = addDays(landing, -((lwd === 0 ? 7 : lwd) - 1))
    var hit = addDays(weekStart, (twd === 0 ? 7 : twd) - 1)
    var hitTxt = formatDateFull(hit, today)
    return dateResult(hitTxt)
  }
  // "next monday" / "last friday" / "this tuesday"
  if ((m = /^(next|last|this)\s+(sun(?:day)?|mon(?:day)?|tue(?:sday|s)?|wed(?:nesday)?|thu(?:rsday|rs)?|fri(?:day)?|sat(?:urday)?)$/.exec(tl))) {
    var kw = m[1], twd2 = weekdayFromWord(m[2]); var cur = weekdayOf(today)
    var delta
    if (kw === "next") delta = (twd2 - cur + 7) % 7 || 7
    else if (kw === "last") delta = -((cur - twd2 + 7) % 7 || 7)
    else delta = (twd2 - cur + 7) % 7
    var res = addDays(today, delta)
    return dateResult(formatDateFull(res, today))
  }
  // Date arithmetic: "march 5 + 5", "today + 3 weeks", "2027-03-05 + 3 weeks"
  var isClockish = /\d{1,2}:\d{2}/.test(t) || /\d\s*(?:am|pm)\b/i.test(t)
  var da = isClockish ? null : /^(.+?)\s+([+-])\s+(.+)$/.exec(t)
  if (!da && !isClockish) da = /^(today|tomorrow|yesterday)\s*([+-])\s*(.+)$/i.exec(t)
  if (da) {
    var baseDate = parseDatePhrase(da[1], ctx)
    if (baseDate) {
      var sign = da[2] === "-" ? -1 : 1
      var rhsText = da[3].trim()
      var cm = /^(\d+)\s*(day|days|week|weeks|month|months|year|years)$/i.exec(rhsText)
      if (cm) {
        var outDate = addCalendar(baseDate, sign * Number(cm[1]), cm[2].toLowerCase())
        var outTxt = formatDateFull(outDate, today)
        return dateResult(outTxt)
      }
      // Otherwise evaluate as a duration (hours/minutes/seconds allowed).
      var durVal = evalSubValue(rhsText, ctx)
      var daysToAdd = null
      if (typeof durVal === "number" && da[3].trim().match(/^\d+(?:\.\d+)?$/)) daysToAdd = durVal
      else if (isQty(durVal) && dimEq(durVal.d, D_TIME)) daysToAdd = durVal.v / 86400
      if (daysToAdd !== null) {
        if (Math.abs(daysToAdd - Math.round(daysToAdd)) < 1e-9) {
          var outD = addDays(baseDate, sign * Math.round(daysToAdd))
          return dateResult(formatDateFull(outD, today))
        }
        // Sub-day offsets produce a date-time.
        var baseMs = Date.UTC(baseDate.y, baseDate.m - 1, baseDate.d) + sign * (isQty(durVal) ? durVal.v * 1000 : durVal * 86400000)
        return dateResult(formatWallDateTime(baseMs), undefined, "datetime")
      }
    }
  }
  return null
}

// ---------------------------------------------------------------------------
// Time zones

var CITY_ZONES = (function() {
  var map = {}
  function add(iana, aliases) {
    var list = aliases.split(",")
    for (var i = 0; i < list.length; i++) map[list[i].trim().toLowerCase()] = iana
  }
  add("Europe/London", "london,ldn,lhr,uk,england,britain,great britain")
  add("Europe/Paris", "paris,cdg,fr,france")
  add("Europe/Berlin", "berlin,ber,de,germany,frankfurt,fra,muniche")
  add("Europe/Madrid", "madrid,mad,spain,barcelona,bcn")
  add("Europe/Rome", "rome,rom,italy,milan,mxp")
  add("Europe/Amsterdam", "amsterdam,ams,netherlands,holland")
  add("Europe/Brussels", "brussels,bru,belgium")
  add("Europe/Vienna", "vienna,vie,austria")
  add("Europe/Zurich", "zurich,zrh,switzerland,geneva,gva")
  add("Europe/Stockholm", "stockholm,arn,sweden")
  add("Europe/Oslo", "oslo,osl,norway")
  add("Europe/Copenhagen", "copenhagen,cph,denmark")
  add("Europe/Helsinki", "helsinki,hel,finland")
  add("Europe/Warsaw", "warsaw,waw,poland")
  add("Europe/Prague", "prague,prg,czechia,czech republic")
  add("Europe/Lisbon", "lisbon,lis,portugal,porto,opo")
  add("Europe/Dublin", "dublin,dub,ireland")
  add("Europe/Athens", "athens,ath,greece")
  add("Europe/Istanbul", "istanbul,ist,turkey,turkiye")
  add("Europe/Moscow", "moscow,dme,russia")
  add("Europe/Kyiv", "kyiv,kiev,ukraine")
  add("Europe/Bucharest", "bucharest,otp,romania")
  add("Europe/Budapest", "budapest,bud,hungary")
  add("Atlantic/Reykjavik", "reykjavik,reyk,iceland")
  add("America/New_York", "new york,nyc,ny,jfk,newark,ewr,boston,bos,washington,dca,dc,miami,mia,atlanta,atl,philadelphia,phl,detroit,dtw,charlotte,clt,orlando,mco,tampa,tpa,montreal,yul,toronto,yyz,ottawa,yow")
  add("America/Chicago", "chicago,ord,chi,dallas,dfw,houston,iah,hou,new orleans,msy,minneapolis,msp,st louis,stl,kansas city,mci,oklahoma city,okc,winnipeg,ywg,austin,aus,san antonio,sat,nashville,bna")
  add("America/Denver", "denver,den,salt lake city,slc,albuquerque,abq,el paso,elp,boise,boi")
  add("America/Phoenix", "phoenix,phx,tucson,tus,arizona")
  add("America/Los_Angeles", "los angeles,lax,la,san francisco,sfo,sf,bay area,san jose,sjc,san diego,san,seattle,sea,portland,pdx,las vegas,las,sacramento,smf,vancouver,yvr,victoria,yyj")
  add("America/Anchorage", "anchorage,anc,alaska")
  add("Pacific/Honolulu", "honolulu,hnl,hawaii")
  add("America/Mexico_City", "mexico city,mex,mexico,guadalajara,gdl,monterrey,mty")
  add("America/Bogota", "bogota,bog,colombia")
  add("America/Lima", "lima,lim,peru")
  add("America/Santiago", "santiago,scl,chile")
  add("America/Sao_Paulo", "sao paulo,gru,rio de janeiro,rio,gig,brasilia,bsb,brazil")
  add("America/Argentina/Buenos_Aires", "buenos aires,eze,argentina")
  add("America/Caracas", "caracas,ccs,venezuela")
  add("America/Panama", "panama,pty,panama city")
  add("America/Havana", "havana,hav,cuba")
  add("America/Jamaica", "kingston,kin,jamaica")
  add("America/Puerto_Rico", "san juan,sju,puerto rico")
  add("Africa/Cairo", "cairo,cai,egypt")
  add("Africa/Lagos", "lagos,los,nigeria")
  add("Africa/Nairobi", "nairobi,nbo,kenya")
  add("Africa/Johannesburg", "johannesburg,jnb,cape town,cpt,south africa")
  add("Africa/Casablanca", "casablanca,cas,morocco")
  add("Africa/Accra", "accra,acc,ghana")
  add("Africa/Addis_Ababa", "addis ababa,add,ethiopia")
  add("Africa/Algiers", "algiers,alg,algeria")
  add("Africa/Tunis", "tunis,tun,tunisia")
  add("Asia/Jerusalem", "tel aviv,tlv,jerusalem,jrs,israel")
  add("Asia/Dubai", "dubai,dxb,uae,abu dhabi,auh")
  add("Asia/Riyadh", "riyadh,ruh,saudi arabia,jeddah,jed")
  add("Asia/Qatar", "doha,doh,qatar")
  add("Asia/Kuwait", "kuwait,kwi")
  add("Asia/Bahrain", "bahrain,bah,manama")
  add("Asia/Tehran", "tehran,thr,iran")
  add("Asia/Karachi", "karachi,khi,pakistan,lahore,lhe,islamabad,isb")
  add("Asia/Kolkata", "mumbai,bom,delhi,del,new delhi,bangalore,bengaluru,blr,chennai,maa,kolkata,ccu,calcutta,hyderabad,hyd,pune,pnq,ahmedabad,amd,india")
  add("Asia/Dhaka", "dhaka,dac,bangladesh")
  add("Asia/Kathmandu", "kathmandu,ktm,nepal")
  add("Asia/Colombo", "colombo,cmb,sri lanka")
  add("Asia/Yangon", "yangon,rgn,myanmar")
  add("Asia/Bangkok", "bangkok,bkk,thailand,phuket,hkt")
  add("Asia/Ho_Chi_Minh", "ho chi minh,saigon,sgn,vietnam,hanoi,han")
  add("Asia/Singapore", "singapore,sin,sg")
  add("Asia/Kuala_Lumpur", "kuala lumpur,kul,malaysia")
  add("Asia/Jakarta", "jakarta,cgk,indonesia,bali,dps")
  add("Asia/Manila", "manila,mnl,philippines")
  add("Asia/Hong_Kong", "hong kong,hkg,hk")
  add("Asia/Shanghai", "shanghai,pvg,china,beijing,pek,bjs,shenzhen,szx,guangzhou,can,chengdu,ctu")
  add("Asia/Taipei", "taipei,tpe,taiwan")
  add("Asia/Seoul", "seoul,icn,sel,korea,south korea,busan,pus")
  add("Asia/Tokyo", "tokyo,hnd,nrt,tyo,japan,osaka,kix,kyoto,nagoya,ngo,sapporo,cts,fukuoka,fuk")
  add("Asia/Ulaanbaatar", "ulaanbaatar,uln,mongolia")
  add("Asia/Almaty", "almaty,ala,kazakhstan,astana,nqz")
  add("Asia/Tashkent", "tashkent,tas,uzbekistan")
  add("Asia/Baku", "baku,gyd,azerbaijan")
  add("Asia/Tbilisi", "tbilisi,tbs,georgia")
  add("Asia/Yerevan", "yerevan,evn,armenia")
  add("Asia/Kabul", "kabul,kbl,afghanistan")
  add("Australia/Sydney", "sydney,syd,australia,canberra,cbr")
  add("Australia/Melbourne", "melbourne,mel")
  add("Australia/Brisbane", "brisbane,bne,queensland,gold coast,ool")
  add("Australia/Perth", "perth,per")
  add("Australia/Adelaide", "adelaide,adl")
  add("Australia/Darwin", "darwin,drw")
  add("Australia/Hobart", "hobart,hba,tasmania")
  add("Pacific/Auckland", "auckland,akl,new zealand,nz,wellington,wlg,christchurch,chc")
  add("Pacific/Fiji", "fiji,suva,suv,nadi,nan")
  add("Pacific/Guam", "guam,gum")
  add("Pacific/Tahiti", "tahiti,ppt,papeete")
  add("UTC", "utc,gmt,zulu,etc/utc,etc/gmt")
  return map
})()

function resolveZone(ctx, raw) {
  if (!raw) return null
  var s = String(raw).trim().toLowerCase().replace(/[.?!]+$/, "").replace(/\s+/g, " ")
  if (!s) return null
  if (s === "here" || s === "local" || s === "local time" || s === "my time") {
    return { key: s, iana: ctx.localZone, offset: ctx.localOffsetMinutes }
  }
  var iana = Object.prototype.hasOwnProperty.call(CITY_ZONES, s) ? CITY_ZONES[s] : null
  if (!iana && ctx.tzOffsets) {
    var us = s.replace(/ /g, "_")
    for (var k in ctx.tzOffsets) {
      if (k.toLowerCase() === us || k.toLowerCase() === s) { iana = k; break }
    }
  }
  if (!iana) return null
  if (iana === "UTC" || iana === "Etc/UTC" || iana === "Etc/GMT") return { key: s, iana: iana, offset: 0 }
  if (ctx.localZone && iana === ctx.localZone) return { key: s, iana: iana, offset: ctx.localOffsetMinutes }
  if (ctx.tzOffsets && typeof ctx.tzOffsets[iana] === "number") {
    return { key: s, iana: iana, offset: ctx.tzOffsets[iana] }
  }
  return { key: s, iana: iana, offset: null }
}

// Parse "5pm", "5:30 pm", "17:30", "17:30:00"? → {min: minutesOfDay, h24, m}
function parseClockText(raw) {
  var s = String(raw).trim().toLowerCase().replace(/\s+/g, " ").replace(/\./g, "")
  var m
  if ((m = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)$/.exec(s))) {
    var h = Number(m[1]); var mm = m[2] ? Number(m[2]) : 0
    if (h < 1 || h > 12 || mm > 59) return null
    var h24 = h % 12
    if (m[3] === "pm") h24 += 12
    return { h24: h24, m: mm, min: h24 * 60 + mm }
  }
  if ((m = /^(\d{1,2}):(\d{2})$/.exec(s))) {
    var h2 = Number(m[1]), m2 = Number(m[2])
    if (h2 > 23 || m2 > 59) return null
    return { h24: h2, m: m2, min: h2 * 60 + m2 }
  }
  return null
}

function formatMinutes12(totalMin) {
  var dayMin = ((totalMin % 1440) + 1440) % 1440
  return formatWallTime(dayMin * 60000, true)
}

function recTime(text, ctx) {
  var t = text.trim().replace(/\?+\s*$/, "").replace(PREFIX_WORDS, "").trim()
  var tl = t.toLowerCase().replace(/\s+/g, " ")
  var m
  // "time in 4 hours in Tokyo" / "time in Tokyo + 4 hours" / "time in Tokyo"
  if ((m = /^time\s+in\s+(\d+(?:\.\d+)?)\s*(seconds?|secs?|s|minutes?|mins?|hours?|hrs?|h|days?|weeks?)(?:\s+in\s+(.+))?$/.exec(tl))) {
    var dur = timeWordSeconds(Number(m[1]), m[2])
    if (dur === null) return null
    var off = ctx.localOffsetMinutes
    if (m[3]) {
      var z = resolveZone(ctx, m[3])
      if (!z || z.offset === null || z.offset === undefined) return null
      off = z.offset
    }
    return dateResult(formatWallTime(ctx.nowMs + dur * 1000 + off * 60000, true), undefined, "time")
  }
  if ((m = /^time\s+in\s+(.+?)\s*([+-])\s*(\d+(?:\.\d+)?)\s*(seconds?|secs?|s|minutes?|mins?|hours?|hrs?|h|days?|weeks?)$/.exec(tl))) {
    var z2 = resolveZone(ctx, m[1])
    var dur2 = timeWordSeconds(Number(m[3]), m[4])
    if (!z2 || z2.offset === null || z2.offset === undefined || dur2 === null) return null
    var delta = (m[2] === "-" ? -1 : 1) * dur2 * 1000
    return dateResult(formatWallTime(ctx.nowMs + delta + z2.offset * 60000, true), undefined, "time")
  }
  if ((m = /^time\s+in\s+(.+)$/.exec(tl))) {
    var z3 = resolveZone(ctx, m[1])
    if (!z3 || z3.offset === null || z3.offset === undefined) return null
    return dateResult(formatWallTime(ctx.nowMs + z3.offset * 60000, true), undefined, "time")
  }
  // Relative date-times: "in 4 hours", "4 hours from now", optionally "in Tokyo"
  if ((m = /^(?:in\s+(\d+(?:\.\d+)?)\s*(seconds?|secs?|s|minutes?|mins?|hours?|hrs?|h|days?|weeks?)|(\d+(?:\.\d+)?)\s*(seconds?|secs?|s|minutes?|mins?|hours?|hrs?|h|days?|weeks?)\s+from\s+now)(?:\s+in\s+(.+))?$/.exec(tl))) {
    var num = Number(m[1] !== undefined ? m[1] : m[3])
    var unit = m[2] !== undefined ? m[2] : m[4]
    var secs = timeWordSeconds(num, unit)
    if (secs === null) return null
    var off2 = ctx.localOffsetMinutes
    if (m[5]) {
      var z4 = resolveZone(ctx, m[5])
      if (!z4 || z4.offset === null || z4.offset === undefined) return null
      off2 = z4.offset
    }
    var wm = ctx.nowMs + secs * 1000 + off2 * 60000
    return dateResult(formatWallDateTime(wm), undefined, "datetime")
  }
  // Time zone difference: "time diff Paris", "diff tokyo", "time difference to sf"
  if ((m = /^(?:time\s+)?(?:diff|difference)(?:\s+between)?(?:\s+here\s+and)?\s+(.+?)(?:\s+and\s+(?:here|local))?$/.exec(tl))) {
    var z5 = resolveZone(ctx, m[1])
    if (!z5 || z5.offset === null || z5.offset === undefined) return null
    var dmin = z5.offset - ctx.localOffsetMinutes
    if (dmin === 0) return dateResult("same time", undefined, "timezone")
    var ah = Math.floor(Math.abs(dmin) / 60), am = Math.abs(dmin) % 60
    var parts = []
    if (ah) parts.push(ah + (ah === 1 ? " hour" : " hours"))
    if (am) parts.push(am + (am === 1 ? " minute" : " minutes"))
    var phrase = parts.join(" ") + (dmin > 0 ? " ahead" : " behind")
    return dateResult(phrase, undefined, "timezone")
  }
  // Unix timestamps range: "from 1700000000 to 1700003600"
  if ((m = /^from\s+(\d{9,13})\s+to\s+(\d{9,13})$/.exec(tl))) {
    var ta = Number(m[1]), tb = Number(m[2])
    if (m[1].length === 13) ta = ta / 1000
    if (m[2].length === 13) tb = tb / 1000
    var secDiff = Math.abs(tb - ta)
    var dstr = formatDuration(secDiff)
    return { answer: dstr, plain: dstr, chain: dstr, kind: "duration", conv: false }
  }
  // "10pm to 2am" / "09:00 to 17:30"
  if ((m = /^(.+?)\s+to\s+(.+)$/.exec(tl))) {
    var ca = parseClockText(m[1]), cb = parseClockText(m[2])
    if (ca && cb) {
      var dm = cb.min - ca.min
      if (dm < 0) dm += 1440
      var rd = formatDuration(dm * 60)
      return { answer: rd, plain: rd, chain: rd, kind: "duration", conv: false }
    }
  }
  // "5pm ldn in sf" / "17:30 Tokyo in London" / "5pm in Tokyo"
  if ((m = /^(.+?)\s+in\s+(.+)$/.exec(tl)) && /(?::\d{2}|\d\s*(?:am|pm)\b)/.test(m[1])) {
    var rightZone = resolveZone(ctx, m[2])
    if (!rightZone || rightZone.offset === null || rightZone.offset === undefined) return null
    var clockIn = splitClockAndZone(m[1], ctx)
    if (!clockIn) return null
    var srcOff = clockIn.zone ? clockIn.zone.offset : ctx.localOffsetMinutes
    var clock = clockIn.clock
    var utcMs = clock.min * 60000 - srcOff * 60000
    var wall = utcMs + rightZone.offset * 60000
    return dateResult(formatWallTime(wall, true), undefined, "time")
  }
  // "5pm tokyo + 3 hours" / "9:30am Paris - 2 hours"
  if ((m = /^((?:\d{1,2}(?::\d{2})?\s*(?:am|pm))|\d{1,2}:\d{2})\s+([a-z][a-z .]*?)\s*([+-])\s*(.+)$/i.exec(tl))) {
    var zc = resolveZone(ctx, m[2])
    if (zc && zc.offset !== null && zc.offset !== undefined) {
      var cbase = parseClockText(m[1])
      var cdelta = clockOffsetMinutes(m[4], ctx)
      if (cbase && cdelta !== null) {
        return dateResult(formatMinutes12(cbase.min + (m[3] === "-" ? -1 : 1) * cdelta), undefined, "time")
      }
    }
  }
  // Clock arithmetic: "3:45pm + 5" (bare number = hours), "5pm + 3 hours"
  if ((m = /^(.+?)\s*([+-])\s*(.+)$/.exec(tl)) && /(?::\d{2}|\d\s*(?:am|pm)\b)/.test(m[1])) {
    var c0 = parseClockText(m[1].trim())
    if (!c0) return null
    var sign = m[2] === "-" ? -1 : 1
    var addMin = clockOffsetMinutes(m[3].trim(), ctx)
    if (addMin === null) return null
    return dateResult(formatMinutes12(c0.min + sign * addMin), undefined, "time")
  }
  return null
}

// Parse a clock expression optionally followed by a city: "5pm ldn".
function splitClockAndZone(raw, ctx) {
  var s = String(raw).trim()
  var c = parseClockText(s)
  if (c) return { clock: c, zone: null }
  var m = /^(.+?)\s+([a-z][a-z .]+)$/.exec(s.toLowerCase())
  if (!m) return null
  var c2 = parseClockText(m[1])
  if (!c2) return null
  var z = resolveZone(ctx, m[2])
  if (!z || z.offset === null || z.offset === undefined) return null
  return { clock: c2, zone: z }
}

// RHS of clock arithmetic: bare number = hours, otherwise evaluate duration.
function clockOffsetMinutes(rhsText, ctx) {
  if (/^\d+(?:\.\d+)?$/.test(rhsText)) return Number(rhsText) * 60
  var rv = evalSubValue(rhsText, ctx)
  if (isQty(rv) && dimEq(rv.d, D_TIME)) return rv.v / 60
  if (typeof rv === "number") return rv * 60
  return null
}

function timeWordSeconds(n, unit) {
  var u = unit.toLowerCase()
  if (/^(s|sec|secs|second|seconds)$/.test(u)) return n
  if (/^(min|mins|minute|minutes)$/.test(u)) return n * 60
  if (/^(h|hr|hrs|hour|hours)$/.test(u)) return n * 3600
  if (/^(d|day|days)$/.test(u)) return n * 86400
  if (/^(w|wk|wks|week|weeks)$/.test(u)) return n * 604800
  return null
}

// Pace: "13:24 min/mile in mph"
function recPace(text, ctx) {
  var t = text.trim().replace(/\?+\s*$/, "")
  var m = /^(\d{1,3}):([0-5]\d)\s*(?:min(?:ute)?s?\s*)?(?:\/|per\s+)\s*([a-z0-9 ]+?)\s+(?:in|to|as)\s+(.+)$/i.exec(t)
  if (!m) return null
  var secs = Number(m[1]) * 60 + Number(m[2])
  var dist = evalSubValue(m[3], ctx)
  if (!isQty(dist) || !dimEq(dist.d, D_LENGTH) || dist.v === 0) return null
  var pace = applyDiv(makeUnitQty(secs, lookupUnit("s")), dist)
  var target = parseUnitTarget(tokenize(m[4], ctx), ctx)
  return rVal(convertToTarget(pace, target), ctx)
}

// Transfer time: "transfer 1 TB at 100 Mbps", "transfer 50 GB at 10 MB/s"
function recTransfer(text, ctx) {
  var t = text.trim().replace(/\?+\s*$/, "")
  var m = /^(?:transfer|download|upload|copy|sync)\s+(.+?)\s+(?:at|@)\s+(.+)$/i.exec(t)
  if (!m) return null
  var size = evalSubValue(m[1], ctx)
  var rate = evalSubValue(m[2], ctx)
  if (!isQty(size) || !dimEq(size.d, D_DATA)) return null
  if (!isQty(rate) || !dimEq(rate.d, D_DATARATE) || rate.v === 0) return null
  var seconds = size.v / rate.v
  var txt = formatDuration(seconds)
  return { answer: txt, plain: txt, chain: txt, kind: "duration", conv: false }
}

// __RECOGNIZERS__

var RECOGNIZERS = [recDateTime, recTime, recPace, recTransfer, recFinance, recPercentPhrases, recSpokenMath]

function evaluateRecognizers(text, ctx) {
  for (var i = 0; i < RECOGNIZERS.length; i++) {
    try {
      var r = RECOGNIZERS[i](text, ctx)
      if (r) return r
    } catch (e) {
      if (e instanceof CalcError) {
        if (e.kind === "rates") {
          return { answer: "Exchange rates unavailable", plain: "", kind: "error", error: e.message, conv: false }
        }
        return null
      }
      return null
    }
  }
  return null
}


// ---------------------------------------------------------------------------
// UI helpers: timezone list for the host probe, and syntax highlighting

function timezoneIds() {
  var seen = {}
  var out = []
  for (var alias in CITY_ZONES) {
    if (!Object.prototype.hasOwnProperty.call(CITY_ZONES, alias)) continue
    var zone = CITY_ZONES[alias]
    if (!seen[zone]) { seen[zone] = true; out.push(zone) }
  }
  out.sort()
  return out
}

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
}

var HIGHLIGHT_OPERATORS = (function() {
  var words = ("to in into as of off on per mod and plus minus times divided over by from at " +
    "until till since left between next last this ago later after before").split(" ")
  var map = {}
  for (var i = 0; i < words.length; i++) map[words[i]] = true
  return map
})()

var HIGHLIGHT_WORDS = (function() {
  var words = ("to in into as of off on per mod and plus minus times divided over by from at " +
    "until till since left between next last this today tomorrow yesterday now time " +
    "am pm tip tax vat gst discount split square cube root power squared cubed factorial " +
    "half quarter double triple percent percentage what is are nearest decimal places " +
    "fraction improper mixed number binary octal hex hexadecimal base timespan duration " +
    "years months weeks days hours minutes seconds workdays workhours compound interest " +
    "annually monthly weekly daily quarterly transfer download upload copy sync rise set " +
    "ago later after before diff difference current work hour hours day days week weeks " +
    "month months year years").split(" ")
  var map = {}
  for (var i = 0; i < words.length; i++) map[words[i]] = true
  return map
})()

function highlightColor(value, fallback) {
  return /^#[0-9a-fA-F]{6}$/.test(String(value || "")) ? String(value) : fallback
}

// Returns a StyledText-safe string with expression tokens colored. Every raw
// character is HTML-escaped before it reaches the Text item.
function highlight(text, palette) {
  var raw = String(text === null || text === undefined ? "" : text)
  palette = palette || {}
  var textColor = highlightColor(palette.text, "#e0def4")
  var numColor = highlightColor(palette.num, "#9ccfd8")
  var opColor = highlightColor(palette.op, "#ebbcba")
  var unitColor = highlightColor(palette.unit, "#f6c177")
  var fnColor = highlightColor(palette.fn, "#c4a7e7")

  function wrap(color, chunk) {
    if (!chunk) return ""
    if (color === textColor) return escapeHtml(chunk)
    return '<font color="' + color + '">' + escapeHtml(chunk) + "</font>"
  }

  var out = ""
  var pos = 0
  while (pos < raw.length) {
    var rest = raw.slice(pos)
    var m
    if ((m = /^\s+/.exec(rest))) {
      out += escapeHtml(m[0])
      pos += m[0].length
      continue
    }
    if ((m = /^(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(rest))) {
      out += wrap(numColor, m[0])
      pos += m[0].length
      continue
    }
    if ((m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(rest))) {
      var word = m[0]
      var lower = word.toLowerCase()
      var tail = rest.slice(word.length)
      var color = textColor
      if (/^\s*\(/.test(tail)) color = fnColor
      else if (lower === "pi" || lower === "tau" || lower === "phi" || lower === "e") color = numColor
      else if (HIGHLIGHT_OPERATORS[lower]) color = opColor
      else if (lookupUnit(lower, null) || currencyKnown(word)) color = unitColor
      else if (HIGHLIGHT_WORDS[lower]) color = fnColor
      out += wrap(color, word)
      pos += word.length
      continue
    }
    if ((m = /^[+\-*/^%!?=<>]+/.exec(rest))) {
      out += wrap(opColor, m[0])
      pos += m[0].length
      continue
    }
    if ((m = /^[()\[\]{},.:;]/.exec(rest))) {
      out += wrap(opColor, m[0])
      pos += m[0].length
      continue
    }
    if ((m = /^[^\x00-\x7f]/.exec(rest))) {
      out += wrap(unitColor, m[0])
      pos += m[0].length
      continue
    }
    out += escapeHtml(rest.charAt(0))
    pos += 1
  }
  return out
}

function currencyKnown(name) {
  if (!name) return false
  var lower = String(name).toLowerCase()
  if (Object.prototype.hasOwnProperty.call(CURRENCY_BY_NAME, lower)) return true
  if (Object.prototype.hasOwnProperty.call(CURRENCY_SYMBOLS, name)) return true
  if (Object.prototype.hasOwnProperty.call(CURRENCY_LOWER_CODES, lower)) return true
  if (/^[A-Z]{3}$/.test(name) && CURRENCY_CODES[name]) return true
  if (MINOR_UNITS[lower]) return true
  return lower === "sats" || lower === "satoshi" || lower === "satoshis"
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    calculate: calculate,
    timezoneIds: timezoneIds,
    highlight: highlight,
    _internals: {
      tokenize: tokenize, splitTopKeyword: splitTopKeyword, parseFormatTarget: parseFormatTarget,
      applyFormatConversion: applyFormatConversion, evalTokens: evalTokens, evaluateArithmetic: evaluateArithmetic,
      Parser: Parser, lookupUnit: lookupUnit, lookupCurrency: lookupCurrency, valueToResult: valueToResult,
      CalcError: CalcError
    }
  }
}
