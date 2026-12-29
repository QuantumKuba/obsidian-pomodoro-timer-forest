/** When the wheel has moved nothing for this long, its next event starts a new gesture and may go another way. */
const PAUSE = 400
/** Events closer together than this are one flick: it changes one lane on a narrow board, and never goes another way. */
const FLICK = 120
/** A flick changes the lane after this many pixels: one slow notch is 4 on a Mac, a sideways swipe often starts with 1. */
const NUDGE = 3

/** What the wheel is doing: moving the lanes (x), or left to the browser (y) until it pauses. */
export interface WheelGesture {
    axis: 'x' | 'y' | null
    at: number
    /** When it last moved something. */
    moved: number
    /** Where the lanes are heading, which they may still be scrolling to. */
    goal: number
    rolled: number
    turned: boolean
}

export interface WheelInput {
    at: number
    deltaY: number
    deltaMode: number
    /** Sideways by itself, or held with a key that gives the wheel another meaning. */
    native: boolean
    /** Something under the pointer still scrolls up or down that way. */
    vertical: boolean
    left: number
    max: number
    page: number
    /** Where each lane starts, on a board that shows one lane at a time. */
    stops: number[] | null
}

/** Where one wheel event takes the lanes (null: nowhere), and whether the browser must leave it alone. */
export function wheelPan(last: WheelGesture | null, w: WheelInput): { gesture: WheelGesture; left: number | null; hold: boolean } {
    const flick = last && w.at - last.at <= FLICK ? last : null
    const going = flick ?? (last && w.at - last.moved <= PAUSE ? last : null)
    const from = going?.axis === 'x' ? going.goal : w.left
    const gesture: WheelGesture = { axis: going?.axis ?? null, at: w.at, moved: going?.moved ?? w.at, goal: from, rolled: flick?.rolled ?? 0, turned: flick?.turned ?? false }
    if (w.native || gesture.axis === 'y' || (!gesture.axis && w.vertical)) {
        return { gesture: { ...gesture, axis: 'y', moved: w.native || w.vertical ? w.at : gesture.moved }, left: null, hold: false }
    }

    const dy = w.deltaY * (w.deltaMode === 1 ? 16 : w.deltaMode === 2 ? w.page : 1)
    // At the end of the board a roll that moved the lanes still must not go on in the lane that is now under the pointer
    if ((dy > 0 ? w.max - from : from) < 1) return { gesture, left: null, hold: w.vertical }

    gesture.axis = 'x'
    gesture.moved = w.at
    gesture.rolled += dy
    if (!w.stops) gesture.goal = Math.max(0, Math.min(w.max, from + dy))
    else if (!gesture.turned && Math.abs(gesture.rolled) >= NUDGE) {
        const ahead = w.stops.filter((s) => (dy > 0 ? s > from + 1 : s < from - 1))
        gesture.goal = ahead.length ? (dy > 0 ? Math.min(...ahead) : Math.max(...ahead)) : from
        gesture.turned = true
    }
    return { gesture, left: gesture.goal === from ? null : gesture.goal, hold: true }
}

/** The lane a narrow board settles on after a pan: a quarter of the view is enough to change it. */
export function settleAt(stops: number[], left: number, moved: number, page: number): number {
    const aim = left + (Math.sign(moved) * page) / 4
    return stops.reduce((best, s) => (Math.abs(s - aim) < Math.abs(best - aim) ? s : best), stops[0] ?? left)
}

/** Whether the wheel belongs to something under the pointer: a field, or a list or lane with more to show that way. */
function scrollsVertically(target: Element | null, node: HTMLElement, dy: number): boolean {
    const win = node.ownerDocument.defaultView ?? window
    for (let el = target; el && el !== node; el = el.parentElement) {
        if (el.matches('textarea, select, input:not([type="checkbox"])')) return true
        const room = el.scrollHeight - el.clientHeight
        if (room <= 1 || !/auto|scroll/.test(win.getComputedStyle(el).overflowY)) continue
        if (el.closest('.pf-editor') || (dy > 0 ? room - el.scrollTop > 1 : el.scrollTop > 0)) return true
    }
    return false
}

/**
 * Moves the lanes sideways for a mouse, which has no sideways scrolling of its own: with the wheel,
 * where nothing under the pointer scrolls up or down, and by dragging the board itself.
 * Touch and sideways trackpad scrolls stay native. A trackpad scroll straight up or down cannot be told
 * from a wheel, so it moves the lanes too.
 */
export function panLanes(node: HTMLElement): { destroy(): void } {
    let gesture: WheelGesture | null = null
    let press: { x: number; left: number; id: number; win: Window; panning: boolean } | null = null
    /** From the start of a pan until a narrow board has settled, during which it does not snap. */
    let stops: number[] | null = null
    let settling: number | null = null

    // Read when needed: a view can move to a pop-out window
    const winOf = () => node.ownerDocument.defaultView ?? window
    const room = () => node.scrollWidth - node.clientWidth

    function scrollTo(left: number, atOnce = false) {
        const calm = winOf().matchMedia('(prefers-reduced-motion: reduce)').matches
        node.scrollTo({ left, behavior: calm || atOnce ? 'instant' : 'smooth' })
    }

    /** Where the lanes snap to; null on a board wide enough for several, which does not snap. */
    function snapStops(): number[] | null {
        const style = winOf().getComputedStyle(node)
        if (!style.scrollSnapType.includes('mandatory')) return null
        const start = node.getBoundingClientRect().left + (parseFloat(style.scrollPaddingLeft) || 0) - node.scrollLeft
        return Array.from(node.children)
            .map((el) => el.getBoundingClientRect())
            .filter((r) => r.width > 0)
            .map((r) => Math.max(0, Math.min(room(), r.left - start)))
    }

    function onWheel(e: WheelEvent) {
        if (room() <= 0) return
        const native = e.deltaX !== 0 || e.deltaY === 0 || e.ctrlKey || e.metaKey || e.shiftKey
        const { left, hold, gesture: next } = wheelPan(gesture, {
            at: e.timeStamp,
            deltaY: e.deltaY,
            deltaMode: e.deltaMode,
            native,
            vertical: !native && scrollsVertically(e.target as Element, node, e.deltaY),
            left: node.scrollLeft,
            max: room(),
            page: node.clientWidth,
            // While a pan settles the lanes do not snap, but a notch still goes to a lane
            stops: stops ?? snapStops(),
        })
        gesture = next
        if (hold && e.cancelable) e.preventDefault()
        // The many small steps of a smooth wheel need no animation, which would only trail behind them
        if (left !== null) scrollTo(left, Math.abs(left - node.scrollLeft) < 40)
    }

    // The lanes come, go and resize, so whether there is anything to grab is looked up as the pointer arrives
    function onOver() {
        node.classList.toggle('can-pan', room() > 0)
    }

    function onDown(e: PointerEvent) {
        // Ctrl+click opens the context menu on a Mac
        if (e.pointerType !== 'mouse' || e.button !== 0 || e.ctrlKey || room() <= 0) return
        const t = e.target as Element
        if (t.closest('a, button, input, textarea, select, [contenteditable="true"], .pf-card, .pf-editor, .composer, .new-lane')) return
        // A press on a scrollbar drags that
        const box = t.closest('.pf-lane-body') ?? node
        const r = box.getBoundingClientRect()
        if (e.clientX - r.left - box.clientLeft >= box.clientWidth || e.clientY - r.top - box.clientTop >= box.clientHeight) return
        finish()
        const win = winOf()
        press = { x: e.clientX, left: node.scrollLeft, id: e.pointerId, win, panning: false }
        win.addEventListener('pointermove', onMove)
        win.addEventListener('pointerup', onUp)
        win.addEventListener('pointercancel', onUp)
        win.addEventListener('selectstart', prevent)
    }

    function onMove(e: PointerEvent) {
        if (!press || e.pointerId !== press.id) return
        // The button was let go outside the window
        if (!(e.buttons & 1)) return finish()
        if (!press.panning) {
            if (Math.abs(e.clientX - press.x) < 5) return
            press.panning = true
            // Where the lanes are now: they may still have been scrolling at the press
            press.left = node.scrollLeft
            gesture = null
            if (settling === null) stops = snapStops()
            else window.clearTimeout(settling)
            settling = null
            node.classList.add('panning')
            node.ownerDocument.body.classList.add('pf-dragging')
        }
        node.scrollTo({ left: press.left - (e.clientX - press.x), behavior: 'instant' })
    }

    function onUp(e: PointerEvent) {
        if (!press || e.pointerId !== press.id) return
        const { panning, win } = press
        finish()
        if (!panning) return
        // The click that ends a pan is not a click
        win.addEventListener('click', swallow, { capture: true, once: true })
        win.setTimeout(() => win.removeEventListener('click', swallow, true), 50)
    }

    /** Ends the press; after a pan, a narrow board settles on a lane before it snaps again. */
    function finish() {
        const was = press
        release()
        if (!was?.panning) return
        if (!stops) return settled()
        scrollTo(settleAt(stops, node.scrollLeft, node.scrollLeft - was.left, node.clientWidth))
        settling = window.setTimeout(settled, 500)
    }

    function settled() {
        if (settling !== null) window.clearTimeout(settling)
        settling = null
        stops = null
        node.classList.remove('panning')
    }

    function release() {
        if (!press) return
        const { win, panning } = press
        press = null
        win.removeEventListener('pointermove', onMove)
        win.removeEventListener('pointerup', onUp)
        win.removeEventListener('pointercancel', onUp)
        win.removeEventListener('selectstart', prevent)
        if (panning) win.document.body.classList.remove('pf-dragging')
    }

    const prevent = (e: Event) => e.preventDefault()
    const swallow = (e: Event) => {
        e.preventDefault()
        e.stopPropagation()
    }

    node.addEventListener('wheel', onWheel, { passive: false })
    node.addEventListener('pointerover', onOver)
    node.addEventListener('pointerdown', onDown)
    return {
        destroy() {
            release()
            settled()
            node.removeEventListener('wheel', onWheel)
            node.removeEventListener('pointerover', onOver)
            node.removeEventListener('pointerdown', onDown)
        },
    }
}
