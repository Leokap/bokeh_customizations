import functools
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from bokeh.core.properties import (
    Bool,
    Color,
    Either,
    Enum,
    Include,
    Int,
    Nullable,
    Override,
    String,
)
from bokeh.core.property_mixins import ScalarLineProps, ScalarTextProps
from bokeh.models import (
    ActionTool,
    Annotation,
    ContinuousTicker,
    CustomJSHover,
    DatetimeTickFormatter,
)
from bokeh.util.compiler import JavaScript, TypeScript

# Paths to the implementation files
_module_dir = Path(__file__).parent
_js_dir = _module_dir / "js"


def load_js_implementation(js_filename: str) -> JavaScript | TypeScript:
    """
    Loads a pre-compiled JavaScript implementation from the js directory.
    If the .js file is missing, it falls back to the .ts source.

    Args:
        js_filename: The filename of the JavaScript implementation to load.

    Returns:
        A JavaScript or TypeScript object containing the implementation code.

    Raises:
        FileNotFoundError: If neither the .js file nor the .ts source file exists.
    """
    js_path = _js_dir / js_filename
    if js_path.exists():
        with open(js_path, "r") as f:
            # We return a JavaScript object so our hook in __init__.py can catch it
            return JavaScript(f.read(), file=str(js_path))

    # Fallback to .ts for development if Node is available
    ts_path = (
        _module_dir.parent.parent / "ts" / "src" / js_filename.replace(".js", ".ts")
    )
    if ts_path.exists():
        with open(ts_path, "r") as f:
            # We return a TypeScript object. Our hook will ignore this,
            # so Bokeh will attempt to compile it using Node.js.
            return TypeScript(f.read(), file=str(ts_path))

    raise FileNotFoundError(f"Neither {js_path} nor {ts_path} found.")


SHORTCUTS_DESCRIPTION = """
Press shift to zoom via scroll wheel.
Doing so over one axis, scrolls just that axis.

Keyboard Shortcuts:
- H: Reset the plot to its original view (Home).
- Z: Undo the last action.
- Y: Redo the last undone action.
- O: Activate box zoom tool for zooming into specific areas.
- P: Activate pan tool to move the plot.
- V: Toggle visibility of hover tooltips.
- Esc: Release focus from the plot to re-enable JupyterLab shortcuts.
"""


class KeyboardShortcutsTool(ActionTool):
    """
    A Bokeh tool that enables keyboard shortcuts and displays a help dialog.
    """

    __implementation__ = load_js_implementation("keyboard_shortcuts.js")

    description: Override[str] = Override(default=SHORTCUTS_DESCRIPTION)
    icon: Override[str] = Override(
        default="data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIyNCIgaGVpZ2h0PSIyNCIgdmlld0JveD0iMCAwIDI0IDI0IiBmaWxsPSJub25lIiBzdHJva2U9ImN1cnJlbnRDb2xvciIgc3Ryb2tlLXdpZHRoPSIyIiBzdHJva2UtbGluZWNhcD0icm91bmQiIHN0cm9rZS1saW5lam9pbj0icm91bmQiIGNsYXNzPSJmZWF0aGVyIGZlYXRoZXItaGVscC1jaXJjbGUiPjxjaXJjbGUgY3g9IjEyIiBjeT0iMTIiIHI9IjEwIj48L2NpcmNsZT48cGF0aCBkPSJNOS4wOSA5YTMgMyAwIDAgMSA1LjgzIDFjMCAyLTMgMy0zIDMiPjwvcGF0aD48bGluZSB4MT0iMTIiIHkxPSIxNyIgeDI9IjEyLjAxIiB5Mj0iMTciPjwvbGluZT48L3N2Zz4="
    )


# All four local-time models share one implementation file (about 34 kB,
# unminified). Bokeh embeds it once per model class used in a document.
_LOCAL_TIME_JS = "local_time.js"

_TIME_ZONE_HELP = """
An IANA time zone name (e.g. ``"Europe/Berlin"``), resolved in the browser
with ``Intl``, or a fixed offset in seconds east of UTC (e.g. ``7200``).
Use :func:`bokeh_customizations.normalize_time_zone` to convert other inputs.
"""


@functools.cache
def _is_zone_name(name: str) -> bool:
    try:
        ZoneInfo(name)
    except (ZoneInfoNotFoundError, ValueError, TypeError):
        return False
    return True


class _TimeZone(Either):
    """
    ``Either(String, Int)`` accepting only what the browser side can use:
    IANA names known to ``zoneinfo`` and offsets in seconds within ±24 h.
    Unknown names would otherwise only log an error in the browser and fall
    back to UTC.
    """

    def __init__(self) -> None:
        super().__init__(String, Int, default="UTC", help=_TIME_ZONE_HELP)

    def validate(self, value: Any, detail: bool = True) -> None:
        super().validate(value, detail)
        if isinstance(value, bool):
            raise ValueError("A bool is not a time zone.")  # noqa: TRY004 (bokeh expects ValueError)
        if isinstance(value, int):
            if not -24 * 3600 < value < 24 * 3600:
                raise ValueError(f"UTC offset of {value} s is not within ±24 h.")
        elif not _is_zone_name(value):
            raise ValueError(
                f"{value!r} is not an IANA time zone name. Pass offsets in seconds "
                "(e.g. 7200), or use bokeh_customizations.normalize_time_zone() "
                "for inputs like '+02:00' or tzinfo objects."
            )


class LocalDatetimeTicker(ContinuousTicker):
    """
    Datetime ticker with ticks at local wall-clock times of ``time_zone``.

    The data stays in UTC. The scheme is chosen like bokeh's ``DatetimeTicker``
    (a ``CompositeTicker`` aiming for ``desired_num_ticks`` major ticks, 6 by
    default), from these schemes (ranges for 6 ticks, all times local)::

        Visible range        Major ticks                                        Minor ticks
        -------------------- -------------------------------------------------- -----------
        < 3 s                bokeh's sub-second steps (1, 2, 5 × 10ⁿ ms)        3–5 subdivisions, e.g. 25 ms for 100 ms
        3 s – 3 h            bokeh's 1, 2, 5, 10, 15, 20, 30 s / min            e.g. 250 ms for 1 s, 5 s for 20 s, 15 s for 1 min
        3 – 12 h             every 1 h or 2 h                                   15 min / 30 min
        12 h – 1 day         every 3 h (local 00, 03, …)                        every hour
        1 – 2 days           every 6 h                                          every hour
        2 – 4 days           every 12 h                                         every 3 h
        4 – 9 days           every midnight                                     every 6 h
        9 – 28 days          Saturday and Monday 00:00                          every midnight
        4 – 8 weeks          Monday 00:00                                       every midnight
        8 weeks – 4 months   every second Monday 00:00                          Saturday and Monday 00:00
        4 – 8 months         every month start                                  Monday 00:00
        8 – 16 months        every second month start                           every second Monday 00:00
        16 – 29 months       every fourth month start                           every month start
        29 – 48 months       every sixth month start                            every month start
        > 4 years            bokeh's years (Jan 1 every 1, 2, 5, 10, … years)   3 / 6 / 12 / 24 / 60 months for 1 / 2 / 5 / 10 / 20 years

    A local time skipped in spring gets no tick, a repeated one in autumn a
    tick at both instants. Except for the start of a day in schemes of a day
    or longer: a skipped midnight (clocks jump from 00:00 to 01:00) gets its
    tick at the change, a repeated one only the first.
    """

    __implementation__ = load_js_implementation(_LOCAL_TIME_JS)

    time_zone = _TimeZone()
    num_minor_ticks: Override[int] = Override(default=0)


class LocalDatetimeTickFormatter(DatetimeTickFormatter):
    """
    bokeh's ``DatetimeTickFormatter`` (same formats and options), rendering
    the labels in the local wall-clock time of ``time_zone``.

    Like bokeh's ``DatetimeAxis``, ``apply_local_time_axis`` uses it configured
    as ``CONTEXTUAL_DATETIME_FORMATTER`` (see
    :func:`bokeh_customizations.local_datetime_tick_formatter`). The ``context``
    formatters get wall-clock ticks: plain ``DatetimeTickFormatter`` contexts
    work as they are, nested ``LocalDatetimeTickFormatter`` contexts use the
    outermost ``time_zone``.
    """

    __implementation__ = load_js_implementation(_LOCAL_TIME_JS)

    time_zone = _TimeZone()


class LocalDatetimeHoverFormatter(CustomJSHover):
    """
    Hover formatter for datetime fields in local time. Use it in place of
    ``"datetime"`` in ``HoverTool.formatters``. Supports bokeh's format codes
    (https://docs.bokeh.org/en/latest/docs/reference/models/formatters.html#bokeh.models.DatetimeTickFormatter),
    applied to the local time; ``%z`` gives the UTC offset, ``%Z`` the
    browser's short zone name ("CET" for Berlin, but "GMT-5" for New York),
    ``%s`` the seconds since 1970 (UTC).

    It subclasses ``CustomJSHover`` because bokeh calls ``format()`` on such
    formatters; the inherited ``code`` and ``args`` are not used.
    """

    __implementation__ = load_js_implementation(_LOCAL_TIME_JS)

    time_zone = _TimeZone()
    show_offset = Bool(
        default=True,
        help='Append the UTC offset, e.g. " (UTC+02:00)", to every value.',
    )


class LocalTimeDstMarkers(Annotation):
    """
    Marks the DST changes of ``time_zone`` within the visible x range. They
    are computed in the browser, so zooming out or panning shows the changes
    beyond the data too. ``apply_local_time_axis`` adds one per figure.
    """

    __implementation__ = load_js_implementation(_LOCAL_TIME_JS)

    time_zone = _TimeZone()
    kind = Enum(
        "axis",
        "span",
        "both",
        default="axis",
        help="""
        "axis" draws ``marker_text`` on the bottom edge of the plot frame,
        where an x axis below the plot has its line; "span" a vertical line
        (``line_*`` properties); "both" both.
        """,
    )
    marker_text = String(default="//", help="Text drawn on the axis line.")
    marker_background_color = Nullable(
        Color,
        default=None,
        help="""
        Background behind ``marker_text``, interrupting the axis line. None:
        the plot's ``background_fill_color`` (as currently shown, e.g. from a
        theme).
        """,
    )
    max_markers = Int(
        default=50,
        help="No markers are drawn when more than this many changes are visible.",
    )
    line_props = Include(ScalarLineProps, help="The {prop} values for the spans.")
    text_props = Include(
        ScalarTextProps, help="The {prop} values for the axis markers."
    )
    line_color: Override[str] = Override(default="#8a8a8a")
    line_dash: Override[str] = Override(default="dashed")
    line_alpha: Override[float] = Override(default=0.8)
    text_color: Override[str] = Override(default="#555555")
    text_font_size: Override[str] = Override(default="16px")
    text_font_style: Override[str] = Override(default="bold")
