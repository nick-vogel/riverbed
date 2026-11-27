import * as React from "react"
import { Slot } from "@radix-ui/react-slot"
import { cva, type VariantProps } from "class-variance-authority"
import { PanelLeft } from "lucide-react"

import { useIsMobile } from "@/hooks/use-mobile"
import { useShortcutsSuppressed } from "@/hooks/use-shortcut-suppression"
import { cn } from "@/utilities/ui"
import { Button } from "@/components/ui/button"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  type SheetContainment,
} from "@/components/ui/sheet"
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip"

const SIDEBAR_COOKIE_NAME = "sidebar_state"
const SIDEBAR_COOKIE_MAX_AGE = 60 * 60 * 24 * 7
const SIDEBAR_WIDTH = "16rem"
const SIDEBAR_WIDTH_ICON = "3rem"
const SIDEBAR_KEYBOARD_SHORTCUT = "b"

/**
 * Where focus goes after a SELECTION-driven close, resolved at focus time.
 *
 * ⚠ A FUNCTION AND NOT AN ELEMENT, AND THAT IS THE WHOLE POINT OF THE TYPE.
 * Two things about the caller force it. First, the region focus is meant to
 * land in may not exist when the selection is made: picking a different main
 * pane switches the view and closes the drawer in the same handler, so the new
 * region mounts during that render and an element captured at click time would
 * be `null`. Second, this file is a generic primitive with consumers that are
 * not the reader, so it must not learn how any of them names its regions. A
 * resolver answers both: the consumer keeps its own names, and the answer is
 * computed inside `onCloseAutoFocus`, after React has flushed the view switch.
 *
 * `null` or `undefined` back means the region is not there, which is a real
 * outcome and not a bug. `Sidebar`'s close chain has a defined next step for
 * it, because a missed `.focus()` is silent: it throws nothing, logs nothing,
 * and leaves focus on `<body>`.
 */
type SelectionFocusResolver = () => HTMLElement | null | undefined

type SidebarContextProps = {
  state: "expanded" | "collapsed"
  open: boolean
  setOpen: (open: boolean) => void
  openMobile: boolean
  setOpenMobile: (open: boolean) => void
  isMobile: boolean
  toggleSidebar: () => void
  /**
   * Close the mobile drawer BECAUSE something in it was selected, and say where
   * focus goes once it is gone.
   *
   * Use this instead of `setOpenMobile(false)` from any affordance that scopes
   * the surface behind the drawer, and only from those. An Escape, a scrim tap
   * or a widen past `md` is not a selection and must keep going through the
   * ordinary close, which restores focus to whatever opened the drawer.
   *
   * Doing nothing is a valid outcome: above `md`, and when the drawer is
   * already closed, this is a no-op and the resolver is never stored. See its
   * definition in `SidebarProvider` for why storing it anyway is the leak that
   * turns a later Escape into a selection.
   */
  closeMobileForSelection: (resolveFocusTarget: SelectionFocusResolver) => void
  /**
   * Take the pending selection resolver and clear it, in one call.
   *
   * ⚠ THERE IS NO WAY TO READ IT WITHOUT CLEARING IT, deliberately. A resolver
   * left in place outlives the close that set it, and the next Escape then
   * lands focus in the content instead of back on the opener. Making the read
   * destructive is what stops that being something a caller has to remember.
   */
  consumeSelectionFocus: () => SelectionFocusResolver | null
  /**
   * This provider's own wrapper element.
   *
   * It is on the context because the mobile drawer's focus restore lives in
   * `Sidebar`, a different component, and that restore has to scope its
   * `[data-sidebar="trigger"]` lookup to THIS shell. The md-widen effect in
   * `SidebarProvider` records why a document-wide query is the wrong tool: it
   * takes the first trigger anywhere in the page, so a second mounted provider
   * sends focus to the wrong shell. The drawer's chain reuses that finding
   * rather than re-deriving it, and reusing it means reusing the ref.
   */
  wrapperRef: React.RefObject<HTMLDivElement | null>
}

const SidebarContext = React.createContext<SidebarContextProps | null>(null)

function useSidebar() {
  const context = React.useContext(SidebarContext)
  if (!context) {
    throw new Error("useSidebar must be used within a SidebarProvider.")
  }

  return context
}

const SidebarProvider = React.forwardRef<
  HTMLDivElement,
  React.ComponentProps<"div"> & {
    defaultOpen?: boolean
    open?: boolean
    onOpenChange?: (open: boolean) => void
  }
>(
  (
    {
      defaultOpen = true,
      open: openProp,
      onOpenChange: setOpenProp,
      className,
      style,
      children,
      ...props
    },
    ref
  ) => {
    const isMobile = useIsMobile()
    // `false` on `/reader`, structurally: nothing provides this context there.
    // See the hook's own file for why it is a context and not a prop.
    const suppressed = useShortcutsSuppressed()
    const [openMobile, setOpenMobile] = React.useState(false)

    // This provider's own wrapper, so the focus restores can scope their lookup
    // to this shell instead of the whole document. Two of them read it now: the
    // md-widen effect below, and the mobile drawer's close chain in `Sidebar`,
    // which reaches it through the context. Merged with the forwarded ref rather
    // than replacing it, so callers still get their node.
    const wrapperRef = React.useRef<HTMLDivElement>(null)
    // The pending focus-restore frame, so it can be cancelled on UNMOUNT without
    // being cancelled by the ordinary state change that scheduled it.
    const restoreFrame = React.useRef<number | null>(null)
    // The resolver for the close that is currently in flight, or `null` when
    // the next close is not a selection. `null` is the state every Escape, every
    // scrim tap and every md-widen close has to see, so the value is written in
    // exactly one place and read in exactly one place, both below.
    const selectionFocusRef = React.useRef<SelectionFocusResolver | null>(null)
    const setWrapperRef = React.useCallback(
      (node: HTMLDivElement | null) => {
        wrapperRef.current = node
        if (typeof ref === "function") ref(node)
        else if (ref) ref.current = node
      },
      [ref]
    )

    // This is the internal state of the sidebar.
    // We use openProp and setOpenProp for control from outside the component.
    const [_open, _setOpen] = React.useState(defaultOpen)
    const open = openProp ?? _open
    const setOpen = React.useCallback(
      (value: boolean | ((value: boolean) => boolean)) => {
        const openState = typeof value === "function" ? value(open) : value
        if (setOpenProp) {
          setOpenProp(openState)
        } else {
          _setOpen(openState)
          // ⚠ THE COOKIE PERSISTS THE UNCONTROLLED DEFAULT ONLY, and it moved
          // in here on 2026-08-10 rather than becoming a capability.
          //
          // Upstream wrote it unconditionally, so a CONTROLLED provider wrote it
          // too. `ReaderShell` is the only `SidebarProvider` call site in this
          // repo and it always passes `open` and `onOpenChange`, so both `/demo`
          // and `/reader` were writing a cookie that **nothing in `src/` or
          // `scripts/` ever reads** — no SSR read, no middleware, no gate.
          // `/reader` keeps its own sidebar state in the
          // `riverbed-sidebar-collapsed` localStorage key instead.
          //
          // `/demo` must write no cookie of its own (AC 16), and a controlled
          // consumer by definition owns its own persistence. A capability member
          // was the alternative and was rejected: more machinery, plus a row in
          // the `Required<>` defaults table, for a value nothing consumes.
          document.cookie = `${SIDEBAR_COOKIE_NAME}=${openState}; path=/; max-age=${SIDEBAR_COOKIE_MAX_AGE}`
        }
      },
      [setOpenProp, open]
    )

    // THE SELECTION CLOSE. Everything that separates it from an ordinary close
    // is in these two callbacks, so no consumer has to hold the rule in its
    // head.
    const closeMobileForSelection = React.useCallback(
      (resolveFocusTarget: SelectionFocusResolver) => {
        // ⚠ THE RESOLVER IS STORED ONLY WHEN A CLOSE IS ACTUALLY COMING, and
        // this guard is the reason the marker cannot go stale.
        //
        // Above `md` no drawer is mounted, so `onCloseAutoFocus` never fires and
        // nothing would ever consume a resolver written here. It would sit in
        // the ref until the reader narrowed the window, opened the drawer and
        // pressed Escape, and that Escape would then behave like a selection:
        // focus into the content instead of back onto the opener. The same
        // applies to a drawer that is already shut. Both cases are a no-op
        // instead, which is also the desktop behaviour the caller wants (a
        // selection above `md` changes nothing about sidebar visibility), so no
        // call site needs a breakpoint test of its own.
        if (!isMobile || !openMobile) return
        selectionFocusRef.current = resolveFocusTarget
        setOpenMobile(false)
      },
      [isMobile, openMobile]
    )

    // Read and clear in one breath, the same shape `Sidebar` uses for its
    // captured opener, and for the same reason: a value that can be read
    // without being cleared eventually is.
    const consumeSelectionFocus = React.useCallback(() => {
      const resolveFocusTarget = selectionFocusRef.current
      selectionFocusRef.current = null
      return resolveFocusTarget
    }, [])

    // Helper to toggle the sidebar.
    const toggleSidebar = React.useCallback(() => {
      return isMobile
        ? setOpenMobile((open) => !open)
        : setOpen((open) => !open)
    }, [isMobile, setOpen, setOpenMobile])

    // CLOSE THE MOBILE SHEET WHEN THE VIEWPORT REACHES `md`, and put focus back.
    //
    // `MarketingLayout` has the same effect for the same reason, and this file
    // lacked it: widening the window past `md` unmounted the Sheet with
    // `openMobile` still true, so focus dropped to `<body>` (the next Tab
    // restarting from the top of the document) and narrowing again re-opened the
    // drawer unbidden, because the stale `true` was never cleared.
    //
    // Keyed on `isMobile` rather than on its own media query: that hook IS the
    // breakpoint (see `lib/breakpoint`), and a second query here is exactly the
    // duplication that split the JS from the CSS in the first place.
    React.useEffect(() => {
      if (isMobile || !openMobile) return
      // Always clear the flag, whatever happens to focus: a stale `true` is what
      // made the drawer re-open unbidden on the way back down.
      setOpenMobile(false)
      // Next frame, once the close has painted. The trigger survives the
      // breakpoint (it sits in the main toolbar, not behind a `md:` class), so
      // unlike the marketing drawer there is no hidden-trigger fallback needed.
      //
      // Scoped to THIS provider's wrapper, not `document`: a document-wide query
      // takes the first trigger anywhere, so a second mounted provider would send
      // focus to the wrong shell.
      //
      // CANCELLED ON UNMOUNT ONLY, via the ref above — deliberately NOT from this
      // effect's own cleanup, which is the obvious version and is self-defeating.
      // `setOpenMobile(false)` on the line above changes `openMobile`, which is in
      // this effect's dependency array, so the effect re-runs and its cleanup
      // fires FIRST — cancelling the very frame it just scheduled. Written that
      // way it failed three runs out of three, with focus left on `<body>`: the
      // exact bug the restore exists to prevent, reintroduced by its own guard.
      // The hazard actually worth guarding is focusing into a torn-down tree,
      // and unmount is the only time that happens.
      restoreFrame.current = requestAnimationFrame(() => {
        restoreFrame.current = null
        // THIS RUNS FIRST, AND `onCloseAutoFocus` RUNS AFTER IT. Read the two
        // as an ORDERING, not as a conditional fallback.
        //
        // On every md-widen close this frame fires, finds focus on `<body>`
        // (the drawer that held it has just unmounted) and focuses the trigger.
        // Radix's focus scope then dispatches its unmount autofocus event from
        // inside a `setTimeout(0)`, which is later, and the drawer's
        // `onCloseAutoFocus` in `Sidebar` moves focus on to the element that
        // opened the drawer. That is why the opener wins the md-widen path even
        // though this frame ran and did something.
        //
        // The `!== document.body` test below is therefore NOT a check for
        // "something already restored focus". At this earlier moment nothing
        // has, so the new handler can never be what satisfies it. What the
        // frame buys, now that the handler exists, is the removal of the
        // `<body>` transient across that `setTimeout(0)` gap.
        //
        // ⚠ THE `Sheet` ABOVE STILL HAS NO `DialogTrigger`, AND ADDING ONE
        // WOULD NOT CLOSE THE GAP. Radix's own close handler focuses
        // `triggerRef.current`, which is null here, and a `DialogTrigger` would
        // only make it the trigger, which is the behaviour the opener restore
        // replaces. See `gate-sidebar.mjs`, the md-crossing block, for the
        // assertion that pins the trigger as the fallback when there is no
        // usable opener.
        const focused = document.activeElement
        if (focused && focused !== document.body) return
        const trigger = wrapperRef.current?.querySelector<HTMLElement>('[data-sidebar="trigger"]')
        if (trigger && trigger.offsetParent !== null) trigger.focus()
      })
    }, [isMobile, openMobile])

    // Unmount-only cleanup for the focus restore above. See the note there for
    // why this cannot live in that effect's own cleanup.
    React.useEffect(
      () => () => {
        if (restoreFrame.current !== null) cancelAnimationFrame(restoreFrame.current)
      },
      []
    )

    // Adds a keyboard shortcut to toggle the sidebar.
    React.useEffect(() => {
      const handleKeyDown = (event: KeyboardEvent) => {
        // ⚠ THIS IS THE ONLY ROUTE TO THE TWO-DRAWER STATE, which is why the
        // suppression is here rather than only in the route's own handler
        // (AC 20). The listener is on `window`, so it fires straight through
        // the site drawer's scrim: every POINTER path to a second drawer is
        // already blocked by modality, and this one is not. Left unsuppressed,
        // `Cmd/Ctrl+B` behind an open site drawer opens the frame's drawer
        // underneath it, which is the state the modality decision says cannot
        // happen.
        //
        // The route's `j`/`k`/`o`/`m`/`s` handler cannot cover this: it returns
        // early on `metaKey || ctrlKey` BEFORE any of its branches, so it never
        // sees this chord at all. Two listeners, two files, one signal.
        if (suppressed) return
        if (
          event.key === SIDEBAR_KEYBOARD_SHORTCUT &&
          (event.metaKey || event.ctrlKey)
        ) {
          event.preventDefault()
          toggleSidebar()
        }
      }

      window.addEventListener("keydown", handleKeyDown)
      return () => window.removeEventListener("keydown", handleKeyDown)
    }, [toggleSidebar, suppressed])

    // We add a state so that we can do data-state="expanded" or "collapsed".
    // This makes it easier to style the sidebar with Tailwind classes.
    const state = open ? "expanded" : "collapsed"

    const contextValue = React.useMemo<SidebarContextProps>(
      () => ({
        state,
        open,
        setOpen,
        isMobile,
        openMobile,
        setOpenMobile,
        toggleSidebar,
        closeMobileForSelection,
        consumeSelectionFocus,
        wrapperRef,
      }),
      [
        state,
        open,
        setOpen,
        isMobile,
        openMobile,
        setOpenMobile,
        toggleSidebar,
        closeMobileForSelection,
        consumeSelectionFocus,
      ]
    )

    return (
      <SidebarContext.Provider value={contextValue}>
        <TooltipProvider delayDuration={0}>
          <div
            // `gate-chrome.mjs` measures this element's top edge to prove the
            // passkey banner pushes the shell down and releases it on dismiss.
            // The testid is that gate's contract; the class names are not.
            data-testid="sidebar-wrapper"
            style={
              {
                "--sidebar-width": SIDEBAR_WIDTH,
                "--sidebar-width-icon": SIDEBAR_WIDTH_ICON,
                ...style,
              } as React.CSSProperties
            }
            className={cn(
              "group/sidebar-wrapper flex min-h-svh w-full has-[[data-variant=inset]]:bg-sidebar",
              className
            )}
            ref={setWrapperRef}
            {...props}
          >
            {children}
          </div>
        </TooltipProvider>
      </SidebarContext.Provider>
    )
  }
)
SidebarProvider.displayName = "SidebarProvider"

/**
 * The desktop rail's position and height, as one whole class string per branch.
 *
 * ⚠ THE HEIGHT TOKEN IS HALF THE JOB, and swapping only the position leaves the
 * rail viewport-tall inside a 520px frame. `h-svh` is the small viewport height
 * whatever the rail is positioned against, so `absolute` alone moves the box's
 * origin and not its size. Named pairs rather than a conditional `cn` for the
 * usual Tailwind v4 reason: the scanner reads source text, so both spellings
 * have to appear here in full.
 */
const SIDEBAR_RAIL_FRAME_CLASS: Record<SheetContainment, string> = {
  viewport: "fixed h-svh",
  framed: "absolute h-full",
}

/**
 * Whether `element.focus()` on this node would actually move focus.
 *
 * ⚠ THIS IS THE TEST THE DRAWER'S CLOSE CHAIN SHARES BETWEEN ITS TWO LINKS, and
 * it is load-bearing on both. `HTMLElement.focus()` on a `display: none` node is
 * a silent no-op: nothing throws, nothing logs, and focus stays wherever it was,
 * which after a drawer unmounts is `<body>`. So an untested candidate does not
 * fail loudly, it fails as the exact `<body>` drop the chain exists to close.
 *
 * `offsetParent !== null` is the same measurement the md-widen frame in
 * `SidebarProvider` applies inline to the trigger, and it is reused here rather
 * than replaced because it rejects three things at once: a detached node, a node
 * inside a `display: none` subtree, and `document.body` itself. That last one is
 * why the captured opener is put through this and not through a bare
 * `isConnected` check. `document.body` is always connected, so an
 * `isConnected`-only test would treat "the page had no focused element" as a
 * real opener and restore focus to `<body>` deliberately.
 *
 * A `position: fixed` candidate also reports a null `offsetParent` and so falls
 * through to the next link. That is accepted: the next link is the sidebar
 * trigger, which is a reachable control, not a dead end.
 */
function isFocusRestorable(element: Element | null | undefined): element is HTMLElement {
  if (!(element instanceof HTMLElement)) return false
  if (!element.isConnected) return false
  return element.offsetParent !== null
}

const Sidebar = React.forwardRef<
  HTMLDivElement,
  React.ComponentProps<"div"> & {
    side?: "left" | "right"
    variant?: "sidebar" | "floating" | "inset"
    collapsible?: "offcanvas" | "icon" | "none"
    /**
     * The element the MOBILE drawer portals into.
     *
     * Three states, and the difference between two of them is load-bearing.
     * `undefined` is upstream: no container is managed, so Radix uses
     * `document.body`. An element portals there. **`null` means a container was
     * asked for and has not resolved, and the drawer then does not render at
     * all** — passing the null on would hand Radix its `document.body` fallback,
     * which is the escape the caller was preventing.
     */
    container?: HTMLElement | null
    /** Applies to BOTH branches: the mobile drawer and the desktop rail. */
    containment?: SheetContainment
  }
>(
  (
    {
      side = "left",
      variant = "sidebar",
      collapsible = "offcanvas",
      className,
      children,
      container,
      containment = "viewport",
      ...props
    },
    ref
  ) => {
    const { isMobile, state, openMobile, setOpenMobile, wrapperRef, consumeSelectionFocus } =
      useSidebar()

    // The element that held focus at the instant the drawer opened, so a close
    // that was not a selection can put focus back where the reader left it.
    //
    // A ref and not state: nothing renders off it, and writing state from an
    // autofocus handler would re-render the drawer mid open transition.
    const openerRef = React.useRef<HTMLElement | null>(null)

    if (collapsible === "none") {
      return (
        <div
          className={cn(
            "flex h-full w-64 flex-col bg-sidebar text-sidebar-foreground",
            className
          )}
          ref={ref}
          {...props}
        >
          {children}
        </div>
      )
    }

    if (isMobile) {
      // The defined null behaviour, stated in `ReaderLayoutCapability`'s
      // `portalContainer` docblock: while the requested container is
      // unresolved the drawer does not render, rather than falling back to
      // `document.body` and escaping the frame it was meant to stay inside.
      if (container === null) return null
      return (
        <Sheet open={openMobile} onOpenChange={setOpenMobile} {...props}>
          <SheetContent
            data-sidebar="sidebar"
            data-mobile="true"
            className="w-72 bg-sidebar p-0 text-sidebar-foreground [&>button]:hidden"
            side={side}
            container={container}
            containment={containment}
            // CAPTURE THE OPENER HERE, NOT IN AN EFFECT. Radix's `FocusScope`
            // reads `document.activeElement` on mount and dispatches this event
            // BEFORE it moves focus into the drawer, so this handler is the last
            // moment the pre-open element is still current. A child effect is
            // too late: child effects run before the parent's, and the focus
            // scope has already pulled focus in by the time any of them observe
            // it.
            //
            // ⚠ THIS HANDLER MUST NOT CALL `preventDefault()`. `FocusScope`
            // skips its own `focusFirst` over the drawer's tabbable candidates
            // when this event is default-prevented, so preventing it would leave
            // focus outside an open modal drawer and silently regress the
            // pointer path. Capture, and nothing else.
            //
            // `document.body` is stored as no opener at all, via the shared
            // visibility test. See `isFocusRestorable` for why that is the same
            // rejection applied again on the way out.
            onOpenAutoFocus={() => {
              const active = document.activeElement
              openerRef.current = isFocusRestorable(active) ? active : null
            }}
            // THE CLOSE, AND THERE ARE TWO KINDS OF IT. Radix's default here
            // focuses `triggerRef.current`, which is null because this `Sheet`
            // is rendered with no `DialogTrigger`, so focus lands on `<body>`
            // either way. Suppressing it and walking a fixed chain is what
            // replaces that.
            //
            // A NON-SELECTION close is Escape, a scrim tap, or the viewport
            // crossing `md`. Nothing behind the drawer changed, so focus goes
            // back where the reader left it.
            //
            // A SELECTION close is a feed, a folder, or a different main pane.
            // The surface behind the drawer is now showing something else, so
            // focus goes INTO it, and the next Tab and the next screen-reader
            // swipe start in the content the reader asked for. Only
            // `closeMobileForSelection` produces this, and its own comment
            // covers why a selection above `md` produces nothing at all.
            //
            // The chain:
            //
            //  1a. on a selection close, the region the selection scoped;
            //  1b. otherwise the captured opener, when it is still connected
            //      and visible;
            //  2.  otherwise this shell's sidebar trigger;
            //  3.  otherwise nothing, leaving the suppressed default to stand.
            //
            // ⚠ 1a AND 1b ARE EXCLUSIVE, and that is the point of the branch
            // rather than a fallthrough. One close must reach one destination.
            // A selection that also restored the opener would move focus twice
            // and announce the wrong one, and a selection whose region has gone
            // missing must not quietly turn back into an opener restore either:
            // it drops to link 2, the trigger, which is a reachable control
            // outside the content and cannot be mistaken for "take me there".
            //
            // ⚠ LINK 2 IS THE TRIGGER AND DELIBERATELY NOT ANYTHING INSIDE THE
            // DRAWER'S OWN CONTENTS. A non-selection close must not behave like
            // a selection close: landing focus on a nav item would announce
            // "take me there" on an Escape, a scrim tap or a widen, which is the
            // one separation this restore exists to hold.
            //
            // Link 2 is scoped through `wrapperRef`, this provider's wrapper,
            // and not through `document`. That is settled precedent from the
            // md-widen effect in `SidebarProvider`, whose comment records the
            // reason: a document-wide query takes the first trigger anywhere in
            // the page, so a second mounted provider sends focus to the wrong
            // shell.
            onCloseAutoFocus={(event) => {
              event.preventDefault()

              // Both markers are consumed, not kept, and both are consumed on
              // EVERY close whichever branch wins. `onOpenAutoFocus` does not
              // fire when focus was already inside the container at mount, so a
              // stale opener could otherwise outlive the open that captured it;
              // a resolver left behind would turn the next Escape into a
              // selection. Reading them both up here is what makes "cleared"
              // unconditional.
              const opener = openerRef.current
              openerRef.current = null
              const resolveSelectionFocus = consumeSelectionFocus()

              if (resolveSelectionFocus) {
                // Resolved HERE and not at the moment of the click, because
                // this is the first point at which the region exists. Radix
                // dispatches this event from a `setTimeout(0)` at unmount,
                // which is after React has flushed the state the same handler
                // set, so a main pane that switched views has already mounted
                // its new region. See `SelectionFocusResolver`.
                const region = resolveSelectionFocus()
                if (isFocusRestorable(region)) {
                  region.focus()
                  return
                }
                // The region is genuinely absent, which the reader can reach:
                // scoping to a folder whose feeds are all read shows a detail
                // pane instead of the reading list. Fall to link 2 rather than
                // to the opener, per the exclusivity note above.
              } else if (isFocusRestorable(opener)) {
                opener.focus()
                return
              }

              const trigger = wrapperRef.current?.querySelector<HTMLElement>('[data-sidebar="trigger"]')
              if (isFocusRestorable(trigger)) trigger.focus()
            }}
          >
            <SheetHeader className="sr-only">
              <SheetTitle>Sidebar</SheetTitle>
              <SheetDescription>Displays the mobile sidebar.</SheetDescription>
            </SheetHeader>
            <div className="flex h-full w-full flex-col">{children}</div>
          </SheetContent>
        </Sheet>
      )
    }

    return (
      <div
        ref={ref}
        className="group peer hidden text-sidebar-foreground md:block"
        data-state={state}
        data-collapsible={state === "collapsed" ? collapsible : ""}
        data-variant={variant}
        data-side={side}
      >
        {/* This is what handles the sidebar gap on desktop.
            NOTE: uses concrete `w-64`/`w-12` (matching SIDEBAR_WIDTH=16rem /
            SIDEBAR_WIDTH_ICON=3rem exactly), not the upstream shadcn
            registry's `w-[--sidebar-width]` bracket-CSS-var arbitrary value —
            that syntax silently fails to generate a rule in this project's
            Tailwind v4 setup (confirmed via computed-style: resolves to 0px),
            collapsing the sidebar to zero width. `bg-sidebar` and other
            standard utilities from this same file compile fine, so the gap is
            specific to the bare-custom-property bracket shorthand, not file
            scanning in general. */}
        <div
          className={cn(
            "relative w-64 bg-transparent transition-[width] duration-200 ease-linear",
            "group-data-[collapsible=offcanvas]:w-0",
            "group-data-[side=right]:rotate-180",
            "group-data-[collapsible=icon]:w-12"
          )}
        />
        <div
          className={cn(
            SIDEBAR_RAIL_FRAME_CLASS[containment],
            "inset-y-0 z-10 hidden w-64 transition-[left,right,width] duration-200 ease-linear md:flex",
            side === "left"
              ? "left-0 group-data-[collapsible=offcanvas]:-left-64"
              : "right-0 group-data-[collapsible=offcanvas]:-right-64",
            // Adjust the padding for floating and inset variants.
            variant === "floating" || variant === "inset"
              ? "p-2 group-data-[collapsible=icon]:w-14"
              : "group-data-[collapsible=icon]:w-12 group-data-[side=left]:border-r group-data-[side=right]:border-l",
            className
          )}
          {...props}
        >
          <div
            data-sidebar="sidebar"
            className="flex h-full w-full flex-col bg-sidebar group-data-[variant=floating]:rounded-lg group-data-[variant=floating]:border group-data-[variant=floating]:border-sidebar-border group-data-[variant=floating]:shadow"
          >
            {children}
          </div>
        </div>
      </div>
    )
  }
)
Sidebar.displayName = "Sidebar"

const SidebarTrigger = React.forwardRef<
  React.ElementRef<typeof Button>,
  React.ComponentProps<typeof Button>
>(({ className, onClick, ...props }, ref) => {
  const { toggleSidebar, isMobile, openMobile } = useSidebar()

  // ON MOBILE THIS CONTROL IS A DISCLOSURE, NOT A TOGGLE BUTTON. Callers pass
  // `aria-pressed` describing the DESKTOP collapse state, but on the mobile
  // branch `toggleSidebar` only touches `openMobile` and never the collapse
  // state — so the drawer opened and the control still read "not pressed".
  //
  // WHAT THIS ACTUALLY FIXES, stated narrowly. An earlier version of this
  // comment claimed it announces the state change on open, and that is not true:
  // while the drawer is open Radix's modal Dialog calls `hideOthers`, which puts
  // `aria-hidden="true"` on everything outside the portal, including the toolbar
  // holding this trigger. So `aria-expanded="true"` is never exposed. What is
  // genuinely fixed is the CLOSED state, and the removal of a `aria-pressed`
  // that actively contradicted it. (APG also discourages `aria-expanded` on a
  // control opening a modal dialog, which is the deeper issue: the Sheet has no
  // `DialogTrigger`, so it gets neither that wiring nor `aria-controls`.)
  //
  // Spread AFTER `props` so it wins over the caller's desktop-shaped value.
  // Typed, because a JSX spread is checked for assignability but NOT for excess
  // properties — `aria-expandd` would compile clean and only the gate would
  // catch it.
  const mobileState: React.ComponentProps<typeof Button> = isMobile
    ? { 'aria-expanded': openMobile, 'aria-pressed': undefined }
    : {}

  return (
    <Button
      ref={ref}
      data-sidebar="trigger"
      variant="ghost"
      size="icon"
      className={cn("h-7 w-7", className)}
      onClick={(event) => {
        onClick?.(event)
        toggleSidebar()
      }}
      {...props}
      {...mobileState}
    >
      <PanelLeft />
      <span className="sr-only">Toggle Sidebar</span>
    </Button>
  )
})
SidebarTrigger.displayName = "SidebarTrigger"

const SidebarRail = React.forwardRef<
  HTMLButtonElement,
  React.ComponentProps<"button">
>(({ className, ...props }, ref) => {
  const { toggleSidebar } = useSidebar()

  return (
    <button
      ref={ref}
      data-sidebar="rail"
      aria-label="Toggle Sidebar"
      tabIndex={-1}
      onClick={toggleSidebar}
      title="Toggle Sidebar"
      className={cn(
        "absolute inset-y-0 z-20 hidden w-4 -translate-x-1/2 transition-all ease-linear after:absolute after:inset-y-0 after:left-1/2 after:w-[2px] hover:after:bg-sidebar-border group-data-[side=left]:-right-4 group-data-[side=right]:left-0 sm:flex",
        "[[data-side=left]_&]:cursor-w-resize [[data-side=right]_&]:cursor-e-resize",
        "[[data-side=left][data-state=collapsed]_&]:cursor-e-resize [[data-side=right][data-state=collapsed]_&]:cursor-w-resize",
        "group-data-[collapsible=offcanvas]:translate-x-0 group-data-[collapsible=offcanvas]:after:left-full group-data-[collapsible=offcanvas]:hover:bg-sidebar",
        "[[data-side=left][data-collapsible=offcanvas]_&]:-right-2",
        "[[data-side=right][data-collapsible=offcanvas]_&]:-left-2",
        className
      )}
      {...props}
    />
  )
})
SidebarRail.displayName = "SidebarRail"

/**
 * ⚠ `as` EXISTS BECAUSE THIS HARD-CODED `<main>` DEFEATED A CAPABILITY.
 *
 * `ReaderShell` renders its own landmark element inside this one, and honours
 * `capabilities.layout.landmark` there. While this component was always a
 * `<main>`, that produced two wrong DOM shapes at once:
 *
 *  * `/reader` asks for `main`, so the page carried TWO nested `<main>`
 *    elements. Exactly one is permitted, and the inner one is the labelled,
 *    correctly-scoped one.
 *  * `/demo` asks for a named `region` precisely so the page has no second
 *    `main` beside `MarketingLayout`'s — and got a `<main>` here anyway, which
 *    made the capability a no-op through its wrapper.
 *
 * The default stays `"main"` so every other consumer is untouched. `ReaderShell`
 * passes `"div"` and lets its own landmark carry the semantics, which changes a
 * tag name and nothing else: the element, its classes and its children are
 * identical, so there is no layout delta to regress.
 */
const SidebarInset = React.forwardRef<
  HTMLDivElement,
  React.ComponentProps<"main"> & { as?: React.ElementType }
>(({ className, as: Component = "main", ...props }, ref) => {
  return (
    <Component
      ref={ref}
      className={cn(
        "relative flex w-full flex-1 flex-col bg-background",
        "md:peer-data-[variant=inset]:m-2 md:peer-data-[state=collapsed]:peer-data-[variant=inset]:ml-2 md:peer-data-[variant=inset]:ml-0 md:peer-data-[variant=inset]:rounded-xl md:peer-data-[variant=inset]:shadow",
        className
      )}
      {...props}
    />
  )
})
SidebarInset.displayName = "SidebarInset"

const SidebarHeader = React.forwardRef<
  HTMLDivElement,
  React.ComponentProps<"div">
>(({ className, ...props }, ref) => {
  return (
    <div
      ref={ref}
      data-sidebar="header"
      className={cn("flex flex-col gap-2 p-2", className)}
      {...props}
    />
  )
})
SidebarHeader.displayName = "SidebarHeader"

const SidebarFooter = React.forwardRef<
  HTMLDivElement,
  React.ComponentProps<"div">
>(({ className, ...props }, ref) => {
  return (
    <div
      ref={ref}
      data-sidebar="footer"
      className={cn("flex flex-col gap-2 p-2", className)}
      {...props}
    />
  )
})
SidebarFooter.displayName = "SidebarFooter"

const SidebarContent = React.forwardRef<
  HTMLDivElement,
  React.ComponentProps<"div">
>(({ className, ...props }, ref) => {
  return (
    <div
      ref={ref}
      data-sidebar="content"
      className={cn(
        "flex min-h-0 flex-1 flex-col gap-2 overflow-auto group-data-[collapsible=icon]:overflow-hidden",
        className
      )}
      {...props}
    />
  )
})
SidebarContent.displayName = "SidebarContent"

const SidebarGroup = React.forwardRef<
  HTMLDivElement,
  React.ComponentProps<"div">
>(({ className, ...props }, ref) => {
  return (
    <div
      ref={ref}
      data-sidebar="group"
      className={cn("relative flex w-full min-w-0 flex-col p-2", className)}
      {...props}
    />
  )
})
SidebarGroup.displayName = "SidebarGroup"

const SidebarMenu = React.forwardRef<
  HTMLUListElement,
  React.ComponentProps<"ul">
>(({ className, ...props }, ref) => (
  <ul
    ref={ref}
    data-sidebar="menu"
    // m-0 p-0 list-none: this project doesn't import tailwindcss/preflight
    // (a deliberate choice — its reset is scoped to [data-frontend] and
    // doesn't zero ul/ol margin+padding), so a bare <ul> keeps the browser's
    // default ~40px padding-inline-start. That silently pushed every sidebar
    // row ~32px right of the rail in collapsed icon mode, clipping them
    // almost entirely out of view.
    className={cn("m-0 flex w-full min-w-0 list-none flex-col gap-1 p-0", className)}
    {...props}
  />
))
SidebarMenu.displayName = "SidebarMenu"

const SidebarMenuItem = React.forwardRef<
  HTMLLIElement,
  React.ComponentProps<"li">
>(({ className, ...props }, ref) => (
  <li
    ref={ref}
    data-sidebar="menu-item"
    className={cn("group/menu-item relative", className)}
    {...props}
  />
))
SidebarMenuItem.displayName = "SidebarMenuItem"

const sidebarMenuButtonVariants = cva(
  "peer/menu-button flex w-full items-center gap-2 overflow-hidden rounded-md p-2 text-left text-sm outline-none ring-sidebar-ring transition-[width,height,padding] hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-2 active:bg-sidebar-accent active:text-sidebar-accent-foreground disabled:pointer-events-none disabled:opacity-50 group-has-[[data-sidebar=menu-action]]/menu-item:pr-8 aria-disabled:pointer-events-none aria-disabled:opacity-50 data-[active=true]:bg-sidebar-accent data-[active=true]:font-medium data-[active=true]:text-sidebar-accent-foreground data-[state=open]:hover:bg-sidebar-accent data-[state=open]:hover:text-sidebar-accent-foreground group-data-[collapsible=icon]:!size-8 group-data-[collapsible=icon]:!p-2 [&>span:last-child]:truncate [&>svg]:size-4 [&>svg]:shrink-0",
  {
    variants: {
      variant: {
        default: "hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
        outline:
          "bg-background shadow-[0_0_0_1px_hsl(var(--sidebar-border))] hover:bg-sidebar-accent hover:text-sidebar-accent-foreground hover:shadow-[0_0_0_1px_hsl(var(--sidebar-accent))]",
      },
      size: {
        default: "h-8 text-sm",
        sm: "h-7 text-xs",
        lg: "h-12 text-sm group-data-[collapsible=icon]:!p-0",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

const SidebarMenuButton = React.forwardRef<
  HTMLButtonElement,
  React.ComponentProps<"button"> & {
    asChild?: boolean
    isActive?: boolean
    tooltip?: string | React.ComponentProps<typeof TooltipContent>
  } & VariantProps<typeof sidebarMenuButtonVariants>
>(
  (
    {
      asChild = false,
      isActive = false,
      variant = "default",
      size = "default",
      tooltip,
      className,
      ...props
    },
    ref
  ) => {
    const Comp = asChild ? Slot : "button"
    const { isMobile, state } = useSidebar()

    const button = (
      <Comp
        ref={ref}
        data-sidebar="menu-button"
        data-size={size}
        data-active={isActive}
        className={cn(sidebarMenuButtonVariants({ variant, size }), className)}
        {...props}
      />
    )

    if (!tooltip) {
      return button
    }

    if (typeof tooltip === "string") {
      tooltip = {
        children: tooltip,
      }
    }

    // ⚠ NOT MOUNTED WHEN IT WOULD BE HIDDEN, RATHER THAN MOUNTED AND HIDDEN, and
    // the difference is not cosmetic (AC 20(c), found at step 5, 2026-08-11).
    //
    // Upstream passes `hidden={state !== "collapsed" || isMobile}` to
    // `TooltipContent`. `hidden` suppresses the VISUALS only. The content still
    // mounts whenever the tooltip opens, and `TooltipContent` renders a Radix
    // `DismissableLayer`, which registers an `Escape` handler for the HIGHEST
    // layer. So at phone width, where every one of these is `hidden`, opening
    // the sidebar drawer put focus on a menu button, opened its invisible
    // tooltip, and made that tooltip the highest layer. The first `Escape` then
    // dismissed an element nobody could see and the drawer stayed open; a second
    // `Escape` closed the drawer. AC 20(c) requires `Escape` to close the
    // frame's surface and nothing else.
    //
    // ⚠ THE `Tooltip` AND `TooltipTrigger` STAY. Dropping them too would take
    // `TooltipTrigger`'s own attributes off the button, which is a DOM change on
    // `/reader` for no gain. Only the content element goes, which is the only
    // part that was ever a layer.
    const tooltipHidden = state !== "collapsed" || isMobile

    return (
      <Tooltip>
        <TooltipTrigger asChild>{button}</TooltipTrigger>
        {!tooltipHidden && <TooltipContent side="right" align="center" {...tooltip} />}
      </Tooltip>
    )
  }
)
SidebarMenuButton.displayName = "SidebarMenuButton"

const SidebarMenuBadge = React.forwardRef<
  HTMLDivElement,
  React.ComponentProps<"div">
>(({ className, ...props }, ref) => (
  <div
    ref={ref}
    data-sidebar="menu-badge"
    className={cn(
      "pointer-events-none absolute right-1 flex h-5 min-w-5 select-none items-center justify-center rounded-md px-1 text-xs font-medium tabular-nums text-sidebar-foreground",
      "peer-hover/menu-button:text-sidebar-accent-foreground peer-data-[active=true]/menu-button:text-sidebar-accent-foreground",
      "peer-data-[size=sm]/menu-button:top-1",
      "peer-data-[size=default]/menu-button:top-1.5",
      "peer-data-[size=lg]/menu-button:top-2.5",
      "group-data-[collapsible=icon]:hidden",
      className
    )}
    {...props}
  />
))
SidebarMenuBadge.displayName = "SidebarMenuBadge"

const SidebarMenuSub = React.forwardRef<
  HTMLUListElement,
  React.ComponentProps<"ul">
>(({ className, ...props }, ref) => (
  <ul
    ref={ref}
    data-sidebar="menu-sub"
    className={cn(
      // m-0 list-none: same missing-preflight reason as SidebarMenu above —
      // this project doesn't reset ul margin/list-style globally.
      // ml-3.5 + pl-2.5 (LEFT only, not the upstream registry's symmetric
      // mx-3.5/px-2.5): any right-side margin OR padding here pulls the
      // nested row's right edge in from the parent row's right edge, so a
      // per-feed unread count and its parent folder's count land in
      // different columns even with identical `right-*` offsets on the
      // count itself — left-only spacing keeps both edges aligned so counts
      // sit in the same column regardless of nesting depth.
      // border color: sidebar-foreground/25, not sidebar-border — the border
      // token sits ~one step off the sidebar bg in both themes, so the nesting
      // guide line didn't register; the foreground at low opacity gives it
      // enough contrast to tie a folder to its nested feed rows (Nick's call,
      // Step 4 open question).
      "m-0 flex min-w-0 translate-x-px list-none flex-col gap-1 border-l border-sidebar-foreground/25 pl-2.5 py-0.5",
      "ml-3.5 group-data-[collapsible=icon]:hidden",
      className
    )}
    {...props}
  />
))
SidebarMenuSub.displayName = "SidebarMenuSub"

const SidebarMenuSubItem = React.forwardRef<
  HTMLLIElement,
  React.ComponentProps<"li">
>(({ ...props }, ref) => <li ref={ref} {...props} />)
SidebarMenuSubItem.displayName = "SidebarMenuSubItem"

const SidebarMenuSubButton = React.forwardRef<
  HTMLAnchorElement,
  React.ComponentProps<"a"> & {
    asChild?: boolean
    size?: "sm" | "md"
    isActive?: boolean
  }
>(({ asChild = false, size = "md", isActive, className, ...props }, ref) => {
  const Comp = asChild ? Slot : "a"

  return (
    <Comp
      ref={ref}
      data-sidebar="menu-sub-button"
      data-size={size}
      data-active={isActive}
      className={cn(
        "flex h-7 min-w-0 -translate-x-px items-center gap-2 overflow-hidden rounded-md px-2 text-sidebar-foreground outline-none ring-sidebar-ring hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-2 active:bg-sidebar-accent active:text-sidebar-accent-foreground disabled:pointer-events-none disabled:opacity-50 aria-disabled:pointer-events-none aria-disabled:opacity-50 [&>span:last-child]:truncate [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-sidebar-accent-foreground",
        "data-[active=true]:bg-sidebar-accent data-[active=true]:text-sidebar-accent-foreground",
        size === "sm" && "text-xs",
        size === "md" && "text-sm",
        "group-data-[collapsible=icon]:hidden",
        className
      )}
      {...props}
    />
  )
})
SidebarMenuSubButton.displayName = "SidebarMenuSubButton"

export {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  SidebarProvider,
  SidebarRail,
  SidebarTrigger,
  useSidebar,
}
