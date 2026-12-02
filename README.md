# Bokeh Customizations

A extension-based implementation of keyboard shortcuts and other UI customizations for Bokeh plots.

## Features

- **Keyboard Shortcuts**: Adds a custom `KeyboardShortcutsTool` to the toolbar that enables:
  - `H`: Reset plot
  - `Z`: Undo
  - `Y`: Redo
  - `O`: Box Zoom
  - `P`: Pan
  - `V`: Toggle Hover
  - `Esc`: Release focus
- **Mute Others Click Policy**: Click a legend entry to mute all other renderers.
- **Segmented Line Plots**: Easily create line plots colored by segments.
- **Shared X Layouts**: Helpers for creating vertically aligned plots with shared x-axes and synchronized crosshairs.
- **Local Time Axis**: Datetime x axes whose ticks, labels, grid lines and hover values are in a local time zone, while the data stays in UTC.

## Usage

```python
from bokeh_customizations import standard_figure, show

p = standard_figure()
p.line([1, 2, 3], [4, 5, 6], legend_label="Data")
show(p)
```

## Local time axis

Bokeh plots datetimes as UTC milliseconds, so by default ticks and labels are in UTC. With a time zone, the x axis shows local wall-clock time instead. Only ticks, labels and hover values are converted; the data stays in UTC, so there is no gap in spring and no backwards line in autumn.

```python
import numpy as np
import pandas as pd
from bokeh.models import HoverTool
from bokeh_customizations import (
    apply_local_time_axis,
    get_column_layout_with_shared_x,
    insert_line_plot_with_segmented_coloring,
)

idx = pd.date_range("2024-03-15", "2024-04-15", freq="30min", tz="Europe/Berlin")
values = np.sin(np.arange(len(idx)) / 48 * 2 * np.pi)
color_indices = (idx.dayofweek >= 5).astype(int)  # weekends in a second colour
layout = get_column_layout_with_shared_x(2, time_zone="Europe/Berlin")
# or leave time_zone out: tz-aware data passed to insert_line_plot_with_segmented_coloring sets it
for p in layout.children:
    insert_line_plot_with_segmented_coloring(p, idx, values, color_indices)
    p.add_tools(HoverTool(tooltips=[("time", "@x{%F %H:%M}")], formatters={"@x": "datetime"}))
apply_local_time_axis(layout)  # re-apply after adding hover tools, so they show local time too
```

**Time zones**: an IANA name (`"Europe/Berlin"`, with DST), an ISO offset (`"+02:00"`, `"-05:30"`, `"+05:45"`), seconds (`7200`), or a tzinfo (`ZoneInfo`, `datetime.timezone`, pytz, dateutil). `"Etc/GMT-2"` is UTC+02:00 (IANA inverts the sign). Names are passed to the browser unchanged (`"CET"` stays `"CET"`), fixed offsets are converted to seconds and need no `Intl` support.

**Where it applies**:
- `standard_figure(time_zone=...)` and `get_column_layout_with_shared_x(n, time_zone=...)` (one time zone for the whole layout).
- Without `time_zone`, `insert_line_plot_with_segmented_coloring` takes it from a tz-aware `DatetimeIndex`. Different time zones in one figure or layout raise a `ValueError`; pass `time_zone` explicitly to choose.
- `apply_local_time_axis(figure_or_layout, time_zone=None, ...)` for existing figures, e.g. with glyphs added directly via `p.line(...)` (time zone taken from their tz-aware data if not given).
- Without any time zone and with naive data, nothing changes.

**Datetime data**: best use numpy `datetime64` arrays holding UTC, or a pandas `DatetimeIndex` / `pd.Series` (tz-aware or naive UTC). Tz-aware x columns are replaced by naive UTC values when the axis is applied (same instants, the zone is kept), because bokeh would convert them value by value with a warning each. Naive datetimes are taken as UTC, as bokeh does: localize naive local times first (`idx.tz_localize("Europe/Berlin")`). Not supported:
- Tz-aware `datetime` / `pd.Timestamp` objects (lists, object arrays) as x data, and tz-aware plain `datetime` objects in `x_range` (tz-aware `pd.Timestamp` ends are fine there). Bokeh sends a plain `datetime` as its local time read as UTC, so the plot would be shifted. They raise a `ValueError` whenever the axis is applied; an `x_range` set after that is not checked.
- The time zone of a DataFrame: `ColumnDataSource(df)` converts tz-aware columns (and the index) to naive UTC, so the zone is lost before this package sees it. The data is still right; pass `time_zone=` explicitly.

**Ticks** follow bokeh's `DatetimeTicker` selection (a `CompositeTicker` aiming for `desired_num_ticks=6` major ticks), computed in local time, with these schemes added:

| Visible range (approx.) | Major ticks | Minor ticks |
|---|---|---|
| < 3 s | bokeh's sub-second steps (1, 2, 5 × 10ⁿ ms) | 3–5 subdivisions, e.g. 25 ms for 100 ms |
| 3 s – 3 h | bokeh's 1, 2, 5, 10, 15, 20, 30 s / min | e.g. 250 ms for 1 s, 5 s for 20 s, 15 s for 1 min |
| 3 – 12 h | every 1 h or 2 h | 15 min / 30 min |
| 12 h – 1 day | every 3 h (local 00, 03, …) | every hour |
| 1 – 2 days | every 6 h | every hour |
| 2 – 4 days | every 12 h | every 3 h |
| 4 – 9 days | every midnight | every 6 h |
| 9 – 28 days | Saturday and Monday 00:00 | every midnight |
| 4 – 8 weeks | Monday 00:00 | every midnight |
| 8 weeks – 4 months | every second Monday 00:00 | Saturday and Monday 00:00 |
| 4 – 8 months | every month start | Monday 00:00 |
| 8 – 16 months | every second month start | every second Monday 00:00 |
| 16 – 29 months | every fourth month start | every month start |
| 29 – 48 months | every sixth month start | every month start |
| > 4 years | bokeh's years (Jan 1 every 1, 2, 5, 10, … years) | 3 / 6 / 12 / 24 / 60 months for 1 / 2 / 5 / 10 / 20 years |

There are at most about 7 minor ticks per major tick, so their number grows only with `desired_num_ticks`. A local time skipped in spring gets no tick; a repeated one in autumn gets a tick at both instants. Days on DST changes are 23 h or 25 h long. In zones that change at midnight (e.g. Cuba, Chile, formerly Brazil), the day ticks of schemes of a day or longer mark where the day starts: at 01:00 when 00:00 is skipped, and only the first 00:00 when it repeats.

**Labels** are formatted like bokeh's own `DatetimeAxis` (`CONTEXTUAL_DATETIME_FORMATTER`), rendered in local time: e.g. `16:00` with the date `Nov 14, 2026` in a second line where it changes, or `500ms` / `17:59:22` / `Nov 14, 2026`. `local_datetime_tick_formatter(tz)` builds it; `LocalDatetimeTickFormatter` is a `DatetimeTickFormatter` subclass, so all its options work. Overlapping labels are hidden (`NoOverlap`, set on the first call only, so a policy you set later is kept). The axis label defaults to `"Time (Europe/Berlin)"` unless one is set.

**Hover**: `apply_local_time_axis` replaces `"datetime"` formatters of existing `HoverTool`s. For hover tools added later use `local_datetime_hover_formatter(tz)`:
`formatters={"@x": local_datetime_hover_formatter("Europe/Berlin")}` shows `2024-10-27 02:30 (UTC+01:00)`, so repeated autumn times can be told apart. The format codes are [bokeh's](https://docs.bokeh.org/en/latest/docs/reference/models/formatters.html#bokeh.models.DatetimeTickFormatter), applied to the local time. `%z` gives the offset (`+01:00`), `%Z` the zone name as the browser shortens it: `CET`/`CEST` for European zones, but `GMT-5` for New York (the browser's British English names; US English would give `EST` but `GMT+1` for Berlin), `%s` the seconds since 1970 (UTC). By default neither is needed: the offset is appended to every value (`show_offset_in_hover=True`); pass `show_offset_in_hover=False` when your format shows it itself.

**DST changes** are marked with `//` on the x axis line (`dst_markers="axis"`; or `"span"` for a dashed vertical line, `"both"`, `False`). The browser finds them in the visible range (the `LocalTimeDstMarkers` annotation), so zooming out also marks changes beyond the data; with more than 50 visible changes none are drawn.

**Options** of `apply_local_time_axis` stay in effect when it is called again (directly or by the plotting helpers); only the ones passed change. **Grid**: minor x grid lines are switched on, in the major line colour at half its alpha; the major lines and a minor colour you set yourself are kept. Bokeh themes are applied later (when the figure is added to a document), so for dark themes pass `grid_style`. **Styling**: `grid_style` (properties set on the x grids on that call, e.g. `{"minor_grid_line_color": None}` to hide the minor lines), `dst_marker_style` (properties of `LocalTimeDstMarkers`, e.g. `{"line_color": "red", "text_color": "#ccc"}` for dark themes), `desired_num_ticks`, `axis_label`, `show_offset_in_hover`.

**Implementation**: custom bokeh models (`LocalDatetimeTicker`, `LocalDatetimeTickFormatter`, `LocalDatetimeHoverFormatter`, and the `LocalTimeDstMarkers` annotation) in `ts/src/local_time.ts`, pre-compiled like the other models, so no Node.js at runtime. They `require` bokeh's own tickers, formatter and annotation base classes from the loaded BokehJS (CDN works). The browser needs `Intl` time zone support (all current browsers) for IANA names.

## Tests

```bash
uv run pytest -q                                # Python API, models, standalone HTML
(cd ts && bun i) && node --test ts/test/*.test.cjs   # tick logic against the real BokehJS (needs build_js.py output)
```

The JS tests load `bokeh.js` from the `.venv` under node, with `happy-dom` as DOM.

`pre-commit install` (pre-commit e.g. from `uv tool install pre-commit`) runs these checks before each commit, for the files that changed: both test suites (pytest with warnings as errors), the TypeScript type check, `ruff format` and `ruff check` (ruff pinned in the dev dependencies), `uv lock --check`, and a rebuild of the compiled JS. If the rebuild changes a bundle or creates a new one, the commit fails: add the file and commit again. CI runs the same checks.

## Setup

- The python code is in `src/bokeh_customizations/`.
- The typescript code is in `ts/`
- compiling it writes the output js files to `src/bokeh_customizations/js/`
- the Python code should than load the pre compiled js files from there.

## Development & Node.js Requirement

Normally, Bokeh requires **Node.js** at runtime to compile custom models (even if they are already JavaScript) and to extract their dependencies. 

This library uses a **bypass mechanism** located in `src/bokeh_customizations/__init__.py` to allow running on systems without Node.js.

### How it works:
1. **Cache Hook Hijack**: We register a custom `set_cache_hook` with Bokeh's compiler.
2. **Pre-compiled Detection**: The hook identifies JavaScript code that has already been compiled (looking for CommonJS exports).
3. **Regex Dependency Extraction**: Instead of using a full JS parser (which requires Node), we use a simple Regex to find `require()` calls.
4. **Bypass**: The hook returns the code and dependencies directly to Bokeh, making it think the compilation was already done and cached.

### Build Process (for Developers):
While users don't need Node.js, **developers** need it to compile TypeScript source files:

1. **Type Checking**: Run `bun run tsc` in the `ts/` directory. The `tsconfig.json` is configured to find Bokeh's `.d.ts` files directly from your Python `.venv`, so no `npm install` is needed for types and we always type check against the current version of bokeh. (You can find your own location of those type declarations with `f"{bokeh.settings.bokehjs_path()}/js/lib/*"` in python.)
2. **Compilation**: Run `uv run python build_js.py`. This script uses Bokeh's internal compiler to produce the `.js` files in `src/bokeh_customizations/js/`.

### Important Limitations:
- **False Positives**: Because we use Regex, a line like `// require("something")` in a comment will be incorrectly identified as a dependency and might cause Bokeh to fail if it can't find that module.
- **Internal Deps Only**: This approach works perfectly for core Bokeh modules (e.g., `models/tools/tool`) because they are already present in the browser's BokehJS library.
- **External Deps**: If you need external NPM libraries (not part of Bokeh), this bypass **will not work** unless you also manually bundle those libraries or load them via a CDN global.
