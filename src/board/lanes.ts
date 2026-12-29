/** Where a lane, or the view of the lanes, starts and ends. */
export type Span = { left: number; right: number }

/** The first and last lane in view: the one that starts closest to the left edge, up to the last that shows at least half. */
export function lanesInView(lanes: Span[], view: Span, pad: number): [number, number] {
    const off = lanes.map((l) => Math.abs(l.left - view.left - pad))
    const first = off.indexOf(Math.min(...off))
    let last = first
    while (lanes[last + 1] && (lanes[last + 1].left + lanes[last + 1].right) / 2 <= view.right) last++
    return [first, last]
}

/** The lane to go to from this one: as many further as fit in the view, less one that stays, so none is skipped. */
export function stepFrom(lanes: Span[], from: number, dir: 1 | -1, room: number): number {
    const fits = (to: number) => (dir > 0 ? lanes[to].right - lanes[from].left : lanes[from].right - lanes[to].left) <= room + 1
    let to = from + dir
    if (!lanes[to]) return from
    while (lanes[to + dir] && fits(to + dir)) to += dir
    return to
}
