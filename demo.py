from bokeh.plotting import show, save
from bokeh.resources import CDN
from bokeh_customizations import (
    standard_figure,
    insert_line_plot_with_segmented_coloring,
    apply_click_policy_mute_others,
)
import numpy as np

# Create some dummy data
x = np.linspace(0, 10, 100)
y = np.sin(x)
color_indices = (x // 2).astype(int)

# Create a standard figure
p = standard_figure(title="New Bokeh Customizations Demo")

# Insert a segmented line plot
insert_line_plot_with_segmented_coloring(
    p, x, y, color_indices, legend_labels=np.arange(6).astype(str)
)  # , legend_label="Sin Wave")

# Add two other normal line to test "mute others"
p.line(x, np.cos(x), line_color="black", line_dash="dashed", legend_label="Cos Wave")
p.line(
    x,
    np.cos(x) / 2,
    line_color="green",
    line_dash="dashed",
    legend_label="Cos Wave halfed",
)

# Apply mute others policy
apply_click_policy_mute_others(p)

# In a real environment, you would call show(p)
# show(p)
save(p, "test.html", resources=CDN, title="bokeh_customizations demo")
print("Plot created successfully with KeyboardShortcutsTool.")


# --- Local time axis ---
import pandas as pd
from bokeh.models import HoverTool
from bokeh_customizations import (
    standard_figure,
    insert_line_plot_with_segmented_coloring,
    local_datetime_hover_formatter,
)

# Half-hourly data in local time across both DST changes of 2024
# (2024-03-31: 02:00 -> 03:00, 2024-10-27: 03:00 -> 02:00).
tz = "Europe/Berlin"
idx = pd.date_range("2024-03-01", "2024-11-15", freq="30min", tz=tz)
hour = idx.hour + idx.minute / 60
values = np.sin((hour - 9) / 24 * 2 * np.pi) + 0.1 * idx.dayofweek
weekend = (idx.dayofweek >= 5).astype(int)

p_local = standard_figure(
    title="Local time axis: shift + mouse wheel to zoom from months down to minutes",
    time_zone=tz,  # optional here, the tz-aware DatetimeIndex would set it too
    x_range=(pd.Timestamp("2024-03-15", tz=tz), pd.Timestamp("2024-04-15", tz=tz)),
    height=350,
)
insert_line_plot_with_segmented_coloring(
    p_local, idx, values, weekend, legend_labels=["weekday", "weekend"]
)
# Hover tools added afterwards need the local-time formatter explicitly
# (or call apply_local_time_axis(p_local) again).
p_local.add_tools(
    HoverTool(
        tooltips=[("time", "@x{%a %F %H:%M}"), ("value", "@y{0.00}")],
        formatters={"@x": local_datetime_hover_formatter(tz)},
    )
)

save(p_local, "local_time.html", resources=CDN, title="Local time axis demo")
print("Local time plot saved to local_time.html.")
