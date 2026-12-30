import { button, div } from "./dom.js";

type Point = { x: number; y: number };
export type TreePosition = { percent: number; offset?: Point };

const min = 25;
const max = 200;
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

export function zoomAt(offset: Point, anchor: Point, percent: number, change: number) {
  const next = clamp(percent + change, min, max);
  const ratio = next / percent;
  return {
    percent: next,
    x: anchor.x + (offset.x - anchor.x) * ratio,
    y: anchor.y + (offset.y - anchor.y) * ratio,
  };
}

// Keep at least half of the smaller span in view. Extra space on either
// side lets a small tree move too, without making its nodes unreachable.
export function panAxis(offset: number, content: number, viewport: number) {
  const visible = Math.min(content, viewport) / 2;
  const start = Math.round(clamp(offset, visible - content, viewport - visible));
  const inset = Math.max(0, start);
  const scroll = Math.max(0, -start);
  return {
    inset,
    scroll,
    extent: Math.max(content + inset, viewport + scroll),
  };
}

export function treeViewport(canvas: HTMLElement, position: TreePosition) {
  const stage = div("tree-stage", canvas);
  const frame = div("tree-frame", stage);
  frame.setAttribute("role", "region");
  frame.setAttribute("aria-label", "Profile inheritance");
  frame.tabIndex = 0;
  const out = button("−", () => zoom(-10), "", "Zoom out");
  const reset = button("", home, "tree-percent", "Reset zoom and position");
  const plus = button("+", () => zoom(10), "", "Zoom in");
  const controls = div("tree-zoom", out, reset, plus);
  controls.setAttribute("role", "group");
  controls.setAttribute("aria-label", "Tree zoom");

  function updateControls() {
    reset.textContent = position.percent + "%";
    reset.setAttribute("aria-label", reset.title + " · " + reset.textContent);
    out.disabled = position.percent === min;
    plus.disabled = position.percent === max;
  }
  updateControls();

  function offset() {
    const outer = frame.getBoundingClientRect();
    const inner = canvas.getBoundingClientRect();
    return {
      x: inner.left - outer.left - frame.clientLeft,
      y: inner.top - outer.top - frame.clientTop,
    };
  }

  // The stage owns the scrollable bounds. The canvas keeps its layout
  // dimensions so zoom never reflows labels or moves the ports on a card.
  function move({ x, y }: Point) {
    const scale = position.percent / 100;
    const left = panAxis(x, canvas.offsetWidth * scale, frame.clientWidth);
    const top = panAxis(y, canvas.offsetHeight * scale, frame.clientHeight);
    stage.style.width = left.extent + "px";
    stage.style.height = top.extent + "px";
    canvas.style.translate = `${left.inset}px ${top.inset}px`;
    canvas.style.scale = String(scale);
    frame.scrollTo(left.scroll, top.scroll);
  }

  function layout(saved?: Point) {
    // Let native scrollbars settle at the unscaled size before measuring
    // the viewport. Their gutters may change when zoom crosses 100%.
    stage.style.width = stage.style.height = "";
    canvas.style.minWidth = frame.style.height = "";
    const width = frame.clientWidth;
    const height = canvas.offsetHeight + frame.offsetHeight - frame.clientHeight;
    canvas.style.minWidth = width + "px";
    frame.style.height = height + "px";
    if (saved) return move(saved);
    const current = canvas.querySelector<HTMLElement>("[aria-current]");
    const center = current
      ? (current.getBoundingClientRect().top - canvas.getBoundingClientRect().top) /
          (Number(canvas.style.scale) || 1) +
        current.offsetHeight / 2
      : 0;
    move({
      x: (frame.clientWidth - canvas.offsetWidth) / 2,
      y: Math.min(
        0,
        Math.max(frame.clientHeight - canvas.offsetHeight, frame.clientHeight / 2 - center),
      ),
    });
  }

  function home() {
    position.percent = 100;
    updateControls();
    layout();
  }

  function zoom(change: number, anchor = { x: frame.clientWidth / 2, y: frame.clientHeight / 2 }) {
    const next = zoomAt(offset(), anchor, position.percent, change);
    if (next.percent === position.percent) return;
    position.percent = next.percent;
    updateControls();
    move(next);
  }

  frame.addEventListener(
    "wheel",
    (event) => {
      if (!event.ctrlKey || !event.deltaY) return;
      event.preventDefault();
      const rect = frame.getBoundingClientRect();
      const step =
        event.deltaMode === WheelEvent.DOM_DELTA_PIXEL
          ? clamp(Math.round(Math.abs(event.deltaY) / 10), 1, 10)
          : 10;
      zoom(-Math.sign(event.deltaY) * step, {
        x: event.clientX - rect.left - frame.clientLeft,
        y: event.clientY - rect.top - frame.clientTop,
      });
    },
    { passive: false },
  );

  let drag: (Point & { pointer: number }) | undefined;
  stage.onpointerdown = (event) => {
    if (
      event.button !== 0 ||
      !event.isPrimary ||
      event.pointerType === "touch" ||
      (event.target instanceof Element && event.target.closest("button"))
    )
      return;
    event.preventDefault();
    const origin = offset();
    drag = { x: event.clientX - origin.x, y: event.clientY - origin.y, pointer: event.pointerId };
    frame.setPointerCapture(event.pointerId);
    frame.classList.add("dragging");
    frame.focus({ preventScroll: true });
  };
  frame.onpointermove = (event) => {
    if (drag?.pointer === event.pointerId)
      move({ x: event.clientX - drag.x, y: event.clientY - drag.y });
  };
  frame.onlostpointercapture = () => {
    drag = undefined;
    frame.classList.remove("dragging");
  };

  let ready = false;
  // Layout can change the frame's own size. Coalesce resize events and
  // perform that write outside the observer's delivery cycle.
  function measure() {
    if (!canvas.offsetWidth || !frame.clientWidth) return;
    layout(ready ? offset() : position.offset);
    ready = true;
  }
  let pending = requestAnimationFrame(measure);
  const observer = new ResizeObserver(() => {
    cancelAnimationFrame(pending);
    pending = requestAnimationFrame(measure);
  });
  observer.observe(canvas);
  observer.observe(frame, { box: "border-box" });
  return {
    frame,
    controls,
    disconnect() {
      if (ready) position.offset = offset();
      cancelAnimationFrame(pending);
      observer.disconnect();
    },
  };
}
