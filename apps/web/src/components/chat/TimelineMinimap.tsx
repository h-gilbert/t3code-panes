import { useStableCallback } from "../../hooks/useStableCallback";
import { observeResize } from "~/lib/observeResize";
import { resolveTimelineMinimapPreview, type TimelineMinimapItem } from "./timelineMinimapItems";
import { useImperativeHandle, useRef, useState, type MouseEvent, type Ref } from "react";
import { createPortal } from "react-dom";
import { T, useGT } from "gt-react";
import { ChevronDownIcon, ChevronUpIcon } from "lucide-react";
import { Button } from "../ui/button";
import {
  resolveTimelineMinimapHeightStyle,
  resolveTimelineMinimapInteractiveWidth,
  resolveTimelineMinimapContentHeight,
  resolveTimelineMinimapIndexFromPointer,
  resolveTimelineMinimapNavigationInteractive,
  resolveTimelineMinimapTopPercent,
  TIMELINE_MINIMAP_MIN_ITEMS,
} from "./MessagesTimeline.logic";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { cn } from "~/lib/utils";

function timelineMinimapEventTargetsPreview(target: EventTarget): boolean {
  return target instanceof Element && target.closest("[data-minimap-preview]") !== null;
}

// A release outside the window can skip `mouseup`, so the next button-free
// `mousemove` also counts.
function onMouseButtonsReleased(target: HTMLElement, onRelease: () => void): () => void {
  const view = target.ownerDocument.defaultView ?? window;
  const check = (event: globalThis.MouseEvent) => {
    if (event.buttons !== 0) return;
    stop();
    onRelease();
  };
  const stop = () => {
    view.removeEventListener("mouseup", check);
    view.removeEventListener("mousemove", check);
  };
  view.addEventListener("mouseup", check);
  view.addEventListener("mousemove", check);
  return stop;
}

export function TimelineMinimap({
  compact = false,
  ref,
  scrollNode,
  hasPersistentGutter,
  hitStrip: { left: hitStripLeft, width: hitStripWidth },
  items,
  stripMap,
  onSelect,
}: {
  compact?: boolean;
  scrollNode: HTMLElement;
  hasPersistentGutter: boolean;
  hitStrip: { left: number; width: number };
  ref: Ref<{
    setCurrentIndex(index: number | null): void;
    setAtEnd(atEnd: boolean): void;
    step(direction: "previous" | "next"): boolean;
  }>;
  items: ReadonlyArray<TimelineMinimapItem>;
  stripMap: Map<string, HTMLSpanElement>;
  onSelect: (item: TimelineMinimapItem) => void;
}) {
  const gt = useGT();
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(Infinity);
  const measureViewport = useStableCallback((viewport: HTMLDivElement | null) => {
    scrollRef.current = viewport;
    if (!viewport) return;
    const measure = () => setViewportHeight(viewport.clientHeight);
    measure();
    return observeResize(viewport, measure);
  });
  const contentHeight = resolveTimelineMinimapContentHeight(items.length);
  const railOverflows = contentHeight + 8 > viewportHeight;
  // Owned here, not by the timeline, so scroll and streaming re-render only the minimap.
  const [currentIndex, setCurrentIndex] = useState<number | null>(null);
  const [atEnd, setAtEnd] = useState(false);

  const pressedOnStripRef = useRef(false);
  const [passThrough, setPassThrough] = useState(false);

  const resolvedActiveIndex =
    activeIndex !== null && activeIndex < items.length ? activeIndex : null;
  const activeItem = resolveTimelineMinimapPreview(
    resolvedActiveIndex === null ? null : (items[resolvedActiveIndex] ?? null),
  );
  const navigationInteractive =
    resolveTimelineMinimapNavigationInteractive(hitStripWidth) && !passThrough;
  const activeTopPercent =
    resolvedActiveIndex === null
      ? 0
      : resolveTimelineMinimapTopPercent(resolvedActiveIndex, items.length);
  const activeTop = 4 + (activeTopPercent / 100) * contentHeight - scrollTop;
  const previewVisible = activeTop >= 0 && activeTop <= viewportHeight;
  const activeTooltipTranslate =
    activeTop < 64 ? "0%" : activeTop > viewportHeight - 64 ? "-100%" : "-50%";
  const resolvedCurrentIndex =
    currentIndex !== null && currentIndex >= 0 && currentIndex < items.length ? currentIndex : null;
  const previousItem =
    resolvedCurrentIndex === null ? null : (items[resolvedCurrentIndex - 1] ?? null);
  const nextItem =
    resolvedCurrentIndex === null || atEnd ? null : (items[resolvedCurrentIndex + 1] ?? null);
  useImperativeHandle(ref, () => ({
    setCurrentIndex,
    setAtEnd,
    step: (direction) => {
      const item = direction === "previous" ? previousItem : nextItem;
      if (item) onSelect(item);
      return item !== null;
    },
  }));

  const resolveActiveIndexFromPointer = (event: MouseEvent<HTMLElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return resolveTimelineMinimapIndexFromPointer({
      itemCount: items.length,
      railTop: rect.top,
      railHeight: rect.height,
      pointerY: event.clientY,
    });
  };

  const updateActiveIndexFromPointer = (event: MouseEvent<HTMLElement>) => {
    const nextIndex = resolveActiveIndexFromPointer(event);
    setActiveIndex(nextIndex);
  };

  const revealIndex = useStableCallback((index: number) => {
    const viewport = scrollRef.current;
    if (!viewport) return;
    const top = 4 + (resolveTimelineMinimapTopPercent(index, items.length) / 100) * contentHeight;
    if (top < viewport.scrollTop + 4) viewport.scrollTop = Math.max(0, top - 4);
    else if (top > viewport.scrollTop + viewport.clientHeight - 4)
      viewport.scrollTop = top - viewport.clientHeight + 4;
  });

  const moveActiveIndex = useStableCallback((delta: number) => {
    const next = Math.max(0, Math.min(items.length - 1, (resolvedActiveIndex ?? 0) + delta));
    revealIndex(next);
    setActiveIndex(next);
  });

  if (items.length < TIMELINE_MINIMAP_MIN_ITEMS) {
    return null;
  }

  const minimap = (
    <div
      className={cn(
        "group/minimap pointer-events-none absolute bottom-0 h-[calc(100cqh+var(--chat-header-height,0px))]",
        compact ? "w-12" : "w-18",
        // Align to the viewport edge even when the scroller's lane insets differ.
        "left-[calc(50%-50cqw+(var(--chat-lane-inset-end,0px)-var(--chat-lane-inset-start,0px))/2)]",
        hasPersistentGutter
          ? "opacity-100"
          : "hidden opacity-0 transition-opacity duration-150 hover:opacity-100 focus-within:opacity-100 [@media(pointer:fine)]:block",
      )}
      data-testid="timeline-minimap"
      data-compact={compact ? "true" : "false"}
      data-persistent-gutter={hasPersistentGutter ? "true" : "false"}
    >
      <div className="relative h-full w-full select-none">
        <div
          className={cn(
            "absolute top-1/2 -translate-y-1/2 cursor-pointer bg-transparent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70",
            // Full timelines cap the strip to their natural gutter. Embedded
            // timelines reserve a compact gutter of their own.
            hitStripWidth > 0 && !passThrough ? "pointer-events-auto" : "pointer-events-none",
          )}
          onMouseLeave={() => setActiveIndex(null)}
          onMouseDown={(event) => {
            if (pressedOnStripRef.current) return;
            pressedOnStripRef.current = true;
            onMouseButtonsReleased(event.currentTarget, () => {
              pressedOnStripRef.current = false;
            });
          }}
          onMouseMove={(event) => {
            if (event.buttons === 0 || pressedOnStripRef.current || passThrough) return;
            setPassThrough(true);
            onMouseButtonsReleased(event.currentTarget, () => setPassThrough(false));
          }}
          style={{
            height: resolveTimelineMinimapHeightStyle(items.length),
            left: hitStripLeft,
            width: resolveTimelineMinimapInteractiveWidth(hitStripWidth, false),
          }}
        >
          <TimelineMinimapNavigationButton
            direction="previous"
            disabled={previousItem === null}
            interactive={navigationInteractive}
            onClick={() => {
              if (previousItem) onSelect(previousItem);
            }}
          />
          <div
            ref={measureViewport}
            className={cn(
              "scrollbar-none relative h-full w-full py-1",
              railOverflows ? "overflow-y-auto overscroll-y-contain" : "overflow-visible",
            )}
            data-minimap-scroll
            onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
          >
            <button
              style={{ height: contentHeight }}
              aria-label={gt`Jump to message: ${{ text: activeItem?.userText ?? gt`User message` }}`}
              className="relative block w-full shrink-0 cursor-pointer bg-transparent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70"
              onBlur={() => setActiveIndex(null)}
              onClick={(event) => {
                if (timelineMinimapEventTargetsPreview(event.target)) {
                  return;
                }
                const withoutPointer = event.detail === 0;
                const nextIndex = withoutPointer
                  ? (resolvedActiveIndex ?? resolvedCurrentIndex ?? 0)
                  : resolveActiveIndexFromPointer(event);
                const selectedItem = nextIndex === null ? null : (items[nextIndex] ?? null);
                if (selectedItem) {
                  onSelect(selectedItem);
                }
                if (!withoutPointer) event.currentTarget.blur();
              }}
              onFocus={() => {
                const next = resolvedActiveIndex ?? resolvedCurrentIndex ?? 0;
                revealIndex(next);
                setActiveIndex(next);
              }}
              onKeyDownCapture={(event) => {
                if (event.key !== "Escape" || activeItem === null || event.defaultPrevented) return;
                if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
                event.preventDefault();
                event.stopPropagation();
                setActiveIndex(null);
              }}
              onKeyDown={(event) => {
                if (event.key === "ArrowDown") {
                  event.preventDefault();
                  moveActiveIndex(1);
                } else if (event.key === "ArrowUp") {
                  event.preventDefault();
                  moveActiveIndex(-1);
                } else if (event.key === "Home") {
                  event.preventDefault();
                  revealIndex(0);
                  setActiveIndex(0);
                } else if (event.key === "End") {
                  event.preventDefault();
                  revealIndex(items.length - 1);
                  setActiveIndex(items.length - 1);
                }
              }}
              onMouseMove={updateActiveIndexFromPointer}
              onMouseDown={(event) => {
                if (timelineMinimapEventTargetsPreview(event.target)) {
                  return;
                }
                event.preventDefault();
              }}
              type="button"
            >
              {items.map((item, index) => {
                const top = `${resolveTimelineMinimapTopPercent(index, items.length)}%`;
                const activeDistance =
                  resolvedActiveIndex === null ? null : Math.abs(index - resolvedActiveIndex);
                return (
                  // Animate only transforms and opacity to avoid painting on every scroll.
                  <span
                    aria-hidden="true"
                    className={cn(
                      "group/strip pointer-events-none absolute left-0 h-0.5 w-6 origin-left -translate-y-1/2 rounded-full transition-transform duration-150",
                      activeDistance === 0 ? "bg-muted-foreground/75" : "bg-muted-foreground/35",
                      activeDistance === 0
                        ? "scale-x-100"
                        : activeDistance === 1
                          ? "scale-x-[0.667]"
                          : activeDistance === 2
                            ? "scale-x-[0.417]"
                            : "scale-x-[0.333]",
                    )}
                    data-in-view="false"
                    data-minimap-strip
                    key={item.id}
                    ref={(node) => {
                      if (node) {
                        stripMap.set(item.id, node);
                      } else {
                        stripMap.delete(item.id);
                      }
                    }}
                    style={{ top }}
                  >
                    <span className="absolute inset-0 rounded-full bg-foreground/90 opacity-0 transition-opacity duration-150 group-data-[in-view=true]/strip:opacity-100" />
                  </span>
                );
              })}
            </button>
          </div>
          <TimelineMinimapNavigationButton
            direction="next"
            disabled={nextItem === null}
            interactive={navigationInteractive}
            onClick={() => {
              if (nextItem) onSelect(nextItem);
            }}
          />
        </div>
      </div>
    </div>
  );
  return (
    <>
      {createPortal(
        <div className="pointer-events-none visible sticky bottom-0 z-40 h-0">{minimap}</div>,
        scrollNode,
      )}
      {activeItem && previewVisible ? (
        // Display-only: it overlaps the message column, and the strip keeps tracking beneath it.
        <div
          className={cn(
            "pointer-events-none absolute bottom-0 left-0 top-[calc(-1*var(--chat-header-height,0px))] z-40 select-none",
            !hasPersistentGutter && "transition-opacity duration-150 starting:opacity-0",
          )}
        >
          <div
            className="absolute top-1/2 -translate-y-1/2"
            style={{
              height: resolveTimelineMinimapHeightStyle(items.length),
              left: hitStripLeft,
            }}
          >
            <span
              className={cn("absolute", compact ? "left-7" : "left-8")}
              data-minimap-preview
              style={{
                top: activeTop,
                width: `calc(${resolveTimelineMinimapInteractiveWidth(hitStripWidth, true, compact)} - ${compact ? "1.75rem" : "2rem"})`,
                transform: `translateY(${activeTooltipTranslate})`,
              }}
            >
              <span className="dropdown-glass block rounded-xl p-3 text-left text-popover-foreground shadow-xl shadow-black/25">
                <span className="block max-w-full overflow-hidden text-ellipsis whitespace-nowrap text-sm font-medium leading-5">
                  {activeItem.userText ?? <T>User message</T>}
                </span>
                {activeItem.assistantText ? (
                  <span
                    className="mt-1 max-h-[3.75rem] overflow-hidden text-muted-foreground text-sm leading-5"
                    style={{
                      display: "-webkit-box",
                      WebkitBoxOrient: "vertical",
                      WebkitLineClamp: 3,
                    }}
                  >
                    {activeItem.assistantText}
                  </span>
                ) : null}
              </span>
            </span>
          </div>
        </div>
      ) : null}
    </>
  );
}

function TimelineMinimapNavigationButton({
  direction,
  disabled,
  interactive,
  onClick,
}: {
  direction: "previous" | "next";
  disabled: boolean;
  interactive: boolean;
  onClick: () => void;
}) {
  const gt = useGT();
  const previous = direction === "previous";
  const label = previous ? gt`Previous turn` : gt`Next turn`;
  const Icon = previous ? ChevronUpIcon : ChevronDownIcon;

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span
            className={cn(
              "absolute left-1 z-10 inline-flex -translate-x-1/2 opacity-0 transition-opacity duration-150 hover:opacity-100 focus-within:opacity-100",
              interactive ? "pointer-events-auto" : "pointer-events-none",
              previous ? "bottom-[calc(100%+6px)]" : "top-[calc(100%+6px)]",
            )}
          />
        }
      >
        <Button
          aria-label={label}
          disabled={disabled}
          onClick={onClick}
          size="icon-micro"
          type="button"
          variant="ghost-muted"
        >
          <Icon className="size-4 text-foreground/90" />
        </Button>
      </TooltipTrigger>
      <TooltipPopup side={previous ? "top" : "bottom"}>{label}</TooltipPopup>
    </Tooltip>
  );
}
