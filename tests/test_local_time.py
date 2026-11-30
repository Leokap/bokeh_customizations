import datetime as dt
from zoneinfo import ZoneInfo

import bokeh.util.compiler
import dateutil.tz
import numpy as np
import pandas as pd
import pytest
import pytz
from bokeh.embed import file_html
from bokeh.models import (
    BasicTicker,
    ColumnDataSource,
    DatetimeTicker,
    DatetimeTickFormatter,
    HoverTool,
)
from bokeh.resources import CDN

from bokeh_customizations import (
    LocalDatetimeHoverFormatter,
    LocalDatetimeTicker,
    LocalDatetimeTickFormatter,
    LocalTimeDstMarkers,
    apply_local_time_axis,
    get_column_layout_with_shared_x,
    insert_line_plot_with_segmented_coloring,
    local_datetime_hover_formatter,
    local_datetime_tick_formatter,
    normalize_time_zone,
    standard_figure,
    time_zone_label,
)


def series(start, periods, freq="30min", tz="Europe/Berlin"):
    idx = pd.date_range(start, periods=periods, freq=freq, tz="UTC").tz_convert(tz)
    return idx, np.sin(np.arange(periods) / 10), np.zeros(periods, dtype=int)


def dst_markers(p):
    return [r for r in p.center if isinstance(r, LocalTimeDstMarkers)]


# --- time zone inputs -------------------------------------------------------


@pytest.mark.parametrize(
    "given, expected",
    [
        ("Europe/Berlin", "Europe/Berlin"),
        (" Europe/Berlin ", "Europe/Berlin"),
        ("CET", "CET"),  # stays its own zone, not Europe/Berlin
        ("Australia/Lord_Howe", "Australia/Lord_Howe"),
        ("Etc/GMT-2", 7200),  # IANA sign inversion
        ("Etc/GMT+5", -18000),
        ("UTC", 0),
        ("Etc/UTC", 0),
        ("Z", 0),
        ("+02:00", 7200),
        ("-05:30", -19800),
        ("+05:45", 20700),
        ("+0545", 20700),
        ("+02", 7200),
        (7200, 7200),
        (np.int64(-3600), -3600),
        (ZoneInfo("Europe/Berlin"), "Europe/Berlin"),
        (ZoneInfo("UTC"), 0),
        (dt.UTC, 0),
        (dt.timezone(dt.timedelta(hours=5, minutes=45)), 20700),
        (pd.date_range("2024", periods=1, tz="Europe/Berlin").tz, "Europe/Berlin"),
        # dateutil keeps the zone file path, e.g. /usr/share/zoneinfo/Europe/Berlin
        (dateutil.tz.gettz("Europe/Berlin"), "Europe/Berlin"),
        (dateutil.tz.gettz("UTC"), 0),
        (
            pd.date_range("2024", periods=1, tz="dateutil/Europe/Berlin").tz,
            "Europe/Berlin",
        ),
        (pytz.timezone("Europe/Berlin"), "Europe/Berlin"),
        (pytz.timezone("America/New_York"), "America/New_York"),
        (pytz.utc, 0),
        (pytz.FixedOffset(345), 20700),
    ],
)
def test_normalize_time_zone(given, expected):
    assert normalize_time_zone(given) == expected


@pytest.mark.parametrize(
    "bad", ["Europe/Nowhere", "+25:00", "+02:75", 86400, "Etc/GMT+13"]
)
def test_normalize_time_zone_rejects(bad):
    with pytest.raises(ValueError):
        normalize_time_zone(bad)


@pytest.mark.parametrize("bad", [True, 1.5, None])
def test_normalize_time_zone_rejects_types(bad):
    with pytest.raises(TypeError):
        normalize_time_zone(bad)


def test_time_zone_label():
    assert time_zone_label("Europe/Berlin") == "Time (Europe/Berlin)"
    assert time_zone_label("+05:45") == "Time (UTC+05:45)"
    assert time_zone_label(-19800) == "Time (UTC-05:30)"
    assert time_zone_label("Etc/GMT-2") == "Time (UTC+02:00)"
    assert time_zone_label("UTC") == "Time (UTC)"


# --- default is unchanged -----------------------------------------------------


def test_default_figure_unchanged():
    p = standard_figure()
    assert type(p.xaxis[0].ticker) is BasicTicker
    p = standard_figure(x_axis_type="datetime")
    assert type(p.xaxis[0].ticker) is DatetimeTicker
    assert type(p.xaxis[0].formatter) is DatetimeTickFormatter
    assert p.xgrid[0].minor_grid_line_color is None
    assert p.xaxis[0].axis_label is None


def test_default_layout_and_naive_data_unchanged():
    layout = get_column_layout_with_shared_x(2, x_axis_type="datetime")
    p = layout.children[0]
    x, y, c = series("2024-03-30", 100, tz=None)
    insert_line_plot_with_segmented_coloring(p, x, y, c)
    for q in layout.children:
        assert type(q.xaxis[0].ticker) is DatetimeTicker
        assert type(q.xaxis[0].formatter) is DatetimeTickFormatter
        assert dst_markers(q) == []


# --- explicit time zone -------------------------------------------------------


def test_standard_figure_with_time_zone():
    p = standard_figure(time_zone="+05:45")
    axis = p.xaxis[0]
    assert isinstance(axis.ticker, LocalDatetimeTicker)
    assert isinstance(axis.formatter, LocalDatetimeTickFormatter)
    assert axis.ticker.time_zone == 20700
    assert axis.formatter.time_zone == 20700
    assert axis.ticker.desired_num_ticks == 6
    assert axis.axis_label == "Time (UTC+05:45)"
    grid = p.xgrid[0]
    # Minor lines on, in the (unchanged) major colour at half its alpha.
    assert grid.grid_line_color == "#e5e5e5"
    assert grid.minor_grid_line_color == "#e5e5e5"
    assert grid.minor_grid_line_alpha == 0.5


def test_grid_settings_of_the_user_are_kept():
    p = standard_figure(x_axis_type="datetime")
    p.xgrid.grid_line_color = "navy"
    p.xgrid.grid_line_alpha = 0.4
    x, y, c = series("2024-03-30", 10)
    insert_line_plot_with_segmented_coloring(p, x, y, c)
    grid = p.xgrid[0]
    assert (grid.grid_line_color, grid.grid_line_alpha) == ("navy", 0.4)
    assert (grid.minor_grid_line_color, grid.minor_grid_line_alpha) == ("navy", 0.2)

    no_grid = standard_figure(x_axis_type="datetime")
    no_grid.xgrid.grid_line_color = None
    apply_local_time_axis(no_grid, "UTC")
    assert no_grid.xgrid[0].grid_line_color is None
    assert no_grid.xgrid[0].minor_grid_line_color is None

    no_minor = standard_figure(x_axis_type="datetime")
    apply_local_time_axis(no_minor, "UTC", grid_style={"minor_grid_line_color": None})
    assert no_minor.xgrid[0].minor_grid_line_color is None
    # Not switched on again by a later call.
    apply_local_time_axis(no_minor)
    assert no_minor.xgrid[0].minor_grid_line_color is None


def test_user_axis_label_is_kept():
    p = standard_figure(time_zone="Europe/Berlin", x_axis_label="Zeit")
    assert p.xaxis[0].axis_label == "Zeit"


def test_options_and_grid_style():
    p = standard_figure(x_axis_type="datetime")
    apply_local_time_axis(
        p,
        7200,
        desired_num_ticks=8,
        axis_label="Zeit",
        grid_style={"minor_grid_line_color": "red"},
    )
    assert p.xaxis[0].ticker.desired_num_ticks == 8
    assert p.xaxis[0].axis_label == "Zeit"
    assert p.xgrid[0].minor_grid_line_color == "red"


def test_layout_shares_one_ticker():
    layout = get_column_layout_with_shared_x(3, time_zone="Europe/Berlin")
    tickers = {id(p.xaxis[0].ticker) for p in layout.children}
    assert len(tickers) == 1
    assert layout.children[0].xaxis[0].ticker.time_zone == "Europe/Berlin"


# --- time zone from data ------------------------------------------------------


def test_time_zone_from_data_applies_to_whole_layout():
    layout = get_column_layout_with_shared_x(2)
    x, y, c = series("2024-03-30", 100)
    insert_line_plot_with_segmented_coloring(layout.children[1], x, y, c)
    for p in layout.children:
        assert p.xaxis[0].ticker.time_zone == "Europe/Berlin"
        assert p.xaxis[0].axis_label == "Time (Europe/Berlin)"


def test_mixed_time_zones_raise():
    layout = get_column_layout_with_shared_x(2, x_axis_type="datetime")
    x, y, c = series("2024-03-30", 10)
    insert_line_plot_with_segmented_coloring(layout.children[0], x, y, c)
    x2, y2, c2 = series("2024-03-30", 10, tz="America/New_York")
    with pytest.raises(ValueError, match="different time zones"):
        insert_line_plot_with_segmented_coloring(layout.children[1], x2, y2, c2)
    # The failed call didn't add anything.
    assert layout.children[1].renderers == []


def test_explicit_time_zone_wins_over_data():
    layout = get_column_layout_with_shared_x(2, time_zone="UTC")
    x, y, c = series("2024-03-30", 10)
    insert_line_plot_with_segmented_coloring(layout.children[0], x, y, c)
    x2, y2, c2 = series("2024-03-30", 10, tz="America/New_York")
    insert_line_plot_with_segmented_coloring(layout.children[1], x2, y2, c2)
    assert layout.children[1].xaxis[0].ticker.time_zone == 0


def test_direct_glyphs_are_detected_by_apply():
    p = standard_figure(x_axis_type="datetime")
    x, y, _ = series("2024-01-01", 10, tz="Australia/Lord_Howe")
    p.line(x, y)
    assert apply_local_time_axis(p) == "Australia/Lord_Howe"
    p2 = standard_figure(x_axis_type="datetime")
    with pytest.raises(ValueError, match="No time_zone given"):
        apply_local_time_axis(p2)


def test_options_survive_auto_reapply():
    p = standard_figure(x_axis_type="datetime")
    x, y, c = series("2024-03-30", 10)
    insert_line_plot_with_segmented_coloring(p, x, y, c)
    apply_local_time_axis(p, desired_num_ticks=10)
    insert_line_plot_with_segmented_coloring(p, x, y, c)
    assert p.xaxis[0].ticker.desired_num_ticks == 10


def test_options_survive_explicit_reapply():
    p = standard_figure(x_axis_type="datetime")
    x, y, c = series("2024-03-01", 24 * 2 * 60)  # contains a DST change
    insert_line_plot_with_segmented_coloring(p, x, y, c)
    apply_local_time_axis(
        p, desired_num_ticks=10, show_offset_in_hover=False, dst_markers=False
    )
    p.add_tools(HoverTool(formatters={"@x": "datetime"}))
    apply_local_time_axis(p)  # e.g. after adding a hover tool
    assert p.xaxis[0].ticker.desired_num_ticks == 10
    hover = p.select({"type": HoverTool})[0]
    assert hover.formatters["@x"].show_offset is False
    assert dst_markers(p) == []
    apply_local_time_axis(p, desired_num_ticks=8)  # only this one changes
    assert p.xaxis[0].ticker.desired_num_ticks == 8
    assert hover.formatters["@x"].show_offset is False


# --- hover and DST markers ----------------------------------------------------


def test_hover_datetime_formatters_are_replaced():
    p = standard_figure(x_axis_type="datetime")
    hover = HoverTool(
        tooltips=[("t", "@x{%F %T}"), ("y", "@y{0.00}")],
        formatters={"@x": "datetime", "@y": "numeral"},
    )
    p.add_tools(hover)
    apply_local_time_axis(p, "Europe/Berlin")
    assert isinstance(hover.formatters["@x"], LocalDatetimeHoverFormatter)
    assert hover.formatters["@x"].time_zone == "Europe/Berlin"
    assert hover.formatters["@y"] == "numeral"


def test_manual_hover_formatter():
    f = local_datetime_hover_formatter("+02:00", show_offset=False)
    assert f.time_zone == 7200 and f.show_offset is False


def test_dst_markers():
    p = standard_figure(x_axis_type="datetime")
    x, y, c = series("2024-03-01", 24 * 2 * 20)
    insert_line_plot_with_segmented_coloring(p, x, y, c)
    # Default: one browser-side marker annotation, "//" on the axis.
    (marker,) = dst_markers(p)
    assert (marker.kind, marker.time_zone, marker.marker_text) == (
        "axis",
        "Europe/Berlin",
        "//",
    )
    apply_local_time_axis(p, dst_markers="span", dst_marker_style={"line_color": "red"})
    (marker,) = dst_markers(p)  # replaced, not duplicated
    assert (marker.kind, marker.line_color) == ("span", "red")
    insert_line_plot_with_segmented_coloring(p, x, y, c)
    assert len(dst_markers(p)) == 1 and dst_markers(p)[0].line_color == "red"
    apply_local_time_axis(p, dst_markers=False)
    assert dst_markers(p) == []
    with pytest.raises(ValueError, match="dst_markers"):
        apply_local_time_axis(p, dst_markers="nope")


def test_dst_markers_on_all_figures_of_layout():
    layout = get_column_layout_with_shared_x(2)
    x, y, c = series("2024-10-20", 24 * 2 * 14)
    insert_line_plot_with_segmented_coloring(layout.children[0], x, y, c)
    assert [len(dst_markers(p)) for p in layout.children] == [1, 1]
    apply_local_time_axis(layout, dst_markers="both", time_zone="America/New_York")
    for p in layout.children:
        (marker,) = dst_markers(p)
        assert (marker.kind, marker.time_zone) == ("both", "America/New_York")


# --- standalone HTML ----------------------------------------------------------


def test_standalone_html_without_node(monkeypatch):
    def no_node(*args, **kwargs):
        raise AssertionError("node.js compilation was attempted")

    monkeypatch.setattr(bokeh.util.compiler, "nodejs_compile", no_node)
    layout = get_column_layout_with_shared_x(2, time_zone="Europe/Berlin")
    x, y, c = series("2024-03-01", 100)
    insert_line_plot_with_segmented_coloring(layout.children[0], x, y, c)
    layout.children[0].add_tools(
        HoverTool(tooltips=[("t", "@x{%F %H:%M}")], formatters={"@x": "datetime"})
    )
    apply_local_time_axis(layout)
    html = file_html(layout, CDN, "test")
    for name in (
        "LocalDatetimeTicker",
        "LocalDatetimeTickFormatter",
        "LocalDatetimeHoverFormatter",
        "LocalTimeDstMarkers",
    ):
        assert f'"name":"{name}"' in html.replace(" ", "")
    assert "cdn.bokeh.org" in html


def test_tick_formatter_is_bokehs_contextual_one():
    from bokeh.models.formatters import CONTEXTUAL_DATETIME_FORMATTER

    f = local_datetime_tick_formatter("Europe/Berlin")
    assert isinstance(f, LocalDatetimeTickFormatter)
    assert f.time_zone == "Europe/Berlin"
    ref = CONTEXTUAL_DATETIME_FORMATTER()
    for name in (
        "seconds",
        "milliseconds",
        "hours",
        "days",
        "context_which",
        "boundary_scaling",
    ):
        assert getattr(f, name) == getattr(ref, name)
    assert f.context.seconds == ref.context.seconds
    assert f.context.context.milliseconds == ref.context.context.milliseconds

    p = standard_figure(time_zone="Europe/Berlin")
    assert p.xaxis[0].formatter.context is not None


def test_segmented_datetime_plot_without_warnings():
    import warnings

    idx, values, _ = series("2024-03-30", 96)
    colors = (idx.hour >= 12).astype(int)
    p = standard_figure()
    with warnings.catch_warnings():
        warnings.simplefilter("error")
        renderers = insert_line_plot_with_segmented_coloring(p, idx, values, colors)
        file_html(p, CDN)
    x = renderers[0].data_source.data["x"]
    assert x.dtype.kind == "M" and np.isnat(x).any()  # naive UTC, NaT gaps
    first = pd.Timestamp(x[0]).tz_localize("UTC")
    assert first == idx[0]
    assert p.xaxis[0].ticker.time_zone == "Europe/Berlin"


def test_auto_label_keeps_a_label_set_later():
    idx, y, c = series("2024-01-01", 48)
    p = standard_figure()
    insert_line_plot_with_segmented_coloring(p, idx, y, c)
    assert p.xaxis[0].axis_label == "Time (Europe/Berlin)"
    p.xaxis.axis_label = "Zeit"
    insert_line_plot_with_segmented_coloring(p, idx, y, c)
    assert p.xaxis[0].axis_label == "Zeit"
    # A label still set by "auto" follows the time zone.
    q = standard_figure()
    insert_line_plot_with_segmented_coloring(q, idx, y, c)
    apply_local_time_axis(q, "UTC")
    assert q.xaxis[0].axis_label == "Time (UTC)"


def test_only_x_columns_decide_the_time_zone():
    idx, y, _ = series("2024-01-01", 48)
    p = standard_figure()
    source = ColumnDataSource(
        {"x": idx, "y": y, "created": idx.tz_convert("America/New_York")}
    )
    p.line("x", "y", source=source)
    assert apply_local_time_axis(p) == "Europe/Berlin"
    # Glyphs with other x properties count too.
    q = standard_figure()
    q.quad(left=idx[:-1], right=idx[1:], top=y[1:], bottom=0)
    assert apply_local_time_axis(q) == "Europe/Berlin"


def test_figures_with_different_time_zones_are_not_merged_silently():
    from bokeh.layouts import column

    a = standard_figure(time_zone="Europe/Berlin")
    b = standard_figure(time_zone="America/New_York")
    with pytest.raises(ValueError, match="already show different time zones"):
        apply_local_time_axis(column(a, b))
    assert apply_local_time_axis(column(a, b), "UTC") == 0


def test_tz_aware_series_column():
    idx, y, _ = series("2024-01-01", 4)
    p = standard_figure()
    source = ColumnDataSource(data={"t": pd.Series(idx), "y": y})
    p.line("t", "y", source=source)
    assert apply_local_time_axis(p) == "Europe/Berlin"
    # Replaced by naive UTC (bokeh would warn per value), zone still known.
    t = source.data["t"]
    assert isinstance(t, np.ndarray) and t.dtype.kind == "M"
    assert (t == idx.tz_convert(None).to_numpy()).all()
    assert apply_local_time_axis(p) == "Europe/Berlin"
    file_html(p, CDN)  # no warnings (pytest runs with -W error)


def test_label_policy_set_once():
    from bokeh.models import AllLabels, NoOverlap

    p = standard_figure(time_zone="Europe/Berlin")
    assert isinstance(p.xaxis[0].major_label_policy, NoOverlap)
    p.xaxis[0].major_label_policy = AllLabels()
    apply_local_time_axis(p, "UTC")
    assert isinstance(p.xaxis[0].major_label_policy, AllLabels)


@pytest.mark.parametrize(
    "make",
    [
        lambda idx: [t.to_pydatetime() for t in idx],
        lambda idx: list(idx),  # pd.Timestamp objects
        lambda idx: pd.Series(list(idx), dtype=object),
        lambda idx: np.array([None, *idx.to_pydatetime()], dtype=object),
    ],
)
def test_aware_datetime_objects_raise(make):
    idx, y, _ = series("2024-03-31", 4)
    p = standard_figure()
    p.line(make(idx), y[:1].tolist() * len(make(idx)))
    with pytest.raises(ValueError, match="holds time-zone-aware datetime objects"):
        apply_local_time_axis(p)
    with pytest.raises(ValueError, match="holds time-zone-aware datetime objects"):
        apply_local_time_axis(p, "Europe/Berlin")


def test_aware_datetime_objects_in_multi_line_xs_raise():
    idx, y, _ = series("2024-03-31", 4)
    p = standard_figure()
    p.multi_line([list(idx.to_pydatetime())], [list(y)])
    with pytest.raises(ValueError, match="column 'xs'"):
        apply_local_time_axis(p, "Europe/Berlin")


def test_naive_datetime_objects_are_fine():
    p = standard_figure()
    p.line([dt.datetime(2024, 1, 1), dt.datetime(2024, 1, 2)], [1, 2])  # noqa: DTZ001 (naive is the point)
    assert apply_local_time_axis(p, "Europe/Berlin") == "Europe/Berlin"


def test_aware_x_range_raises():
    z = ZoneInfo("Europe/Berlin")
    with pytest.raises(ValueError, match="x_range.start is a time-zone-aware"):
        standard_figure(
            time_zone="Europe/Berlin",
            x_range=(dt.datetime(2024, 1, 1, tzinfo=z), dt.datetime(2024, 1, 2)),  # noqa: DTZ001
        )
    ok = standard_figure(
        time_zone="Europe/Berlin",
        x_range=(pd.Timestamp("2024-01-01", tz=z), pd.Timestamp("2024-01-02", tz=z)),
    )
    assert ok.x_range.start == pd.Timestamp("2024-01-01", tz=z)
    p = standard_figure(x_axis_type="datetime")
    p.x_range.bounds = (dt.datetime(2024, 1, 1), dt.datetime(2024, 1, 2, tzinfo=z))  # noqa: DTZ001
    with pytest.raises(ValueError, match="x_range.bounds"):
        apply_local_time_axis(p, "UTC")


def test_segmented_plot_takes_a_series():
    idx, y, c = series("2024-03-30", 10)
    for x in (pd.Series(idx), pd.Series(idx, index=range(5, 15))):
        p = standard_figure()
        renderers = insert_line_plot_with_segmented_coloring(p, x, y, c)
        assert p.xaxis[0].ticker.time_zone == "Europe/Berlin"
        first = renderers[0].data_source.data["x"][0]
        assert pd.Timestamp(first).tz_localize("UTC") == idx[0]
    p = standard_figure()
    insert_line_plot_with_segmented_coloring(p, pd.Series(np.arange(10.0)), y, c)
    assert not isinstance(p.xaxis[0].ticker, LocalDatetimeTicker)


@pytest.mark.parametrize(
    "model",
    [
        LocalDatetimeTicker,
        LocalDatetimeTickFormatter,
        LocalDatetimeHoverFormatter,
        LocalTimeDstMarkers,
    ],
)
def test_models_validate_time_zone(model):
    assert model(time_zone="Europe/Berlin").time_zone == "Europe/Berlin"
    assert model(time_zone=-19800).time_zone == -19800
    assert model().time_zone == "UTC"
    for bad in ("Foo/Bar", "+02:00", 86400, True):
        with pytest.raises(ValueError):
            model(time_zone=bad)


def test_tick_table_in_readme_matches_docstring():
    """The scheme table exists twice; keep both in sync."""
    import pathlib
    import re

    readme = (pathlib.Path(__file__).parents[1] / "README.md").read_text()
    readme_rows = [
        [c.strip() for c in line.strip("|").split("|")]
        for line in readme.splitlines()
        if line.startswith("| ") and "Visible range" not in line
    ]
    doc_rows = [
        re.split(r"\s{2,}", line.strip())
        for line in LocalDatetimeTicker.__doc__.splitlines()
        if re.match(r"\s+(<|>|\d)", line)
    ]
    assert readme_rows and readme_rows == doc_rows
