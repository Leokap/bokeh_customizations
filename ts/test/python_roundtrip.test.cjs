// End-to-end: the formatter as built and serialized by Python, loaded into BokehJS.
// Bokeh does not send properties whose value equals the Python default, so the
// browser uses the JS defaults for those. Tests that build models in JS with all
// properties given cannot catch a mismatch there; this one can.
"use strict"
const {test, describe, after} = require("node:test")
const assert = require("node:assert/strict")
const path = require("node:path")
const fs = require("node:fs")
const {execFileSync} = require("node:child_process")
const {load, close} = require("./bokeh_env.cjs")

const {Bokeh, local_time: L} = load()
after(close)

const ROOT = path.resolve(__dirname, "..", "..")

function python() {
  if (process.env.PYTHON != null) {
    return process.env.PYTHON
  }
  for (const candidate of [path.join(ROOT, ".venv", "bin", "python"), path.join(ROOT, ".venv", "Scripts", "python.exe")]) {
    if (fs.existsSync(candidate)) {
      return candidate
    }
  }
  throw new Error("python not found; run `uv sync` or set PYTHON")
}

const SCRIPT = `
import json
from bokeh.embed import json_item
from bokeh.plotting import figure
from bokeh_customizations import standard_figure

from bokeh_customizations import (
    LocalDatetimeHoverFormatter,
    LocalDatetimeTicker,
    LocalDatetimeTickFormatter,
    LocalTimeDstMarkers,
)

ours = standard_figure(time_zone="UTC").xaxis[0].formatter
ref = figure(x_axis_type="datetime").xaxis[0].formatter
# Python's defaults spelled out (Bokeh never sends values equal to them).
defaults = {
    cls.__name__: {
        k: v
        for k, v in cls().properties_with_values(include_defaults=True).items()
        if isinstance(v, (str, int, float, bool, type(None)))
    }
    for cls in (
        LocalDatetimeTicker,
        LocalDatetimeTickFormatter,
        LocalDatetimeHoverFormatter,
        LocalTimeDstMarkers,
    )
}
print(json.dumps({"ours": json_item(ours), "ref": json_item(ref), "defaults": defaults}))
`

function from_python() {
  const out = JSON.parse(execFileSync(python(), ["-c", SCRIPT], {cwd: ROOT, stdio: ["ignore", "pipe", "ignore"]}).toString())
  Bokeh.require("base").register_models({
    LocalDatetimeTickFormatter: L.LocalDatetimeTickFormatter,
    LocalDatetimeTicker: L.LocalDatetimeTicker,
    LocalDatetimeHoverFormatter: L.LocalDatetimeHoverFormatter,
    LocalTimeDstMarkers: L.LocalTimeDstMarkers,
  })
  const {Document} = Bokeh.require("document")
  const root = (item) => Document.from_json(item.doc).roots()[0]
  return {ours: root(out.ours), ref: root(out.ref), defaults: out.defaults}
}

describe("formatter as sent by Python", () => {
  const {ours, ref, defaults} = from_python()
  const DatetimeTicker = Bokeh.require("models/tickers/datetime_ticker").DatetimeTicker
  const ticker = new DatetimeTicker()

  test("is a LocalDatetimeTickFormatter", () => {
    assert.ok(ours instanceof L.LocalDatetimeTickFormatter)
  })

  test("UTC labels equal bokeh's DatetimeAxis from microseconds to decades", () => {
    const t0 = Date.parse("2024-01-10T12:00:00.123Z")
    let checked = 0
    for (let span = 0.01; span < 20 * 365 * 86400e3; span *= 1.3) {
      const major = ticker.get_ticks(t0, t0 + span, null, null).major
      if (major.length > 1) {
        assert.deepEqual(ours.doFormat(major, {loc: 0}), ref.doFormat(major, {loc: 0}), `span ${span} ms`)
        checked++
      }
    }
    assert.ok(checked > 50)
  })

  // Python and JS defaults must agree: the ones equal to Python's are not sent.
  for (const [name, py_defaults] of Object.entries(defaults)) {
    test(`${name}: Python defaults equal JS defaults`, () => {
      const from_js = new L[name]()
      let compared = 0
      for (const [attr, py_value] of Object.entries(py_defaults)) {
        if (attr == "name" || !(attr in from_js.properties)) {
          continue
        }
        assert.deepEqual(from_js.properties[attr].get_value(), py_value, `${name}.${attr}`)
        compared++
      }
      assert.ok(compared >= 3, `${name}: only ${compared} properties compared`)
    })
  }
})
