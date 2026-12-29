import { get, writable } from 'svelte/store'
import { DAY, SNAP, snap } from './PlanModel'
import type { DayBlock } from './PlanService'

export type PlanDrag = {
    /** Moving or resizing a block, dragging something in, or drawing a new block on free time. */
    kind: 'move' | 'resize' | 'add' | 'create'
    label: string
    minutes: number
    block?: DayBlock
    /** Where it would go; `date` is null while it is not over a day. */
    date: string | null
    start: number
    end: number
}

/** What is being dragged over a day plan, from the plan itself or from a board next to it. */
export const planDrag = writable<PlanDrag | null>(null)

const dayAt = (el: Element | null) => el?.closest<HTMLElement>('[data-plan-day]') ?? null

export function minuteAt(day: HTMLElement, y: number): number {
    const r = day.getBoundingClientRect()
    return Math.max(0, Math.min(DAY, ((y - r.top) / r.height) * DAY))
}

const clampStart = (start: number, minutes: number) => Math.max(0, Math.min(DAY - Math.min(minutes, DAY), start))

/** Shows where a card dragged over from a board would go. True while it is over a day. */
export function hoverDay(el: Element | null, y: number, card: { label: string; minutes: number }): boolean {
    const day = dayAt(el)
    if (!day) {
        if (get(planDrag)) planDrag.set(null)
        return false
    }
    const start = clampStart(snap(minuteAt(day, y) - SNAP / 2), card.minutes)
    planDrag.set({ kind: 'add', ...card, date: day.dataset.planDay ?? null, start, end: start + card.minutes })
    return true
}

type Pending = {
    drag: PlanDrag
    /** The day it started on. */
    day: HTMLElement | null
    /** Minutes between the pointer and the edge it holds. */
    grab: number
    x: number
    y: number
    pointerId: number
    timer: number | null
    touch: boolean
}

/**
 * Drags on a day plan with pointer events, so a mouse, a pen and a finger all work. A finger has
 * to rest for a moment first, so the day can still be scrolled; the resize handle needs no wait.
 * Times snap to a quarter of an hour, and the view scrolls near its top and bottom.
 */
export class PlanDragger {
    /** True right after a drag, so the click that ends it does nothing. */
    public justDragged = false
    private pending: Pending | null = null
    private active = false
    private pointer = { x: 0, y: 0 }
    private doc: Document = document
    private frame: number | null = null

    constructor(private onDrop: (drag: PlanDrag & { date: string }) => void) {}

    /** A drag is starting or under way: a long press must not open a context menu now. */
    public get busy(): boolean {
        return this.active || !!this.pending?.touch
    }

    public down(e: PointerEvent, what: Pick<PlanDrag, 'kind' | 'label' | 'minutes'> & { block?: DayBlock }): void {
        if (e.button !== 0) return
        this.cleanup()
        const el = e.currentTarget as HTMLElement
        const touch = e.pointerType === 'touch'
        // Drawing on free time with a finger would get in the way of scrolling: a tap makes a block there
        if (touch && what.kind === 'create') return
        this.doc = el.ownerDocument
        const day = dayAt(el)
        const at = day ? minuteAt(day, e.clientY) : 0
        const { block, kind, minutes } = what
        const start = block?.start ?? Math.floor(at / SNAP) * SNAP
        const grab = kind === 'move' ? at - start : kind === 'resize' ? at - (block?.end ?? at) : kind === 'add' ? Math.min(SNAP, minutes / 2) : 0
        this.pending = {
            drag: { ...what, date: day?.dataset.planDay ?? null, start, end: block?.end ?? start + minutes },
            day,
            grab,
            x: e.clientX,
            y: e.clientY,
            pointerId: e.pointerId,
            timer: null,
            touch,
        }
        this.pointer = { x: e.clientX, y: e.clientY }
        const win = this.win
        if (touch && kind !== 'resize') this.pending.timer = win.setTimeout(() => this.begin(), 280)
        else if (kind === 'resize') this.begin()
        win.addEventListener('pointermove', this.onMove, { passive: false })
        win.addEventListener('pointerup', this.onUp)
        win.addEventListener('pointercancel', this.onCancel)
        win.addEventListener('keydown', this.onKey, true)
        win.addEventListener('touchmove', this.onTouchMove, { passive: false })
    }

    private get win(): Window & typeof globalThis {
        return this.doc.defaultView ?? window
    }

    private begin() {
        const p = this.pending
        if (!p || this.active) return
        if (p.timer !== null) this.win.clearTimeout(p.timer)
        p.timer = null
        this.active = true
        if (p.touch && p.drag.kind !== 'resize') navigator.vibrate?.(8)
        this.doc.body.classList.add('pf-dragging')
        this.doc.addEventListener('contextmenu', this.onContextMenu, { capture: true })
        this.locate()
        this.frame = this.win.requestAnimationFrame(this.autoScroll)
    }

    private onMove = (e: PointerEvent) => {
        const p = this.pending
        if (!p || e.pointerId !== p.pointerId) return
        this.pointer = { x: e.clientX, y: e.clientY }
        if (!this.active) {
            const dist = Math.hypot(e.clientX - p.x, e.clientY - p.y)
            // Moving before the press is long enough is scrolling
            if (p.touch) {
                if (dist > 8) this.cleanup()
                return
            }
            if (dist < 5) return
            this.begin()
        }
        e.preventDefault()
        this.locate()
    }

    private onTouchMove = (e: TouchEvent) => {
        if (this.active) e.preventDefault()
    }

    private onUp = (e: PointerEvent) => {
        const p = this.pending
        if (!p || e.pointerId !== p.pointerId) return
        const { drag } = p
        const moved = this.active
        this.cleanup()
        if (!moved) return
        this.swallowClick()
        const { block, date } = drag
        if (!date || (block && block.date === date && block.start === drag.start && block.end === drag.end)) return
        this.onDrop({ ...drag, date })
    }

    private swallowClick = () => {
        this.justDragged = true
        this.win.setTimeout(() => (this.justDragged = false), 50)
    }

    private onCancel = (e: PointerEvent) => {
        if (this.pending && e.pointerId === this.pending.pointerId) this.cleanup()
    }

    private onContextMenu = (e: Event) => {
        e.preventDefault()
        e.stopPropagation()
    }

    private onKey = (e: KeyboardEvent) => {
        if (e.key !== 'Escape') return
        e.preventDefault()
        e.stopPropagation()
        // Letting go after cancelling is not a click on the block
        if (this.active) this.win.addEventListener('pointerup', this.swallowClick, { once: true })
        this.cleanup()
    }

    /** Works out the day and time under the pointer. */
    private locate() {
        const p = this.pending
        if (!p) return
        const { drag, grab } = p
        const under = dayAt(this.doc.elementFromPoint(this.pointer.x, this.pointer.y))
        // A block keeps its day while it is being resized or drawn, wherever the pointer is
        const fixed = drag.kind === 'resize' || drag.kind === 'create'
        const day = fixed ? p.day : under
        if (!day) {
            drag.date = null
        } else {
            const at = minuteAt(day, this.pointer.y) - grab
            drag.date = day.dataset.planDay ?? null
            if (fixed) {
                drag.end = Math.min(DAY, Math.max(drag.start + SNAP, snap(at)))
            } else {
                drag.start = clampStart(snap(at), drag.minutes)
                drag.end = drag.start + drag.minutes
            }
        }
        planDrag.set({ ...drag })
    }

    private autoScroll = () => {
        this.frame = null
        if (!this.active) return
        const el = this.doc.elementFromPoint(this.pointer.x, this.pointer.y)
        const body = el?.closest<HTMLElement>('.pf-plan-scroll')
        if (body) {
            const edge = 48
            const r = body.getBoundingClientRect()
            const up = edge - (this.pointer.y - r.top)
            const down = edge - (r.bottom - this.pointer.y)
            const by = up > 0 ? -up : down > 0 ? down : 0
            if (by) {
                body.scrollTop += Math.ceil((by / edge) * 12)
                this.locate()
            }
        }
        this.frame = this.win.requestAnimationFrame(this.autoScroll)
    }

    private cleanup() {
        const win = this.win
        if (this.pending?.timer != null) win.clearTimeout(this.pending.timer)
        win.removeEventListener('pointermove', this.onMove)
        win.removeEventListener('pointerup', this.onUp)
        win.removeEventListener('pointercancel', this.onCancel)
        win.removeEventListener('keydown', this.onKey, true)
        win.removeEventListener('touchmove', this.onTouchMove)
        // Removed a moment later: Android fires the long press's contextmenu after pointerup
        const { doc } = this
        win.setTimeout(() => doc.removeEventListener('contextmenu', this.onContextMenu, { capture: true }), 120)
        if (this.frame !== null) win.cancelAnimationFrame(this.frame)
        this.frame = null
        if (this.active) {
            planDrag.set(null)
            doc.body.classList.remove('pf-dragging')
        }
        this.pending = null
        this.active = false
    }

    public destroy(): void {
        this.cleanup()
    }
}
