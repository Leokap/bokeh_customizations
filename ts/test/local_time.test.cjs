// Tests for the local-time tick logic. Run with `node --test ts/test/` after `uv run python build_js.py`.
"use strict"
const {test, describe, after} = require("node:test")
const assert = require("node:assert/strict")
const {load, close} = require("./bokeh_env.cjs")

const {Bokeh, local_time: L} = load()
after(close)

const ONE_S = 1e3
const MIN = 60e3
const H = 60 * MIN
const D = 24 * H
const utc = (iso) => Date.parse(iso.endsWith("Z") ? iso : `${iso}Z`)

/** "YYYY-MM-DD HH:MM" in `tz`, computed with toLocaleString (independent of our offset code). */
function local(ms, tz) {
  const opts = typeof tz == "string" ? {timeZone: tz} : {timeZone: "UTC"}
  const shifted = typeof tz == "string" ? ms : ms + tz * 1000
  return new Date(shifted).toLocaleString("sv-SE", opts).slice(0, 16)
}

const DatetimeTickFormatter = Bokeh.require("models/formatters/datetime_tick_formatter").DatetimeTickFormatter

/**
 * bokeh's CONTEXTUAL_DATETIME_FORMATTER (bokeh/models/formatters.py, the
 * default formatter of DatetimeAxis), built from `Top` and `Context` classes.
 */
function contextual(Top, Context, attrs = {}) {
  const empty = {seconds: "", minsec: "", minutes: "", hourmin: "", hours: "", days: "", months: "", years: ""}
  return new Top({
    microseconds: "%fus", milliseconds: "%3Nms", seconds: "%T", minsec: "%T", minutes: "%H:%M",
    hourmin: "%H:%M", hours: "%H:%M", days: "%b %d", months: "%b %Y", years: "%Y",
    strip_leading_zeros: ["microseconds", "milliseconds", "seconds"],
    boundary_scaling: false, context_which: "all",
    context: new Context({
      microseconds: "%T", milliseconds: "%T", seconds: "%b %d, %Y", minsec: "%b %d, %Y", minutes: "%b %d, %Y",
      hourmin: "%b %d, %Y", hours: "%b %d, %Y", days: "%Y", months: "", years: "",
      boundary_scaling: false, hide_repeats: true, context_which: "all",
      context: new Context({
        ...empty, microseconds: "%b %d, %Y", milliseconds: "%b %d, %Y",
        boundary_scaling: false, hide_repeats: true, context: null,
      }),
    }),
    ...attrs,
  })
}

function ticker(tz, attrs = {}) {
  return new L.LocalDatetimeTicker({time_zone: tz, ...attrs})
}

function ticks(tz, low, high, attrs = {}) {
  const t = ticker(tz, attrs)
  return L.compute_local_ticks(low, high, t.offset, t.composite, t.schemes, t.desired_num_ticks)
}

describe("scheme selection follows bokeh's CompositeTicker with desired_num_ticks = 6", () => {
  const base = utc("2024-01-10T00:00")  // a Wednesday, no DST nearby
  const cases = [
    [0.5 * 1000, "sub-second"],
    [10 * MIN, "seconds/minutes"],
    [6 * H, "hours"],
    [18 * H, "3 hours"],
    [36 * H, "6 hours"],
    [3 * D, "12 hours"],
    [6 * D, "midnights"],
    [21 * D, "weekends"],
    [31 * D, "mondays"],
    [34 * D, "mondays"],  // one month plus DataRange1d padding
    [90 * D, "mondays/2"],
    [200 * D, "months"],
    [400 * D, "months/2"],
    [5 * 365 * D, "years"],
  ]
  for (const [range, scheme] of cases) {
    test(`${range / H} h -> ${scheme}`, () => {
      assert.equal(ticks("Europe/Berlin", base, base + range).scheme, scheme)
    })
  }

  // Boundaries between two single-interval schemes: bokeh switches where
  // |n - R/a| == |n - R/b|, i.e. R = 2n / (1/a + 1/b).
  const boundary = (a, b) => 12 / (1 / a + 1 / b)
  const boundaries = [
    // The adaptive hours ticker (1-2 h) is kept while the ideal interval R/n is
    // within its own range, so the switch is at R = 6 * 2 h.
    [12 * H, "hours", "3 hours"],
    [boundary(3 * H, 6 * H), "3 hours", "6 hours"],
    [boundary(6 * H, 12 * H), "6 hours", "12 hours"],
    [boundary(12 * H, D), "12 hours", "midnights"],
    [boundary(D, 3.5 * D), "midnights", "weekends"],
    [boundary(3.5 * D, 7 * D), "weekends", "mondays"],
    [boundary(7 * D, 14 * D), "mondays", "mondays/2"],
    [boundary(14 * D, 30 * D), "mondays/2", "months"],
  ]
  for (const [R, below, above] of boundaries) {
    test(`boundary ${below} | ${above} at ${(R / D).toFixed(2)} days`, () => {
      assert.equal(ticks("Europe/Berlin", base, base + 0.98 * R).scheme, below)
      assert.equal(ticks("Europe/Berlin", base, base + 1.02 * R).scheme, above)
    })
  }

  test("desired_num_ticks shifts the boundaries", () => {
    assert.equal(ticks("Europe/Berlin", base, base + 6 * D, {desired_num_ticks: 3}).scheme, "weekends")
  })
})

describe("minor ticks below 3 hours", () => {
  test("minor_step divides into 3 to 6 round parts", () => {
    const cases = [
      [1, 0.25], [500, 100], [ONE_S, 250], [2 * ONE_S, 500], [5 * ONE_S, ONE_S], [10 * ONE_S, 2 * ONE_S],
      [15 * ONE_S, 5 * ONE_S], [20 * ONE_S, 5 * ONE_S], [30 * ONE_S, 10 * ONE_S], [MIN, 15 * ONE_S],
      [2 * MIN, 30 * ONE_S], [5 * MIN, MIN], [10 * MIN, 2 * MIN], [15 * MIN, 5 * MIN], [20 * MIN, 5 * MIN],
      [30 * MIN, 10 * MIN], [H, 15 * MIN], [2 * H, 30 * MIN],
    ]
    for (const [interval, step] of cases) {
      assert.equal(L.minor_step(interval), step, `interval ${interval}`)
    }
  })

  test("~2 minutes: 20 s majors, 5 s minors", () => {
    const {major, minor, scheme} = ticks("Europe/Berlin", utc("2024-01-10T01:59:30"), utc("2024-01-10T02:01:30"))
    assert.equal(scheme, "seconds/minutes")
    assert.equal(major[1] - major[0], 20 * ONE_S)
    assert.equal(minor.length, 24 - major.length + 1)
    assert.ok(minor.every((t) => t % (5 * ONE_S) == 0 && !major.includes(t)))
  })

  test("~6 hours: 1 h majors, 15 min minors, local alignment for +05:45", () => {
    const {major, minor} = ticks(20700, utc("2024-01-10T00:00"), utc("2024-01-10T06:00"))
    assert.ok(major.every((t) => (t + 20700 * ONE_S) % H == 0))
    assert.ok(minor.every((t) => (t + 20700 * ONE_S) % (15 * MIN) == 0))
    assert.ok(minor.length >= 3 * major.length)
  })
})

describe("ticks per scheme in Europe/Berlin", () => {
  const tz = "Europe/Berlin"

  test("~1 day: majors every 3 h at local 00, 03, ...; minors every hour", () => {
    const {major, minor} = ticks(tz, utc("2024-01-10T00:00"), utc("2024-01-10T18:00"))
    assert.deepEqual(major.map((t) => local(t, tz).slice(11)), ["03:00", "06:00", "09:00", "12:00", "15:00", "18:00"])
    assert.ok(minor.every((t) => local(t, tz).endsWith(":00")))
    assert.ok(minor.every((t) => !major.includes(t)))
    assert.equal(minor.length, 18 - 6 + 1)
  })

  test("~1 week: majors at local midnights, minors at local 06/12/18", () => {
    const {major, minor} = ticks(tz, utc("2024-01-10T00:00"), utc("2024-01-16T00:00"))
    assert.ok(major.every((t) => local(t, tz).endsWith("00:00")))
    assert.equal(major.length, 6)
    assert.deepEqual([...new Set(minor.map((t) => local(t, tz).slice(11)))].sort(), ["06:00", "12:00", "18:00"])
  })

  const weekday = (t) => new Date(t).toLocaleDateString("en-US", {timeZone: tz, weekday: "short"})

  test("~3 weeks: majors at Saturday and Monday 00:00, minors at the other midnights", () => {
    const {major, minor, scheme} = ticks(tz, utc("2024-01-01T00:00"), utc("2024-01-22T00:00"))
    assert.equal(scheme, "weekends")
    assert.ok(major.every((t) => local(t, tz).endsWith("00:00") && ["Sat", "Mon"].includes(weekday(t))))
    assert.equal(major.length, 6)  // Mon Jan 1 00:00 local is before the range
    assert.ok(minor.every((t) => local(t, tz).endsWith("00:00") && !["Sat", "Mon"].includes(weekday(t))))
    assert.equal(major.length + minor.length, 21)
  })

  test("~1 month: majors at Monday 00:00, minors at the other midnights", () => {
    const {major, minor, scheme} = ticks(tz, utc("2024-01-01T00:00"), utc("2024-02-01T00:00"))
    assert.equal(scheme, "mondays")
    assert.deepEqual(major.map((t) => local(t, tz).slice(5)), ["01-08 00:00", "01-15 00:00", "01-22 00:00", "01-29 00:00"])
    assert.ok(minor.every((t) => local(t, tz).endsWith("00:00") && weekday(t) != "Mon"))
    assert.equal(major.length + minor.length, 31)
  })

  test("~3 months: Monday 00:00 every two weeks, weekend boundaries as minors", () => {
    const {major, minor, scheme} = ticks(tz, utc("2024-01-01T00:00"), utc("2024-04-01T00:00"))
    assert.equal(scheme, "mondays/2")
    // Every second Monday counted from 1970-01-05.
    assert.deepEqual(major.map((t) => local(t, tz).slice(5)), [
      "01-08 00:00", "01-22 00:00", "02-05 00:00", "02-19 00:00", "03-04 00:00", "03-18 00:00", "04-01 00:00",
    ])
    assert.ok(minor.every((t) => ["Sat", "Mon"].includes(weekday(t))))
    assert.equal(minor.length, 19)  // 26 weekend boundaries, 7 are majors
  })

  test("two-weekly Mondays stay the same when panning", () => {
    const a = ticks(tz, utc("2024-01-01T00:00"), utc("2024-04-01T00:00")).major
    const b = ticks(tz, utc("2024-01-10T00:00"), utc("2024-04-10T00:00")).major
    assert.deepEqual(b.filter((t) => a.includes(t)), a.filter((t) => t >= utc("2024-01-10T00:00")))
  })

  test("~7 months: month majors, Monday minors", () => {
    const {major, minor, scheme} = ticks(tz, utc("2024-01-01T00:00"), utc("2024-08-01T00:00"))
    assert.equal(scheme, "months")
    assert.ok(major.every((t) => local(t, tz).slice(8) == "01 00:00"))
    assert.ok(minor.length > 20 && minor.every((t) => weekday(t) == "Mon" && local(t, tz).endsWith("00:00")))
  })

  test("~14 months: every second month, minors every second Monday", () => {
    const {major, minor, scheme} = ticks(tz, utc("2024-01-01T00:00"), utc("2025-03-01T00:00"))
    assert.equal(scheme, "months/2")
    assert.ok(major.every((t) => local(t, tz).slice(8) == "01 00:00"))
    const monday = (t) => Math.round((t + 3600e3 * 2) / D)  // local day index, any offset <= 2 h
    assert.ok(minor.every((t) => weekday(t) == "Mon"))
    assert.ok(minor.slice(1).every((t, i) => (monday(t) - monday(minor[i])) == 14))
  })

  test("~2 years: every fourth month, month starts as minors", () => {
    const {major, minor, scheme} = ticks(tz, utc("2024-01-01T00:00"), utc("2026-01-01T00:00"))
    assert.equal(scheme, "months/4")
    assert.deepEqual(major.map((t) => local(t, tz).slice(0, 7)), ["2024-05", "2024-09", "2025-01", "2025-05", "2025-09", "2026-01"])
    assert.equal(minor.length, 24 - major.length)  // every other month start in the range
    assert.ok(minor.every((t) => local(t, tz).slice(8) == "01 00:00"))
  })

  test("~3 years: every six months, month starts as minors", () => {
    const {major, minor, scheme} = ticks(tz, utc("2024-01-01T00:00"), utc("2027-01-01T00:00"))
    assert.equal(scheme, "months/6")
    assert.equal(major.length + minor.length, 36)
  })

  test("multi-year range: local Jan 1 majors, quarter starts as minors", () => {
    const {major, minor, scheme} = ticks(tz, utc("2020-01-01T00:00"), utc("2025-06-01T00:00"))
    assert.equal(scheme, "years")
    assert.deepEqual(major.map((t) => local(t, tz)), [
      "2021-01-01 00:00", "2022-01-01 00:00", "2023-01-01 00:00", "2024-01-01 00:00", "2025-01-01 00:00",
    ])
    assert.equal(minor.length, 16)  // Apr, Jul, Oct of 2020-2024, Apr 2025
    assert.ok(minor.every((t) => ["04", "07", "10"].includes(local(t, tz).slice(5, 7)) && local(t, tz).slice(8) == "01 00:00"))
  })

  test("year minors: closest to 4 parts", () => {
    const jan1 = (y) => Date.UTC(y, 0, 1)
    const step_years = (n) => {
      const minor = L.year_minor_ticks(jan1(2000), jan1(2000 + 3 * n), [jan1(2000), jan1(2000 + n)])
      return (minor[1] - minor[0]) / (365.2425 * D)
    }
    const months = (n) => Math.round(step_years(n) * 12)
    assert.deepEqual([1, 2, 5, 10, 20, 50, 100].map(months), [3, 6, 12, 24, 60, 120, 300])
  })

  test("at most 7 minor ticks per major tick, from milliseconds to centuries", () => {
    for (const desired_num_ticks of [6, 20]) {
      const t0 = utc("2024-01-03T07:13")
      for (let span = 1; span < 300 * 365 * D; span *= 1.1) {
        const {major, minor, scheme} = ticks(tz, t0, t0 + span, {desired_num_ticks})
        assert.ok(minor.length <= 7 * Math.max(1, major.length), `${scheme}: ${minor.length} minors, ${major.length} majors`)
      }
    }
  })
})

describe("DST in Europe/Berlin", () => {
  const tz = "Europe/Berlin"

  test("2024-03-31: midnights 23 h apart, no tick in the skipped hour", () => {
    const {major} = ticks(tz, utc("2024-03-28T12:00"), utc("2024-04-03T12:00"))
    const i = major.indexOf(utc("2024-03-30T23:00"))
    assert.ok(i >= 0)
    assert.equal(major[i + 1] - major[i], 23 * H)
    const hourly = ticks(tz, utc("2024-03-30T18:00"), utc("2024-03-31T12:00"))
    assert.equal(hourly.scheme, "3 hours")
    const all = [...hourly.major, ...hourly.minor].map((t) => local(t, tz))
    assert.ok(!all.some((s) => s.endsWith("02:00")))
    assert.ok(all.includes("2024-03-31 01:00") && all.includes("2024-03-31 03:00"))
    // 03:00 CEST is a 3 h major although only 2 h after 00:00 CET
    assert.ok(hourly.major.includes(utc("2024-03-31T01:00")))
  })

  test("2024-10-27: the repeated hour gets ticks at both instants", () => {
    const hourly = ticks(tz, utc("2024-10-26T18:00"), utc("2024-10-27T12:00"))
    const at_two = [...hourly.minor].filter((t) => local(t, tz) == "2024-10-27 02:00")
    assert.deepEqual(at_two, [utc("2024-10-27T00:00"), utc("2024-10-27T01:00")])
    const {major} = ticks(tz, utc("2024-10-24T12:00"), utc("2024-10-30T12:00"))
    const i = major.indexOf(utc("2024-10-26T22:00"))
    assert.equal(major[i + 1] - major[i], 25 * H)
  })

  test("2024-10-27: minute ticks repeat in the fold", () => {
    const {major} = ticks(tz, utc("2024-10-27T00:20"), utc("2024-10-27T01:20"))
    const labels = major.map((t) => local(t, tz).slice(11))
    assert.deepEqual(labels, ["02:20", "02:30", "02:40", "02:50", "02:00", "02:10", "02:20"])
  })

  test("labels in the fold are local and identical; the hover tells them apart", () => {
    const f = contextual(L.LocalDatetimeTickFormatter, DatetimeTickFormatter, {time_zone: tz})
    const instants = [utc("2024-10-26T23:00"), utc("2024-10-27T00:00"), utc("2024-10-27T01:00"), utc("2024-10-27T02:00")]
    assert.deepEqual(f.doFormat(instants, {loc: 0}), ["01:00\nOct 27, 2024", "02:00\n", "02:00\n", "03:00\n"])
    const h = new L.LocalDatetimeHoverFormatter({time_zone: tz})
    assert.equal(h.format(instants[1], "%F %H:%M", {}), "2024-10-27 02:00 (UTC+02:00)")
    assert.equal(h.format(instants[2], "%F %H:%M", {}), "2024-10-27 02:00 (UTC+01:00)")
  })
})

describe("other zones", () => {
  test("Australia/Lord_Howe: 30 minute DST shift, fold and gap", () => {
    const tz = "Australia/Lord_Howe"
    // 2024-04-07 02:00 +11:00 -> 01:30 +10:30: 01:30-02:00 repeats.
    const fold = ticks(tz, utc("2024-04-06T14:20"), utc("2024-04-06T15:20"))
    const labels = fold.major.map((t) => local(t, tz).slice(11))
    assert.deepEqual(labels, ["01:20", "01:30", "01:40", "01:50", "01:30", "01:40", "01:50"])
    // 2024-10-06 02:00 +10:30 -> 02:30 +11:00: no ticks in 02:00-02:29.
    const gap = ticks(tz, utc("2024-10-05T15:00"), utc("2024-10-05T16:00"))
    const gap_labels = gap.major.map((t) => local(t, tz).slice(11))
    assert.ok(gap_labels.every((s) => !(s >= "02:00" && s < "02:30")))
    assert.ok(gap_labels.includes("02:30"))
    // Midnights stay at local midnight on both sides of the change.
    const days = ticks(tz, utc("2024-04-03T00:00"), utc("2024-04-10T00:00"))
    assert.ok(days.major.every((t) => local(t, tz).endsWith("00:00")))
  })

  test("+05:45 (passed as 20700 s): hours and minutes aligned to local time", () => {
    const tz = 20700
    const {major, minor} = ticks(tz, utc("2024-01-10T00:00"), utc("2024-01-10T18:00"))
    assert.deepEqual(major.map((t) => local(t, tz).slice(11)), ["06:00", "09:00", "12:00", "15:00", "18:00", "21:00"])
    assert.ok(major.every((t) => new Date(t).getUTCMinutes() == 15))
    assert.ok(minor.every((t) => local(t, tz).endsWith(":00")))
    const minutes = ticks(tz, utc("2024-01-10T00:00"), utc("2024-01-10T01:00"))
    assert.ok(minutes.major.every((t) => local(t, tz).endsWith("0")))
  })

  test("7200 s and Etc/GMT-2 give identical ticks at UTC+02:00", () => {
    const low = utc("2024-03-25T00:00")
    const high = utc("2024-04-02T00:00")
    const a = ticks(7200, low, high)
    const b = ticks("Etc/GMT-2", low, high)
    assert.deepEqual(a, b)
    assert.ok(a.major.every((t) => new Date(t).getUTCHours() == 22))
  })

  test("fixed offsets do not use Intl", () => {
    const off = L.make_offset_fn(-19800)
    assert.equal(off(0), -19800e3)
    assert.equal(L.format_offset(off(0)), "-05:30")
  })

  test("unknown IANA names fall back to UTC with an error", (t) => {
    t.mock.method(console, "error", () => {})
    assert.equal(L.iana_offset("Mars/Olympus_Mons", 0), 0)
  })
})

describe("matches bokeh's defaults where the schemes are shared", () => {
  const DatetimeTicker = Bokeh.require("models/tickers/datetime_ticker").DatetimeTicker
  const DatetimeTickFormatter = Bokeh.require("models/formatters/datetime_tick_formatter").DatetimeTickFormatter
  const reference = new DatetimeTicker()
  const ranges = [
    [utc("2024-01-10T00:00:00"), utc("2024-01-10T00:00:00.300")],
    [utc("2024-01-10T00:00"), utc("2024-01-10T00:07")],
    [utc("2024-01-10T00:00"), utc("2024-01-10T06:00")],
    [utc("2024-01-01T00:00"), utc("2024-08-01T00:00")],
    [utc("2010-01-01T00:00"), utc("2030-01-01T00:00")],
  ]
  for (const [low, high] of ranges) {
    test(`UTC majors equal DatetimeTicker for ${(high - low) / H} h`, () => {
      const ours = ticker("UTC").get_ticks(low, high, null, null).major
      assert.deepEqual(ours, reference.get_ticks(low, high, null, null).major)
    })
  }

  test("UTC labels equal bokeh's DatetimeTickFormatter, bare and contextual", () => {
    const pairs = [
      [new L.LocalDatetimeTickFormatter({time_zone: "UTC"}), new DatetimeTickFormatter()],
      [contextual(L.LocalDatetimeTickFormatter, DatetimeTickFormatter, {time_zone: "UTC"}), contextual(DatetimeTickFormatter, DatetimeTickFormatter)],
    ]
    for (const [ours, theirs] of pairs) {
      for (const [low, high] of ranges) {
        const major = reference.get_ticks(low, high, null, null).major
        assert.deepEqual(ours.doFormat(major, {loc: 0}), theirs.doFormat(major, {loc: 0}))
      }
    }
  })
})

describe("contextual labels (as bokeh's DatetimeAxis) in local time", () => {
  const tz = "Europe/Berlin"
  const f = contextual(L.LocalDatetimeTickFormatter, DatetimeTickFormatter, {time_zone: tz})
  const labels = (low, high) => f.doFormat(ticks(tz, utc(low), utc(high)).major, {loc: 0})

  test("hours: the local date where it changes", () => {
    assert.deepEqual(labels("2024-01-10T12:00", "2024-01-11T06:00"), [
      "15:00\nJan 10, 2024", "18:00\n", "21:00\n", "00:00\nJan 11, 2024", "03:00\n", "06:00\n",
    ])
  })

  test("seconds: full local time, date once", () => {
    assert.deepEqual(labels("2024-01-10T01:59:30", "2024-01-10T02:01:30"), [
      "02:59:40\nJan 10, 2024", "03:00:00\n", "03:00:20\n", "03:00:40\n", "03:01:00\n", "03:01:20\n",
    ])
  })

  test("milliseconds: local second and date in the context lines", () => {
    const out = labels("2024-01-10T22:59:59.500", "2024-01-10T23:00:00.500")
    assert.equal(out[0], "600ms\n23:59:59\nJan 10, 2024")
    assert.ok(out.includes("0ms\n00:00:00\nJan 11, 2024"))
  })

  test("nested local contexts use the outer time zone, not their own", () => {
    const nested = contextual(L.LocalDatetimeTickFormatter, L.LocalDatetimeTickFormatter, {time_zone: tz})
    nested.context.time_zone = "Asia/Tokyo"
    const major = ticks(tz, utc("2024-01-10T12:00"), utc("2024-01-11T06:00")).major
    assert.deepEqual(nested.doFormat(major, {loc: 0}), f.doFormat(major, {loc: 0}))
  })
})

describe("DST changes for the browser-side markers", () => {
  const year = [utc("2024-01-01T00:00"), utc("2025-01-01T00:00")]

  test("Europe/Berlin 2024: two changes, to the second", () => {
    const found = L.offset_table("Europe/Berlin").changes(...year, 1000)
    assert.deepEqual(found, [utc("2024-03-31T01:00"), utc("2024-10-27T01:00")])
  })

  test("Australia/Lord_Howe: 30 minute changes", () => {
    const found = L.offset_table("Australia/Lord_Howe").changes(...year, 1000)
    assert.deepEqual(found, [utc("2024-04-06T15:00"), utc("2024-10-05T15:30")])
  })

  test("a change exactly at the start of the range counts", () => {
    const t = utc("2024-03-31T01:00")
    assert.deepEqual(L.offset_table("Europe/Berlin").changes(t, t + H, 1000), [t])
  })

  test("fixed offsets and zones without DST: none", () => {
    assert.deepEqual(L.offset_table(20700).changes(...year, 1000), [])
    assert.deepEqual(L.offset_table("Asia/Kolkata").changes(...year, 1000), [])
  })

  test("the axis marker is drawn centred on the axis line, over its background", () => {
    const calls = []
    const ctx = {
      textAlign: "start", textBaseline: "alphabetic", fillStyle: "",
      save() {}, restore() {},
      measureText: () => ({width: 10, actualBoundingBoxAscent: 6, actualBoundingBoxDescent: 2}),
      fillRect(x, y, w, h) { calls.push(["rect", x, y, w, h, this.fillStyle]) },
      fillText(text, x, y) { calls.push(["text", text, x, y, this.textAlign, this.textBaseline, this.fillStyle]) },
    }
    // Like bokeh's text visuals: sets colour and its own alignment.
    const set_text = (c) => { c.fillStyle = "#555555"; c.textAlign = "left"; c.textBaseline = "bottom" }
    L.paint_axis_marker(ctx, set_text, "//", 100, 300, "white")
    assert.deepEqual(calls, [
      ["rect", 94, 295, 12, 10, "white"],
      ["text", "//", 100, 300, "center", "middle", "#555555"],
    ])
  })

  test("too long ranges are not sampled; known weeks are not sampled again", () => {
    let calls = 0
    const counted = (t) => { calls++; return L.iana_offset("Europe/Berlin", t) }
    const table = new L.OffsetTable(counted)
    assert.equal(table.changes(...year, 10), null)
    assert.equal(calls, 0)
    table.changes(...year, 1000)
    const first = calls
    assert.ok(first < 250, `${first} Intl calls for a year`)
    assert.deepEqual(table.changes(year[0] + 30 * D, year[1], 1000), [utc("2024-03-31T01:00"), utc("2024-10-27T01:00")])
    for (let t = year[0]; t < year[1]; t += 7 * H) {
      table.offset(t)
    }
    assert.equal(calls, first)
  })

  test("more than max_n changes: null", () => {
    const decade = [utc("2015-01-01T00:00"), utc("2025-01-01T00:00")]
    assert.equal(L.offset_table("Europe/Berlin").changes(...decade, 1000, 19), null)
    assert.equal(L.offset_table("Europe/Berlin").changes(...decade, 1000, 20).length, 20)
  })

  test("table offsets equal Intl's, also around the changes", () => {
    for (const tz of ["Europe/Berlin", "America/Sao_Paulo", "Australia/Lord_Howe", "America/Havana"]) {
      const table = L.offset_table(tz)
      for (let t = utc("2018-01-01T00:00"); t < utc("2019-06-01T00:00"); t += 3 * H + 17 * MIN) {
        assert.equal(table.offset(t), L.iana_offset(tz, t), `${tz} ${new Date(t).toISOString()}`)
      }
      for (const c of table.changes(utc("2018-01-01T00:00"), utc("2019-06-01T00:00"), 1000)) {
        assert.equal(table.offset(c - ONE_S), L.iana_offset(tz, c - ONE_S))
        assert.equal(table.offset(c), L.iana_offset(tz, c))
        assert.notEqual(table.offset(c - ONE_S), table.offset(c))
      }
    }
  })
})

describe("day ticks on DST changes at midnight", () => {
  test("America/Sao_Paulo 2018-11-04: 00:00 skipped, the day's tick is at 01:00", () => {
    const tz = "America/Sao_Paulo"
    const {major, scheme} = ticks(tz, utc("2018-11-01T03:00"), utc("2018-11-07T03:00"))
    assert.equal(scheme, "midnights")
    assert.deepEqual(major.map((t) => local(t, tz)), [
      "2018-11-01 00:00", "2018-11-02 00:00", "2018-11-03 00:00", "2018-11-04 01:00",
      "2018-11-05 00:00", "2018-11-06 00:00", "2018-11-07 00:00",
    ])
  })

  test("America/Havana 2023: midnight skipped in March, repeated in November, one tick each", () => {
    const tz = "America/Havana"
    const spring = ticks(tz, utc("2023-03-08T05:00"), utc("2023-03-15T05:00"))
    assert.ok(spring.major.map((t) => local(t, tz)).includes("2023-03-12 01:00"))
    assert.equal(spring.major.length, 8)
    const autumn = ticks(tz, utc("2023-11-01T04:00"), utc("2023-11-08T05:00"))
    const labels = autumn.major.map((t) => local(t, tz))
    assert.deepEqual(labels.filter((s) => s.startsWith("2023-11-05")), ["2023-11-05 00:00"])
    // The first of the two midnights: still on daylight time (UTC-4).
    assert.ok(autumn.major.includes(utc("2023-11-05T04:00")))
    // Sub-day schemes keep both instants of a repeated time.
    const hours = ticks(tz, utc("2023-11-05T02:00"), utc("2023-11-05T08:00"))
    assert.equal(hours.major.map((t) => local(t, tz)).filter((s) => s == "2023-11-05 00:00").length, 2)
  })

  test("Europe/Berlin: day ticks unchanged by the 02:00 changes", () => {
    const tz = "Europe/Berlin"
    const {major} = ticks(tz, utc("2024-03-28T00:00"), utc("2024-04-03T00:00"))
    assert.ok(major.every((t) => local(t, tz).endsWith("00:00")))
  })
})

describe("hover formatter", () => {
  test("%s is the UTC epoch, not shifted; %%s stays literal", () => {
    const t = utc("2024-10-27T00:30")
    const h = new L.LocalDatetimeHoverFormatter({time_zone: "Europe/Berlin", show_offset: false})
    assert.equal(h.format(t, "%s", {}), String(t / 1000))
    assert.equal(h.format(t, "%%s %H", {}), "%s 02")
  })

  test("%z, %Z and show_offset", () => {
    const t = utc("2024-07-01T10:00")
    const h = new L.LocalDatetimeHoverFormatter({time_zone: "Europe/Berlin", show_offset: false})
    assert.equal(h.format(t, "%H:%M %z", {}), "12:00 +02:00")
    assert.equal(h.format(t, "%H:%M %Z", {}), "12:00 CEST")
    assert.equal(h.format(t, "%%z %H", {}), "%z 12")
    assert.equal(h.format(t, "%z%z", {}), "+02:00+02:00")
    assert.equal(h.format(t, "%%%z", {}), "%+02:00")
    // show_offset appends the offset whatever the format contains.
    const shown = new L.LocalDatetimeHoverFormatter({time_zone: "Europe/Berlin"})
    assert.equal(shown.format(t, "%H:%M", {}), "12:00 (UTC+02:00)")
    assert.equal(shown.format(t, "%H:%M %Z", {}), "12:00 CEST (UTC+02:00)")
    const plain = new L.LocalDatetimeHoverFormatter({time_zone: 20700, show_offset: false})
    assert.equal(plain.format(t, "%F %T", {}), "2024-07-01 15:45:00")
    assert.equal(plain.format(NaN, "%F", {}), "NaN")
  })
})
