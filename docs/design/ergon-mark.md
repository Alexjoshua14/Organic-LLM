# Ergon mark

Use `ErgonMark` from `components/ergon/ErgonMark.tsx` alongside an Ergon label.
Arc draws a tilted lowercase e. Its open side leaves room for a single endpoint
even at the smallest task result size. The SVG inherits the surrounding ink and
is decorative. Keep action and status symbols distinct.

## Compare and promote

Open `/sandbox/prototypes/ergon-mark` to compare Arc, Fold, Rise and the original
checklist in both palettes. Check the 12, 14 and 16 pixel samples at normal zoom.
To promote a different option, change `DEFAULT_ERGON_MARK` in the shared component.
The lab highlights that choice and all production consumers inherit it.
