"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.LocalTimeDstMarkers = exports.LocalTimeDstMarkersView = exports.LocalDatetimeHoverFormatter = exports.LocalDatetimeTickFormatter = exports.LocalDatetimeTicker = exports.MondayTicker = exports.WeekendBoundaryTicker = exports.OffsetTable = exports.ONE_WEEK = exports.ONE_DAY = exports.ONE_HOUR = exports.ONE_MINUTE = exports.ONE_SECOND = void 0;
exports.iana_offset = iana_offset;
exports.find_change = find_change;
exports.offset_table = offset_table;
exports.make_offset_fn = make_offset_fn;
exports.utc_to_wall = utc_to_wall;
exports.wall_to_utc = wall_to_utc;
exports.wall_ticks_to_utc = wall_ticks_to_utc;
exports.day_ticks_to_utc = day_ticks_to_utc;
exports.midnights = midnights;
exports.weekend_boundaries = weekend_boundaries;
exports.mondays = mondays;
exports.format_offset = format_offset;
exports.short_zone_name = short_zone_name;
exports.thin_minor_ticks = thin_minor_ticks;
exports.minor_step = minor_step;
exports.multiples = multiples;
exports.month_starts = month_starts;
exports.year_minor_ticks = year_minor_ticks;
exports.make_schemes = make_schemes;
exports.compute_local_ticks = compute_local_ticks;
exports.format_local = format_local;
exports.paint_axis_marker = paint_axis_marker;
/**
 * Time-zone aware datetime ticks, tick labels and hover values.
 *
 * The data stays in UTC milliseconds. Only ticks and labels are computed in a
 * local time zone. The trick used throughout is the "wall clock" domain: a
 * UTC instant `t` is shifted by its local offset, `w = t + offset(t)`. In that
 * domain bokeh's own (UTC based) calendar tickers and its strftime produce
 * local ticks and labels. Wall-clock ticks are then mapped back to every UTC
 * instant that shows that wall-clock time: none in a spring-forward gap, two
 * in an autumn fold.
 *
 * The functions in the first section are pure and have no bokeh dependency.
 */
const continuous_ticker_1 = require("models/tickers/continuous_ticker");
const composite_ticker_1 = require("models/tickers/composite_ticker");
const adaptive_ticker_1 = require("models/tickers/adaptive_ticker");
const single_interval_ticker_1 = require("models/tickers/single_interval_ticker");
const months_ticker_1 = require("models/tickers/months_ticker");
const years_ticker_1 = require("models/tickers/years_ticker");
const datetime_tick_formatter_1 = require("models/formatters/datetime_tick_formatter");
const customjs_hover_1 = require("models/tools/inspectors/customjs_hover");
const annotation_1 = require("models/annotations/annotation");
const mixins = __importStar(require("core/property_mixins"));
const color_1 = require("core/util/color");
const templating_1 = require("core/util/templating");
// ---------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------
exports.ONE_SECOND = 1000;
exports.ONE_MINUTE = 60 * exports.ONE_SECOND;
exports.ONE_HOUR = 60 * exports.ONE_MINUTE;
exports.ONE_DAY = 24 * exports.ONE_HOUR;
exports.ONE_WEEK = 7 * exports.ONE_DAY;
const _formatters = new Map();
function _intl_formatter(tz) {
    let fmt = _formatters.get(tz);
    if (fmt === undefined) {
        try {
            fmt = new Intl.DateTimeFormat("en-US", {
                timeZone: tz,
                hourCycle: "h23",
                year: "numeric", month: "numeric", day: "numeric",
                hour: "numeric", minute: "numeric", second: "numeric",
            });
        }
        catch (e) {
            console.error(`bokeh_customizations: unknown time zone '${tz}' in this browser, falling back to UTC.`, e);
            fmt = null;
        }
        _formatters.set(tz, fmt);
    }
    return fmt;
}
/** Offset (ms) of an IANA zone at UTC instant `t`, via Intl. */
function iana_offset(tz, t) {
    const fmt = _intl_formatter(tz);
    if (fmt == null || !isFinite(t)) {
        return 0;
    }
    // Intl works with whole seconds here; historic offsets can have seconds.
    const secs = Math.floor(t / exports.ONE_SECOND) * exports.ONE_SECOND;
    const parts = {};
    for (const part of fmt.formatToParts(secs)) {
        if (part.type != "literal") {
            parts[part.type] = parseInt(part.value, 10);
        }
    }
    const wall = new Date(0);
    wall.setUTCFullYear(parts.year, parts.month - 1, parts.day);
    wall.setUTCHours(parts.hour % 24, parts.minute, parts.second, 0);
    return wall.getTime() - secs;
}
/**
 * The first instant (to the second) after `a` and at most `b` whose offset
 * differs from `o_a`, the offset at `a`. Needs offset(b) != o_a.
 */
function find_change(offset, a, b, o_a = offset(a)) {
    while (b - a > exports.ONE_SECOND) {
        const mid = Math.floor((a + b) / 2 / exports.ONE_SECOND) * exports.ONE_SECOND;
        if (mid <= a) {
            break;
        }
        if (offset(mid) == o_a) {
            a = mid;
        }
        else {
            b = mid;
        }
    }
    return b;
}
/**
 * The offsets of a zone as a list of changes, about two per year with DST.
 * They are found week by week when first needed (the offset at both ends of
 * a week compared, each change located by bisection to the second) and kept,
 * so each lookup afterwards is cheap. Two changes within one week that
 * cancel each other out are not seen.
 */
class OffsetTable {
    raw;
    _weeks = new Map();
    /** `raw` is the slow offset function to sample, e.g. via Intl. */
    constructor(raw) {
        this.raw = raw;
    }
    _week(k) {
        let week = this._weeks.get(k);
        if (week === undefined) {
            const start = k * exports.ONE_WEEK;
            const end = start + exports.ONE_WEEK;
            const o_start = this.raw(start);
            const o_end = this.raw(end);
            const changes = [];
            const offsets = [];
            let a = start;
            let o = o_start;
            // At most a few changes per week; the bound only guards against a raw
            // function that isn't consistent.
            while (o != o_end && changes.length < 8) {
                const c = find_change(this.raw, a, end, o);
                o = c == end ? o_end : this.raw(c);
                changes.push(c);
                offsets.push(o);
                a = c;
            }
            week = { start: o_start, changes, offsets };
            this._weeks.set(k, week);
        }
        return week;
    }
    /** Offset (ms) at UTC instant `t`. */
    offset(t) {
        if (!isFinite(t)) {
            return 0;
        }
        const week = this._week(Math.floor(t / exports.ONE_WEEK));
        let o = week.start;
        for (let i = 0; i < week.changes.length && week.changes[i] <= t; i++) {
            o = week.offsets[i];
        }
        return o;
    }
    /**
     * The changes in [lo, hi]. Returns null instead of sampling more than
     * `max_weeks` weeks or finding more than `max_n` changes.
     */
    changes(lo, hi, max_weeks, max_n = Infinity) {
        if (!isFinite(lo) || !isFinite(hi) || hi < lo) {
            return [];
        }
        const first = Math.floor(lo / exports.ONE_WEEK);
        const last = Math.floor(hi / exports.ONE_WEEK);
        if (last - first + 1 > max_weeks) {
            return null;
        }
        const out = [];
        for (let k = first; k <= last; k++) {
            for (const c of this._week(k).changes) {
                if (lo <= c && c <= hi) {
                    out.push(c);
                    if (out.length > max_n) {
                        return null;
                    }
                }
            }
        }
        return out;
    }
}
exports.OffsetTable = OffsetTable;
const _tables = new Map();
/** The shared offset table of a time zone (one per zone for all models and figures). */
function offset_table(tz) {
    let table = _tables.get(tz);
    if (table === undefined) {
        table = new OffsetTable(typeof tz == "number" ? (_t) => tz * exports.ONE_SECOND : (t) => iana_offset(tz, t));
        _tables.set(tz, table);
    }
    return table;
}
/**
 * Returns the offset function for a time zone. Fixed offsets are plain
 * arithmetic, IANA names are looked up in the zone's shared OffsetTable.
 */
function make_offset_fn(tz) {
    if (typeof tz == "number") {
        const ms = tz * exports.ONE_SECOND;
        return (_t) => ms;
    }
    const table = offset_table(tz);
    return (t) => table.offset(t);
}
function utc_to_wall(t, offset) {
    return t + offset(t);
}
/**
 * All UTC instants whose local wall-clock time is `w`, sorted.
 * Empty in a spring-forward gap, two values in an autumn fold.
 * Assumes at most one offset change within a day either side of `w`.
 */
function wall_to_utc(w, offset) {
    const result = [];
    for (const probe of [w - exports.ONE_DAY, w, w + exports.ONE_DAY]) {
        const o = offset(probe);
        const t = w - o;
        if (offset(t) == o && !result.includes(t)) {
            result.push(t);
        }
    }
    return result.sort((a, b) => a - b);
}
/** Maps wall-clock ticks to UTC ticks within [low, high] (UTC), sorted and unique. */
function wall_ticks_to_utc(wall_ticks, offset, low, high) {
    const out = new Set();
    for (const w of wall_ticks) {
        for (const t of wall_to_utc(w, offset)) {
            if (low <= t && t <= high) {
                out.add(t);
            }
        }
    }
    return [...out].sort((a, b) => a - b);
}
/**
 * Like wall_ticks_to_utc, for schemes of a day or longer, whose ticks mark
 * the start of a day: a midnight skipped by a DST change (clocks jump from
 * 00:00 to 01:00) gets its tick where the day starts, at the change; a
 * midnight that occurs twice (clocks go back from 01:00 to 00:00) only the
 * first. Other times (e.g. 06:00 minor ticks) are mapped as usual.
 */
function day_ticks_to_utc(wall_ticks, offset, low, high) {
    const out = new Set();
    for (const w of wall_ticks) {
        let instants = wall_to_utc(w, offset);
        if (((w % exports.ONE_DAY) + exports.ONE_DAY) % exports.ONE_DAY == 0) {
            if (instants.length == 0) {
                // In the gap: offset o1 before the change, o2 > o1 after it. At
                // w - o2 the old offset still holds, at w - o1 the new one.
                const o1 = offset(w - exports.ONE_DAY);
                const o2 = offset(w + exports.ONE_DAY);
                instants = o2 > o1 ? [find_change(offset, w - o2, w - o1, o1)] : [];
            }
            instants = instants.slice(0, 1);
        }
        for (const t of instants) {
            if (low <= t && t <= high) {
                out.add(t);
            }
        }
    }
    return [...out].sort((a, b) => a - b);
}
/** Wall-clock midnights in [w_low, w_high]. */
function midnights(w_low, w_high) {
    const out = [];
    for (let d = Math.ceil(w_low / exports.ONE_DAY); d * exports.ONE_DAY <= w_high; d++) {
        out.push(d * exports.ONE_DAY);
    }
    return out;
}
/** Wall-clock weekend boundaries (Saturday 00:00 and Monday 00:00) in [w_low, w_high]. */
function weekend_boundaries(w_low, w_high) {
    // 1970-01-01 was a Thursday, so day index d has weekday (d + 4) % 7 (0 = Sunday).
    return midnights(w_low, w_high).filter((w) => {
        const weekday = (((Math.round(w / exports.ONE_DAY) + 4) % 7) + 7) % 7;
        return weekday == 6 || weekday == 1;
    });
}
/**
 * Wall-clock Monday midnights (the Sunday to Monday transitions) in [w_low, w_high],
 * every `weeks` weeks. Aligned to 1970-01-05 (a Monday), so the selection does
 * not change when panning.
 */
function mondays(w_low, w_high, weeks = 1) {
    const first_monday = 4; // day index of 1970-01-05
    const step = 7 * weeks;
    return midnights(w_low, w_high).filter((w) => {
        const d = Math.round(w / exports.ONE_DAY) - first_monday;
        return ((d % step) + step) % step == 0;
    });
}
/** "+01:00" style representation of an offset in ms. */
function format_offset(offset_ms) {
    const sign = offset_ms < 0 ? "-" : "+";
    const total = Math.round(Math.abs(offset_ms) / exports.ONE_SECOND);
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    const pad = (n) => String(n).padStart(2, "0");
    return `${sign}${pad(h)}:${pad(m)}${s != 0 ? `:${pad(s)}` : ""}`;
}
/** The browser's short zone name (en-GB: "CET", but "GMT-5" for New York), "UTC+05:45" for fixed offsets. */
function short_zone_name(tz, t) {
    if (typeof tz == "string") {
        try {
            const parts = new Intl.DateTimeFormat("en-GB", { timeZone: tz, timeZoneName: "short" }).formatToParts(t);
            const name = parts.find((part) => part.type == "timeZoneName");
            if (name != null) {
                return name.value;
            }
        }
        catch { }
    }
    return `UTC${format_offset(make_offset_fn(tz)(t))}`;
}
/** Drops minors that coincide with majors. */
function thin_minor_ticks(major, minor) {
    const majors = new Set(major);
    const result = minor.filter((t) => !majors.has(t));
    return result;
}
// ---------------------------------------------------------------------------
// Tick schemes (in the wall-clock domain)
// ---------------------------------------------------------------------------
/**
 * Majors at Saturday 00:00 and Monday 00:00, minors at every midnight. JS-only helper model.
 * Two majors per week, so it counts as a 3.5 day interval in the scheme selection.
 */
class WeekendBoundaryTicker extends single_interval_ticker_1.BaseSingleIntervalTicker {
    interval = 3.5 * exports.ONE_DAY;
    get_ticks_no_defaults(w_low, w_high, _cross_loc, _desired_n_ticks, _num_minor_ticks) {
        return {
            major: weekend_boundaries(w_low, w_high),
            minor: midnights(w_low, w_high),
        };
    }
}
exports.WeekendBoundaryTicker = WeekendBoundaryTicker;
/**
 * Majors at Monday 00:00 every `weeks` weeks. Minors at every midnight for one
 * week, at the weekend boundaries otherwise. JS-only helper model.
 */
class MondayTicker extends single_interval_ticker_1.BaseSingleIntervalTicker {
    weeks = 1;
    interval = 7 * exports.ONE_DAY;
    static create(weeks) {
        const ticker = new MondayTicker();
        ticker.weeks = weeks;
        ticker.interval = 7 * weeks * exports.ONE_DAY;
        return ticker;
    }
    get_ticks_no_defaults(w_low, w_high, _cross_loc, _desired_n_ticks, _num_minor_ticks) {
        return {
            major: mondays(w_low, w_high, this.weeks),
            minor: this.weeks == 1 ? midnights(w_low, w_high) : weekend_boundaries(w_low, w_high),
        };
    }
}
exports.MondayTicker = MondayTicker;
/**
 * Minor tick step for a major interval: a round step that divides the
 * interval into as close to 4 parts as possible (3 to 6 in practice), e.g.
 * 15 min for 1 h, 1 min for 5 min, 5 s for 15 s, 250 ms for 1 s.
 */
function minor_step(interval, candidates) {
    // Default candidates (ms): 1, 2, 2.5, 5 times powers of ten up to 500 ms,
    // then round second and minute steps.
    candidates ??= [
        ...[-6, -5, -4, -3, -2, -1, 0, 1, 2].flatMap((k) => [1, 2, 2.5, 5].map((m) => m * 10 ** k)),
        ...[1, 2, 5, 10, 15, 30].map((n) => n * exports.ONE_SECOND),
        ...[1, 2, 5, 10, 15, 30].map((n) => n * exports.ONE_MINUTE),
    ];
    let best = NaN;
    let best_err = Infinity;
    for (const step of candidates) {
        const parts = interval / step;
        const rounded = Math.round(parts);
        if (rounded < 2 || Math.abs(parts - rounded) > 1e-9 * parts) {
            continue;
        }
        const err = Math.abs(rounded - 4);
        if (err < best_err || (err == best_err && step > best)) {
            best = step;
            best_err = err;
        }
    }
    return best;
}
/** Multiples of `step` in [w_low, w_high]; empty if there would be more than `max_n`. */
function multiples(w_low, w_high, step, max_n) {
    if (!(step > 0)) {
        return [];
    }
    const first = Math.ceil(w_low / step);
    const last = Math.floor(w_high / step);
    if (last - first + 1 > max_n) {
        return [];
    }
    const out = [];
    for (let k = first; k <= last; k++) {
        out.push(k * step);
    }
    return out;
}
/**
 * Wall-clock month starts (day 1, 00:00) in [w_low, w_high] whose month index
 * (12 * year + month) is a multiple of `step_months`: every month, every
 * quarter (3), every half year (6), every N years (12 * N, years divisible by N).
 */
function month_starts(w_low, w_high, step_months) {
    const out = [];
    if (!isFinite(w_low) || !isFinite(w_high) || !(step_months >= 1)) {
        return out;
    }
    const start = new Date(w_low);
    let m = Math.ceil((12 * start.getUTCFullYear() + start.getUTCMonth()) / step_months) * step_months;
    for (;; m += step_months) {
        const t = Date.UTC(Math.floor(m / 12), ((m % 12) + 12) % 12, 1);
        if (t > w_high) {
            break;
        }
        if (t >= w_low) {
            out.push(t);
        }
    }
    return out;
}
/**
 * Minor ticks for majors every N years: closest to 4 parts, e.g. quarters for
 * 1 year, half years for 2, years for 5, 2 years for 10, 5 years for 20.
 */
function year_minor_ticks(w_low, w_high, wall_major) {
    const years = wall_major.length >= 2
        ? Math.max(1, Math.round((wall_major[1] - wall_major[0]) / (365.2425 * exports.ONE_DAY)))
        : 1;
    // Candidate steps in months: month, quarter, half year, then 1, 2, 5, 10,
    // 20, 25, 50, ... years.
    const steps = [
        1, 2, 3, 6,
        ...[0, 1, 2, 3].flatMap((k) => [1, 2, 2.5, 5].map((m) => 12 * m * 10 ** k)).filter((n) => Number.isInteger(n / 12)),
    ];
    return month_starts(w_low, w_high, minor_step(12 * years, steps));
}
/**
 * The tick schemes in order of increasing interval (table: README and the
 * LocalDatetimeTicker docstring in models.py; keep them in sync), mirroring bokeh's
 * DatetimeTicker with the local-time schemes slotted in.
 */
function make_schemes() {
    const own = (name, ticker) => ({ ticker, name });
    const with_minor = (name, ticker, minor) => ({ ticker, name, minor });
    // 3 to 5 round subdivisions of the major interval.
    const subdivide = (w_low, w_high, _major, interval) => multiples(w_low, w_high, minor_step(interval), 10000);
    return [
        // bokeh's sub-second and seconds/minutes tickers, plus minor ticks.
        with_minor("sub-second", new adaptive_ticker_1.AdaptiveTicker({ mantissas: [1, 2, 5], base: 10, min_interval: 0, max_interval: 500, num_minor_ticks: 0 }), subdivide),
        with_minor("seconds/minutes", new adaptive_ticker_1.AdaptiveTicker({ mantissas: [1, 2, 5, 10, 15, 20, 30], base: 60, min_interval: exports.ONE_SECOND, max_interval: 30 * exports.ONE_MINUTE, num_minor_ticks: 0 }), subdivide),
        // bokeh's hours ticker, limited to 1 h and 2 h; 3 h, 6 h, 12 h follow.
        with_minor("hours", new adaptive_ticker_1.AdaptiveTicker({ mantissas: [1, 2], base: 24, min_interval: exports.ONE_HOUR, max_interval: 2 * exports.ONE_HOUR, num_minor_ticks: 0 }), subdivide),
        own("3 hours", new single_interval_ticker_1.SingleIntervalTicker({ interval: 3 * exports.ONE_HOUR, num_minor_ticks: 3 })),
        own("6 hours", new single_interval_ticker_1.SingleIntervalTicker({ interval: 6 * exports.ONE_HOUR, num_minor_ticks: 6 })),
        own("12 hours", new single_interval_ticker_1.SingleIntervalTicker({ interval: 12 * exports.ONE_HOUR, num_minor_ticks: 4 })),
        own("midnights", new single_interval_ticker_1.SingleIntervalTicker({ interval: exports.ONE_DAY, num_minor_ticks: 4 })),
        own("weekends", new WeekendBoundaryTicker()),
        // Instead of bokeh's days 1/8/15/22 and 1/15: Mondays every week or two.
        own("mondays", MondayTicker.create(1)),
        own("mondays/2", MondayTicker.create(2)),
        // bokeh's calendar tickers. Minors: Mondays, every second Monday, month starts.
        with_minor("months", new months_ticker_1.MonthsTicker({ months: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] }), (lo, hi) => mondays(lo, hi, 1)),
        with_minor("months/2", new months_ticker_1.MonthsTicker({ months: [0, 2, 4, 6, 8, 10] }), (lo, hi) => mondays(lo, hi, 2)),
        with_minor("months/4", new months_ticker_1.MonthsTicker({ months: [0, 4, 8] }), (lo, hi) => month_starts(lo, hi, 1)),
        with_minor("months/6", new months_ticker_1.MonthsTicker({ months: [0, 6] }), (lo, hi) => month_starts(lo, hi, 1)),
        with_minor("years", new years_ticker_1.YearsTicker({}), (lo, hi, major) => year_minor_ticks(lo, hi, major)),
    ];
}
/**
 * Computes major and minor ticks (UTC ms) for the UTC range [low, high]
 * in the given time zone. The scheme is chosen by bokeh's CompositeTicker.
 */
function compute_local_ticks(low, high, offset, composite, schemes, desired_n_ticks) {
    if (!isFinite(low) || !isFinite(high)) {
        return { major: [], minor: [], scheme: "none" };
    }
    if (low > high) {
        [low, high] = [high, low];
    }
    // The scheme and its interval depend on the length of the range only, so they
    // are chosen on wall-clock ranges as long as the UTC range: one shifted by the
    // offset at each end. Their union covers every wall-clock time in the range.
    const shifts = [...new Set([offset(low), offset(high)])];
    const best = composite.get_best_ticker(low + shifts[0], high + shifts[0], desired_n_ticks);
    const scheme = schemes.find((s) => s.ticker === best);
    const wall_major = [];
    const wall_minor = [];
    let interval = NaN;
    for (const shift of shifts) {
        const w_low = low + shift;
        const w_high = high + shift;
        const wall = best.get_ticks_no_defaults(w_low, w_high, NaN, desired_n_ticks, best.num_minor_ticks);
        wall_major.push(...wall.major);
        interval = best.get_interval(w_low, w_high, desired_n_ticks);
        if (scheme.minor != null) {
            wall_minor.push(...scheme.minor(w_low, w_high, wall.major, interval));
        }
        else {
            wall_minor.push(...wall.minor);
        }
    }
    const to_utc = interval >= exports.ONE_DAY ? day_ticks_to_utc : wall_ticks_to_utc;
    const major = to_utc(wall_major, offset, low, high);
    const minor = thin_minor_ticks(major, to_utc(wall_minor, offset, low, high));
    return { major, minor, scheme: scheme.name };
}
// ---------------------------------------------------------------------------
// Bokeh models
// ---------------------------------------------------------------------------
/** Caches the offset function for a model's current time_zone. */
class OffsetCache {
    _tz = undefined;
    _fn = () => 0;
    get(tz) {
        if (tz !== this._tz) {
            this._tz = tz;
            this._fn = make_offset_fn(tz);
        }
        return this._fn;
    }
}
/** Datetime ticker whose ticks are local wall-clock times of `time_zone`. */
class LocalDatetimeTicker extends continuous_ticker_1.ContinuousTicker {
    _offsets = new OffsetCache();
    _schemes = null;
    _composite = null;
    constructor(attrs) {
        super(attrs);
    }
    static {
        this.define(({ Int, Or, Str }) => ({
            time_zone: [Or(Str, Int), "UTC"],
        }));
        this.override({
            num_minor_ticks: 0,
        });
    }
    get offset() {
        return this._offsets.get(this.time_zone);
    }
    get schemes() {
        if (this._schemes == null) {
            this._schemes = make_schemes();
        }
        return this._schemes;
    }
    get composite() {
        if (this._composite == null) {
            this._composite = new composite_ticker_1.CompositeTicker({ tickers: this.schemes.map((s) => s.ticker) });
        }
        return this._composite;
    }
    get_min_interval() {
        return this.composite.get_min_interval();
    }
    get_max_interval() {
        return this.composite.get_max_interval();
    }
    get_interval(data_low, data_high, desired_n_ticks) {
        const shift = this.offset(data_low);
        return this.composite.get_interval(data_low + shift, data_high + shift, desired_n_ticks);
    }
    get_ticks_no_defaults(data_low, data_high, _cross_loc, desired_n_ticks, _num_minor_ticks) {
        const { major, minor } = compute_local_ticks(data_low, data_high, this.offset, this.composite, this.schemes, desired_n_ticks);
        return { major, minor };
    }
}
exports.LocalDatetimeTicker = LocalDatetimeTicker;
/**
 * bokeh's DatetimeTickFormatter, rendering in local wall-clock time.
 *
 * The `context` formatters (the second and third label lines of bokeh's
 * contextual datetime axis) get the already converted wall-clock ticks: plain
 * DatetimeTickFormatters work as they are, nested LocalDatetimeTickFormatters
 * use the time zone of the outermost one.
 */
class LocalDatetimeTickFormatter extends datetime_tick_formatter_1.DatetimeTickFormatter {
    _offsets = new OffsetCache();
    constructor(attrs) {
        super(attrs);
    }
    static {
        this.define(({ Int, Or, Str }) => ({
            time_zone: [Or(Str, Int), "UTC"],
        }));
    }
    /** Set while this formatter is the context of another local one: ticks are wall-clock already. */
    _input_is_wall = false;
    doFormat(ticks, opts, resolution) {
        if (ticks.length == 0) {
            return [];
        }
        if (this._input_is_wall) {
            return super.doFormat(ticks, opts, resolution);
        }
        // Resolution from the real (UTC) spacing, as bokeh does: in a DST fold the
        // wall-clock spacing shrinks and would pick a finer format.
        if (resolution == null) {
            const span = Math.abs(ticks[ticks.length - 1] - ticks[0]) / 1000;
            resolution = (0, datetime_tick_formatter_1._get_resolution)(span / (ticks.length - 1), span);
        }
        const offset = this._offsets.get(this.time_zone);
        return super.doFormat(ticks.map((t) => utc_to_wall(t, offset)), opts, resolution);
    }
    _compute_context_labels(ticks, resolution) {
        const { context } = this;
        if (!(context instanceof LocalDatetimeTickFormatter)) {
            return super._compute_context_labels(ticks, resolution);
        }
        context._input_is_wall = true;
        try {
            return super._compute_context_labels(ticks, resolution);
        }
        finally {
            context._input_is_wall = false;
        }
    }
}
exports.LocalDatetimeTickFormatter = LocalDatetimeTickFormatter;
/**
 * Formats a UTC instant as local time with a strftime format. `%z` becomes
 * the offset ("+01:00"), `%Z` the browser's short zone name (en-GB: "CET" for
 * Berlin, but "GMT-5" for New York), `%s` the seconds since 1970 (UTC). The
 * rest is bokeh's strftime applied to the wall-clock time. With `show_offset`,
 * the offset is appended, " (UTC+01:00)".
 */
function format_local(t, format, tz, offset, show_offset) {
    if (typeof t != "number" || !isFinite(t)) {
        return "NaN";
    }
    const o = offset(t);
    // %z / %Z / %s not escaped as %%z: preceded by an even number of %.
    const fmt = format
        .replace(/(?<!%)((?:%%)*)%z/g, `$1${format_offset(o)}`)
        .replace(/(?<!%)((?:%%)*)%Z/g, (_m, escaped) => `${escaped}${short_zone_name(tz, t)}`)
        .replace(/(?<!%)((?:%%)*)%s/g, (_m, escaped) => `${escaped}${Math.floor(t / exports.ONE_SECOND)}`);
    const s = fmt.includes("%") ? (0, templating_1.datetime)(t + o, fmt) : fmt;
    return show_offset ? `${s} (UTC${format_offset(o)})` : s;
}
/** Hover formatter for datetime fields that renders local wall-clock time. */
class LocalDatetimeHoverFormatter extends customjs_hover_1.CustomJSHover {
    _offsets = new OffsetCache();
    constructor(attrs) {
        super(attrs);
    }
    static {
        this.define(({ Bool, Int, Or, Str }) => ({
            time_zone: [Or(Str, Int), "UTC"],
            show_offset: [Bool, true],
        }));
    }
    format(value, format, _special_vars) {
        const offset = this._offsets.get(this.time_zone);
        return format_local(value, format, this.time_zone, offset, this.show_offset);
    }
}
exports.LocalDatetimeHoverFormatter = LocalDatetimeHoverFormatter;
/**
 * Draws `text` centred on (sx, sy) over a box in `background`. `set_text`
 * applies the text style; alignment is set after it, as bokeh's text visuals
 * also set textAlign and textBaseline.
 */
function paint_axis_marker(ctx, set_text, text, sx, sy, background) {
    ctx.save();
    const set_centred_text = () => {
        set_text(ctx);
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
    };
    set_centred_text();
    if (background != null) {
        const metrics = ctx.measureText(text);
        const width = metrics.width + 2;
        const height = (metrics.actualBoundingBoxAscent || 6) + (metrics.actualBoundingBoxDescent || 6) + 2;
        ctx.fillStyle = (0, color_1.color2css)(background);
        ctx.fillRect(sx - width / 2, sy - height / 2, width, height);
        set_centred_text();
    }
    ctx.fillText(text, sx, sy);
    ctx.restore();
}
class LocalTimeDstMarkersView extends annotation_1.AnnotationView {
    connect_signals() {
        super.connect_signals();
        this.connect(this.model.change, () => this.request_paint());
    }
    /** DST changes in the visible x range; none if there are more than max_markers. */
    transitions() {
        const { time_zone, max_markers } = this.model;
        if (typeof time_zone == "number") {
            return [];
        }
        const { frame } = this.plot_view;
        const { x_scale } = this.coordinates;
        const ends = [x_scale.invert(frame.bbox.left), x_scale.invert(frame.bbox.right)];
        const lo = Math.min(...ends);
        const hi = Math.max(...ends);
        // About two changes per year: more than max_markers needs more than
        // max_markers / 2 years, so don't sample beyond that.
        const max_weeks = Math.ceil((max_markers / 2 + 2) * 53);
        return offset_table(time_zone).changes(lo, hi, max_weeks, max_markers) ?? [];
    }
    _paint(ctx) {
        const { kind, marker_text } = this.model;
        const { frame } = this.plot_view;
        const { x_scale } = this.coordinates;
        const { bbox } = frame;
        for (const t of this.transitions()) {
            const sx = Math.round(x_scale.compute(t)) + 0.5;
            if ((kind == "span" || kind == "both") && this.visuals.line.doit) {
                ctx.save();
                ctx.beginPath();
                ctx.moveTo(sx, bbox.top);
                ctx.lineTo(sx, bbox.bottom);
                this.visuals.line.apply(ctx);
                ctx.restore();
            }
            if ((kind == "axis" || kind == "both") && this.visuals.text.doit) {
                // The plot's current background (it may come from a theme), so that the
                // axis line is interrupted under the marker.
                const background = this.model.marker_background_color ?? this.plot_view.model.background_fill_color;
                paint_axis_marker(ctx, (c) => this.visuals.text.set_value(c), marker_text, sx, bbox.bottom, background);
            }
        }
    }
}
exports.LocalTimeDstMarkersView = LocalTimeDstMarkersView;
/**
 * Marks the DST changes within the visible x range, computed in the browser:
 * "axis" draws `marker_text` on the bottom edge of the frame (where an x axis
 * below the plot has its line), "span" a vertical line, "both" both.
 */
class LocalTimeDstMarkers extends annotation_1.Annotation {
    constructor(attrs) {
        super(attrs);
    }
    static {
        this.prototype.default_view = LocalTimeDstMarkersView;
        this.mixins([mixins.Line, mixins.Text]);
        this.define(({ Int, Or, Str, Enum, Nullable, Color }) => ({
            time_zone: [Or(Str, Int), "UTC"],
            kind: [Enum("axis", "span", "both"), "axis"],
            marker_text: [Str, "//"],
            marker_background_color: [Nullable(Color), null],
            max_markers: [Int, 50],
        }));
        this.override({
            line_color: "#8a8a8a",
            line_dash: "dashed",
            line_alpha: 0.8,
            text_color: "#555555",
            text_font_size: "16px",
            text_font_style: "bold",
        });
    }
}
exports.LocalTimeDstMarkers = LocalTimeDstMarkers;
//# sourceMappingURL=local_time.js.map