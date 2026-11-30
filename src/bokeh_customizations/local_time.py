"""
Time-zone aware datetime x axes.

The plotted data stays in UTC. Only the x ticks, tick labels, hover values and
the axis label use the local time zone. See :func:`apply_local_time_axis`.

Datetime data: bokeh treats naive datetimes as UTC. Time-zone-aware data is
supported as pandas ``DatetimeIndex`` (in the plotting helpers) or tz-aware
``pd.Series`` columns; tz-aware ``datetime``/``Timestamp`` objects raise.
"""

from __future__ import annotations

import datetime as dt
import functools
import re
import zoneinfo
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from typing import Any, Literal
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import numpy as np
import pandas as pd
from bokeh.models import (
    ColumnDataSource,
    GlyphRenderer,
    Grid,
    HoverTool,
    LayoutDOM,
    NoOverlap,
    Plot,
)
from bokeh.models.formatters import CONTEXTUAL_DATETIME_FORMATTER

from .models import (
    LocalDatetimeHoverFormatter,
    LocalDatetimeTicker,
    LocalDatetimeTickFormatter,
    LocalTimeDstMarkers,
)

__all__ = [
    "TimeZoneLike",
    "apply_local_time_axis",
    "local_datetime_hover_formatter",
    "local_datetime_tick_formatter",
    "normalize_time_zone",
    "time_zone_label",
]

type TimeZoneLike = str | int | dt.tzinfo
"""IANA name, ISO 8601 offset string, offset in seconds, or a tzinfo object."""

type NormalizedTimeZone = str | int
"""IANA name (str) or fixed offset in seconds east of UTC (int)."""


_STATE_ATTR = "_bc_local_time"
_GROUP_ATTR = "_bc_shared_x_group"
_DATA_TZ_ATTR = "_bc_data_time_zones"

# Zones that are UTC forever, normalized to 0 so that "UTC" and timezone.utc match.
_UTC_ALIASES = {
    "UTC", "Etc/UTC", "UCT", "Etc/UCT", "Universal", "Etc/Universal", "Zulu",
    "Etc/Zulu", "GMT", "Etc/GMT", "GMT0", "Etc/GMT0", "GMT+0", "GMT-0",
    "Etc/GMT+0", "Etc/GMT-0", "Greenwich", "Etc/Greenwich", "Z",
}  # fmt: skip
_ETC_GMT = re.compile(r"^Etc/GMT([+-])(\d{1,2})$")
_ISO_OFFSET = re.compile(r"^([+-])(\d{2})(?::?(\d{2}))?$")


def _check_offset(seconds: int) -> int:
    if not -24 * 3600 < seconds < 24 * 3600:
        raise ValueError(f"UTC offset of {seconds} s is not within ±24 h.")
    return seconds


@functools.cache
def _available_time_zones() -> frozenset[str]:
    return frozenset(zoneinfo.available_timezones())


def _zone_name_from_path(path: str) -> str:
    """
    IANA name from a zone file path like ``/usr/share/zoneinfo/Europe/Berlin``
    (dateutil keeps the path), or the name itself if it is one already.
    """
    parts = path.replace("\\", "/").split("/")
    for i in range(len(parts)):
        name = "/".join(parts[i:])
        if name in _available_time_zones() or name in _UTC_ALIASES:
            return name
    return path


def _normalize_name(name: str) -> NormalizedTimeZone:
    name = name.strip()
    if name in _UTC_ALIASES:
        return 0
    if m := _ISO_OFFSET.match(name):
        sign = -1 if m.group(1) == "-" else 1
        hours, minutes = int(m.group(2)), int(m.group(3) or 0)
        if minutes >= 60:
            raise ValueError(f"Invalid UTC offset {name!r}.")
        return _check_offset(sign * (hours * 3600 + minutes * 60))
    try:
        ZoneInfo(name)
    except (ZoneInfoNotFoundError, ValueError) as e:
        raise ValueError(
            f"Unknown time zone {name!r}. Use an IANA name like 'Europe/Berlin', "
            "an offset like '+02:00' or an offset in seconds like 7200."
        ) from e
    if m := _ETC_GMT.match(name):
        # IANA inverts the sign: Etc/GMT-2 is UTC+02:00. These zones never change.
        sign = 1 if m.group(1) == "-" else -1
        return sign * int(m.group(2)) * 3600
    return name


def normalize_time_zone(time_zone: TimeZoneLike) -> NormalizedTimeZone:
    """
    Converts a time zone to what the browser side needs: an IANA name (str)
    or a fixed offset in seconds east of UTC (int).

    Accepted inputs:
        - IANA names, e.g. ``"Europe/Berlin"``. Kept as is, so ``"CET"`` stays
          ``"CET"`` and keeps its own history. ``"Etc/GMT-2"`` and UTC aliases
          like ``"UTC"`` become fixed offsets (7200, 0), as they never change.
        - ISO 8601 offsets: ``"+02:00"``, ``"-0530"``, ``"+05:45"``, ``"+02"``, ``"Z"``.
        - Offsets in seconds: ``7200``.
        - tzinfo objects: ``zoneinfo.ZoneInfo``, ``datetime.timezone``, pytz
          and dateutil zones (as used by pandas).

    Raises:
        ValueError: For unknown names or offsets of 24 h or more.
        TypeError: For unsupported types.
    """
    if isinstance(time_zone, bool):
        raise TypeError("A bool is not a time zone.")
    if isinstance(time_zone, (int, np.integer)):
        return _check_offset(int(time_zone))
    if isinstance(time_zone, str):
        return _normalize_name(time_zone)
    if isinstance(time_zone, dt.tzinfo):
        if isinstance(time_zone, ZoneInfo):
            if time_zone.key is None:
                raise ValueError("ZoneInfo objects created from a file have no name.")
            return _normalize_name(time_zone.key)
        zone = getattr(time_zone, "zone", None)  # pytz
        if isinstance(zone, str):
            return _normalize_name(zone)
        offset = time_zone.utcoffset(None)  # fixed offsets
        if offset is not None:
            seconds = offset.total_seconds()
            if seconds != int(seconds):
                raise ValueError("Sub-second UTC offsets are not supported.")
            return _check_offset(int(seconds))
        filename = getattr(time_zone, "_filename", None)  # dateutil.tz.gettz
        if isinstance(filename, str):
            return _normalize_name(_zone_name_from_path(filename))
        raise TypeError(f"Can't determine the name of time zone {time_zone!r}.")
    raise TypeError(f"Unsupported time zone type {type(time_zone).__name__}.")


def _format_offset(seconds: int) -> str:
    sign = "-" if seconds < 0 else "+"
    hours, rest = divmod(abs(seconds), 3600)
    minutes, secs = divmod(rest, 60)
    return f"{sign}{hours:02d}:{minutes:02d}" + (f":{secs:02d}" if secs else "")


def time_zone_label(time_zone: TimeZoneLike, prefix: str = "Time") -> str:
    """Axis label naming the time zone, e.g. ``"Time (Europe/Berlin)"`` or ``"Time (UTC+05:45)"``."""
    tz = normalize_time_zone(time_zone)
    if isinstance(tz, str):
        name = tz
    elif tz == 0:
        name = "UTC"
    else:
        name = f"UTC{_format_offset(tz)}"
    return f"{prefix} ({name})"


def local_datetime_hover_formatter(
    time_zone: TimeZoneLike, show_offset: bool = True
) -> LocalDatetimeHoverFormatter:
    """
    Hover formatter that shows datetime fields in local time.

    Example::

        HoverTool(
            tooltips=[("time", "@x{%F %H:%M}")],
            formatters={"@x": local_datetime_hover_formatter("Europe/Berlin")},
        )

    shows ``2024-10-27 02:30 (UTC+01:00)``. The format codes are bokeh's
    (https://docs.bokeh.org/en/latest/docs/reference/models/formatters.html#bokeh.models.DatetimeTickFormatter),
    applied to the local time. ``%z`` gives the offset, ``%Z`` the browser's
    short zone name, e.g. "CET", but "GMT-5" for New York, ``%s`` the
    seconds since 1970 (UTC). With ``show_offset`` (default) the offset is
    always appended; pass False when the format shows it itself.
    """
    return LocalDatetimeHoverFormatter(
        time_zone=normalize_time_zone(time_zone), show_offset=show_offset
    )


def local_datetime_tick_formatter(
    time_zone: TimeZoneLike,
) -> LocalDatetimeTickFormatter:
    """
    Tick formatter as on bokeh's ``DatetimeAxis`` (``CONTEXTUAL_DATETIME_FORMATTER``),
    in local time: e.g. ``16:00`` with the date ``Nov 14, 2026`` in a second
    line where it changes, or ``500ms`` / ``17:59:22`` / ``Nov 14, 2026``.

    The settings are copied from bokeh's factory, so they follow bokeh updates.
    """
    reference = CONTEXTUAL_DATETIME_FORMATTER()
    return LocalDatetimeTickFormatter(
        time_zone=normalize_time_zone(time_zone),
        **reference.properties_with_values(include_defaults=False),
    )


# ---------------------------------------------------------------------------
# Finding figures and data
# ---------------------------------------------------------------------------


def _expand_to_shared_x_groups(
    target: Plot | LayoutDOM | Iterable[Plot],
) -> list[Plot]:
    """
    The figures in ``target``, each replaced by all figures of its shared-x
    group (from get_column_layout_with_shared_x), without duplicates. Those
    figures share one x axis setup and therefore one time zone.
    """
    if isinstance(target, Plot):
        figures = [target]
    elif isinstance(target, LayoutDOM):
        figures = list(target.select({"type": Plot}))
    else:
        figures = list(target)
    result: list[Plot] = []
    for f in figures:
        for g in getattr(f, _GROUP_ATTR, None) or [f]:
            if not any(g is r for r in result):
                result.append(g)
    return result


def _column_time_zone(values: Any) -> dt.tzinfo | None:
    """Time zone of a tz-aware pandas column (Series, DatetimeIndex), else None."""
    dtype = getattr(values, "dtype", None)
    return dtype.tz if isinstance(dtype, pd.DatetimeTZDtype) else None


def _first_value(values: Any) -> Any:
    """First non-missing value of a list or object array, one level of nesting deep (``xs``)."""
    if isinstance(values, (str, bytes)) or not isinstance(
        values, (Sequence, np.ndarray, pd.Series)
    ):
        return values
    if getattr(values, "dtype", None) not in (None, np.dtype(object)):
        return None  # a typed array holds no datetime objects
    for v in values:
        if v is None or v is pd.NaT or (isinstance(v, float) and np.isnan(v)):
            continue
        if isinstance(v, (list, tuple, np.ndarray, pd.Series)):
            return _first_value(v)
        return v
    return None


def _is_aware_datetime(value: Any) -> bool:
    return isinstance(value, dt.datetime) and value.tzinfo is not None


def _check_no_aware_datetime_objects(figures: Sequence[Plot]) -> None:
    """
    Raises for tz-aware ``datetime`` objects (``pd.Timestamp`` too) in x data
    columns, and for tz-aware plain ``datetime`` objects in x ranges. Bokeh
    sends a plain ``datetime`` as its local wall-clock time read as UTC, which
    would shift the plot by the offset. It converts ``pd.Timestamp`` correctly,
    but lists of them are not supported as data (no time zone detection).
    """
    hint = (
        "Use a time-zone-aware pandas DatetimeIndex or Series, or naive UTC "
        "datetime64 values together with time_zone=..."
    )
    for source, name in _x_columns(figures):
        if _is_aware_datetime(_first_value(source.data[name])):
            raise ValueError(
                f"The x data column {name!r} holds time-zone-aware datetime "
                f"objects, which are not supported. {hint}"
            )
    for f in figures:
        for prop, value in f.x_range.properties_with_values(
            include_defaults=False
        ).items():
            values = value if isinstance(value, tuple) else (value,)
            if any(
                _is_aware_datetime(v) and not isinstance(v, pd.Timestamp)
                for v in values
            ):
                raise ValueError(
                    f"x_range.{prop} is a time-zone-aware datetime ({value!r}); bokeh "
                    "would send its local time as UTC. Use pd.Timestamp(t) instead, "
                    "or a naive UTC datetime."
                )


def _field_name(spec: Any) -> str | None:
    """Column name of a data spec value: "x", field("x") or {"field": "x"}."""
    if isinstance(spec, str):
        return spec
    if isinstance(spec, Mapping):
        spec = spec.get("field")
        return spec if isinstance(spec, str) else None
    name = getattr(spec, "field", None)
    return name if isinstance(name, str) else None


def _x_columns(figures: Sequence[Plot]) -> list[tuple[ColumnDataSource, str]]:
    """
    (source, column) of every glyph coordinate along x (x, x0/x1, xs,
    left/right). Other columns, e.g. a datetime shown only in the hover,
    don't decide the axis time zone.
    """
    result: list[tuple[ColumnDataSource, str]] = []
    for f in figures:
        for r in f.renderers:
            if not (
                isinstance(r, GlyphRenderer)
                and isinstance(r.data_source, ColumnDataSource)
            ):
                continue
            props = r.glyph.properties()
            for prop in ("x", "x0", "x1", "xs", "left", "right"):
                if prop not in props:
                    continue
                name = _field_name(getattr(r.glyph, prop))
                if name is not None and name in r.data_source.data:
                    item = (r.data_source, name)
                    if not any(s is item[0] and c == name for s, c in result):
                        result.append(item)
    return result


def _set_data_time_zone(source: ColumnDataSource, column: str, tz: dt.tzinfo) -> None:
    """
    Records the time zone of a column that holds naive UTC datetimes, for
    sources whose data was converted from time-zone-aware values.
    """
    zones = dict(getattr(source, _DATA_TZ_ATTR, None) or {})
    zones[column] = tz
    setattr(source, _DATA_TZ_ATTR, zones)


def _convert_aware_columns(figures: Sequence[Plot]) -> None:
    """
    Replaces tz-aware pandas x columns by naive UTC datetime64 arrays (same
    instants) and records their time zone. Bokeh serializes tz-aware columns
    as object arrays of Timestamps, converted one by one with a numpy warning
    per value.
    """
    for source, name in _x_columns(figures):
        values = source.data[name]
        tz = _column_time_zone(values)
        if tz is not None:
            source.data[name] = pd.DatetimeIndex(values).tz_convert(None).to_numpy()
            _set_data_time_zone(source, name, tz)


def _data_time_zones(figures: Sequence[Plot]) -> dict[NormalizedTimeZone, str]:
    """Normalized time zones of all time-zone-aware columns, with an example column."""
    found: dict[NormalizedTimeZone, str] = {}
    for source, name in _x_columns(figures):
        tz = (getattr(source, _DATA_TZ_ATTR, None) or {}).get(name)
        if tz is None:
            tz = _column_time_zone(source.data[name])
        if tz is not None:
            found.setdefault(normalize_time_zone(tz), name)
    return found


# ---------------------------------------------------------------------------
# Applying the axis
# ---------------------------------------------------------------------------


@dataclass
class _LocalTimeState:
    """Shared by all figures of one group (e.g. a shared-x layout)."""

    time_zone: NormalizedTimeZone
    explicit: bool
    ticker: LocalDatetimeTicker
    formatter: LocalDatetimeTickFormatter
    hover_formatter: LocalDatetimeHoverFormatter
    # Axis id -> label set by "auto"; replaced only while the axis still shows it.
    auto_labels: dict[str, str] = field(default_factory=dict)
    # Figures whose minor grid lines were switched on.
    minor_grid_enabled: set[str] = field(default_factory=set)
    # Axes that got the NoOverlap label policy (set once, then left to the user).
    label_policy_set: set[str] = field(default_factory=set)
    options: dict[str, Any] = field(default_factory=dict)


def _find_state(figures: Sequence[Plot]) -> _LocalTimeState | None:
    return next(
        (s for f in figures if (s := getattr(f, _STATE_ATTR, None)) is not None),
        None,
    )


def _resolve_time_zone(
    figures: Sequence[Plot],
    time_zone: TimeZoneLike | None,
    state: _LocalTimeState | None,
) -> tuple[NormalizedTimeZone, bool]:
    if time_zone is not None:
        return normalize_time_zone(time_zone), True
    if state is not None and state.explicit:
        return state.time_zone, True
    return _single_data_time_zone(figures, state), False


def _single_data_time_zone(
    figures: Sequence[Plot],
    state: _LocalTimeState | None,
    new_data_time_zone: dt.tzinfo | None = None,
) -> NormalizedTimeZone:
    """The one time zone of the x data (plus data about to be added), or raise."""
    found = _data_time_zones(figures)
    if state is not None:
        found.setdefault(state.time_zone, "(earlier data)")
    if new_data_time_zone is not None:
        found.setdefault(normalize_time_zone(new_data_time_zone), "(new data)")
    if len(found) > 1:
        listing = ", ".join(f"{tz!r} (column {col!r})" for tz, col in found.items())
        raise ValueError(
            f"The plotted data uses different time zones: {listing}. "
            "Pass time_zone explicitly to choose the one for the x axis."
        )
    if not found:
        raise ValueError(
            "No time_zone given and no time-zone-aware datetime data found."
        )
    return next(iter(found))


def _check_new_data_time_zone(p: Plot, tz: dt.tzinfo) -> None:
    """
    Raises the "different time zones" error before data in ``tz`` is added to
    ``p``, so that a failing call leaves the figure unchanged. An explicitly
    chosen axis time zone accepts data in any zone.
    """
    figures = _expand_to_shared_x_groups(p)
    state = _find_state(figures)
    if state is None or not state.explicit:
        _single_data_time_zone(figures, state, tz)


def apply_local_time_axis(
    target: Plot | LayoutDOM | Iterable[Plot],
    time_zone: TimeZoneLike | None = None,
    *,
    desired_num_ticks: int | None = None,
    axis_label: str | Literal["auto"] | None = None,
    grid_style: Mapping[str, Any] | None = None,
    patch_hover: bool | None = None,
    show_offset_in_hover: bool | None = None,
    dst_markers: Literal["axis", "span", "both", False] | None = None,
    dst_marker_style: Mapping[str, Any] | None = None,
) -> NormalizedTimeZone:
    """
    Gives the x axis of figures local-time ticks, labels and grid lines.

    The data stays in UTC; only ticks, labels and hover values are local.
    All figures (and the other figures of a ``get_column_layout_with_shared_x``
    layout) get one shared ticker and formatter. Calling it again updates them,
    so call it after adding glyphs and hover tools. On the first call, the x
    axes get the ``NoOverlap`` label policy (labels that would overlap are
    hidden); a policy set after that is kept.

    Every option left at None keeps its value from an earlier call on these
    figures, or gets the default given below on the first call.

    Datetime data: naive datetimes (e.g. numpy ``datetime64``) are taken as
    UTC, as bokeh does; localize naive local times first
    (``tz_localize("Europe/Berlin")``). Tz-aware data works as a pandas
    ``DatetimeIndex`` (via the plotting helpers) or tz-aware ``pd.Series``
    column; such x columns are replaced by naive UTC ``datetime64`` arrays
    (same instants, the zone is recorded), which bokeh serializes without
    warnings. ``ColumnDataSource(df)`` converts a DataFrame's columns to naive
    UTC, so the time zone must then be passed. Tz-aware ``datetime`` objects
    (also ``pd.Timestamp``) in x columns, and tz-aware plain ``datetime``
    objects in the x range raise a ValueError, because bokeh sends a plain
    ``datetime`` as its local time read as UTC (``pd.Timestamp`` x range ends
    are fine). This is checked on every call; an x range set after the last
    call is not.

    Grid: on the first call per figure, minor x grid lines are switched on,
    in the major line colour at half its alpha, unless a minor grid line
    colour was set before (bokeh doesn't record setting it to None, its
    default: use ``grid_style={"minor_grid_line_color": None}`` to hide
    them). The major lines are not changed. With a bokeh
    theme, the theme is applied later (when the figure is added to a
    document), so pass ``grid_style`` for themes with dark backgrounds.

    Args:
        target: A figure, a layout, or several figures.
        time_zone: IANA name, ISO offset string, seconds or tzinfo, see
            :func:`normalize_time_zone`. If None, it's taken from the
            time-zone-aware datetime data in the figures; differing time
            zones raise a ValueError.
        desired_num_ticks: As in bokeh; about this many major ticks are
            shown. Default 6.
        axis_label: "auto" (default) sets ``"Time (<zone>)"`` unless the axis
            has a label of its own (one not set by "auto" before); a string
            sets it.
        grid_style: Properties set on the x grids, e.g.
            ``{"minor_grid_line_color": None}`` to hide the minor lines.
            Applied on this call only (not kept like the other options).
        patch_hover: Replace ``"datetime"`` hover formatters of the figures'
            existing HoverTools with a local-time formatter. Default True.
        show_offset_in_hover: Append the UTC offset to hover values (always,
            also when the format has ``%z``; pass False then).
            Default True.
        dst_markers: Mark each DST change in the visible range: "axis"
            (default) draws a ``//`` on the x axis line (assumes the axis is
            below the plot), "span" a dashed vertical line, "both" both,
            False nothing. The data itself has no gap; the marker explains
            the uneven spacing of the tick labels there. Computed in the
            browser, see :class:`LocalTimeDstMarkers`.
        dst_marker_style: Property overrides for :class:`LocalTimeDstMarkers`,
            e.g. ``{"line_color": "red", "marker_text": "~"}``.

    Returns:
        The normalized time zone (IANA name or offset in seconds).
    """
    figures = _expand_to_shared_x_groups(target)
    if not figures:
        raise ValueError("No figures found.")
    _check_no_aware_datetime_objects(figures)
    _convert_aware_columns(figures)
    states = {id(s): s for f in figures if (s := getattr(f, _STATE_ATTR, None))}
    zones = {s.time_zone for s in states.values()}
    if time_zone is None and len(zones) > 1:
        raise ValueError(
            f"These figures already show different time zones: {sorted(map(str, zones))}. "
            "Pass time_zone explicitly to give them one."
        )
    state = _find_state(figures)
    tz, explicit = _resolve_time_zone(figures, time_zone, state)

    if state is None:
        state = _LocalTimeState(
            time_zone=tz,
            explicit=explicit,
            ticker=LocalDatetimeTicker(),
            formatter=local_datetime_tick_formatter("UTC"),
            hover_formatter=LocalDatetimeHoverFormatter(),
        )
    state.time_zone = tz
    state.explicit = explicit
    given = {
        "desired_num_ticks": desired_num_ticks,
        "axis_label": axis_label,
        "patch_hover": patch_hover,
        "show_offset_in_hover": show_offset_in_hover,
        "dst_markers": dst_markers,
        "dst_marker_style": dst_marker_style,
    }
    state.options.update({k: v for k, v in given.items() if v is not None})
    opts = {
        "desired_num_ticks": 6,
        "axis_label": "auto",
        "patch_hover": True,
        "show_offset_in_hover": True,
        "dst_markers": "axis",
        "dst_marker_style": {},
        **state.options,
    }
    state.ticker.update(
        time_zone=tz,
        desired_num_ticks=opts["desired_num_ticks"],
    )
    state.formatter.time_zone = tz
    state.hover_formatter.update(time_zone=tz, show_offset=opts["show_offset_in_hover"])
    axis_label = opts["axis_label"]

    label = time_zone_label(tz) if axis_label == "auto" else axis_label

    for f in figures:
        setattr(f, _STATE_ATTR, state)
        for axis in f.xaxis:
            axis.ticker = state.ticker
            axis.formatter = state.formatter
            # Saturday and Monday labels are close; hide labels that would overlap.
            if axis.id not in state.label_policy_set:
                axis.major_label_policy = NoOverlap()
                state.label_policy_set.add(axis.id)
            if axis_label == "auto":
                if not axis.axis_label or axis.axis_label == state.auto_labels.get(
                    axis.id
                ):
                    axis.axis_label = label
                    state.auto_labels[axis.id] = label
            elif axis_label is not None:
                axis.axis_label = label
        if f.id not in state.minor_grid_enabled:
            for grid in f.xgrid:
                _enable_minor_grid_lines(grid)
            state.minor_grid_enabled.add(f.id)
        if grid_style is not None:
            for grid in f.xgrid:
                grid.update(**grid_style)
        if opts["patch_hover"]:
            for hover in f.select({"type": HoverTool}):
                hover.formatters = {
                    k: state.hover_formatter if v == "datetime" else v
                    for k, v in hover.formatters.items()
                }

    _update_dst_markers(figures, tz, opts["dst_markers"], opts["dst_marker_style"])
    return tz


def _enable_minor_grid_lines(grid: Grid) -> None:
    """
    Minor grid lines in the major line colour at half its alpha, unless a
    minor colour was set or there are no major lines.
    """
    explicit = grid.properties_with_values(include_defaults=False)
    if "minor_grid_line_color" in explicit or grid.grid_line_color is None:
        return
    grid.minor_grid_line_color = grid.grid_line_color
    if "minor_grid_line_alpha" not in explicit:
        grid.minor_grid_line_alpha = 0.5 * grid.grid_line_alpha


def _update_dst_markers(
    figures: Sequence[Plot],
    tz: NormalizedTimeZone,
    kind: Literal["axis", "span", "both", False],
    style: Mapping[str, Any],
) -> None:
    if kind not in ("axis", "span", "both", False):
        raise ValueError(
            f"dst_markers must be 'axis', 'span', 'both' or False, not {kind!r}."
        )
    for f in figures:
        f.center = [r for r in f.center if not isinstance(r, LocalTimeDstMarkers)]
        if kind:
            f.add_layout(LocalTimeDstMarkers(time_zone=tz, kind=kind, **style))


def _auto_apply_local_time_axis(p: Plot) -> None:
    """
    Called by the library's plotting helpers after adding time-zone-aware data:
    applies the axis with the time zone of the data, or re-applies it with the
    earlier options (checking that the time zones still agree).
    """
    apply_local_time_axis(p)
