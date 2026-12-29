/**
 * Time blocks, kept as plain list items in the daily note under one heading. The format is the
 * one the Day Planner plugin reads, so the notes stay readable and work with both:
 *
 *     ## Day planner
 *
 *     - 09:00 - 10:30 [[Thesis board#^k3x9a|Write the methods section]]
 *     - [ ] 11:00 - 11:30 Call the landlord
 *
 * A block of a task or card is a link to it: whether it is done is read from the task itself,
 * so nothing has to be ticked twice. Other blocks are ordinary tasks of the daily note.
 *
 * Everything here works on text and minutes since midnight; edits touch only the block's lines.
 */

import { splitLines } from '../board/BoardModel'

export const DAY = 1440
/** What moving and resizing snap to. */
export const SNAP = 15
/** Length of a block that only has a start time, like in Day Planner. */
export const DEFAULT_MINUTES = 30

export type PlanBlock = {
    /** Line of the block in its note, and that line as it was read: together they find it again. */
    line: number
    raw: string
    /** Minutes since midnight. `end` is past 1440 for a block that runs into the next day. */
    start: number
    end: number
    /** Everything after the time, as written. */
    text: string
    /** How the block reads: without links, tags, block id and pomodoro count. */
    label: string
    /** The task or card it is for: the link as written, and the block id in it. */
    link?: { path: string; id: string }
    /** The block's own checkbox; null when it has none. */
    checked: boolean | null
}

const TIME = String.raw`(?:[01]?\d|2[0-4])(?:[:.][0-5]\d(?:\s?[ap]m)?|\s?[ap]m)`
/** A time or a range at the start of a list item's text. */
export const LEADING_TIME = new RegExp(String.raw`^(${TIME})(?:\s*[-–—]\s*(${TIME}))?(?=\s|$)\s*`, 'i')
// Two spaces or a tab make it part of the block above
const ITEM = /^( ?(?:[-*+]|\d+[.)])\s+(?:\[(.)\]\s+)?)(.*)$/
const LINK = /^\[\[([^\]|#]*)#\^([\w-]+)(?:\|([^\]]*))?\]\]/

export function parseTime(text: string): number | null {
    const m = text.trim().match(/^(\d{1,2})(?:[:.](\d{2}))?\s?([ap]m)?$/i)
    if (!m || (!m[2] && !m[3])) return null
    let hours = Number(m[1])
    const minutes = Number(m[2] ?? 0)
    if (m[3]) {
        if (hours < 1 || hours > 12) return null
        hours = (hours % 12) + (m[3].toLowerCase() === 'pm' ? 12 : 0)
    }
    const total = hours * 60 + minutes
    return minutes < 60 && total <= DAY ? total : null
}

export function formatTime(minutes: number, twelve = false): string {
    const m = ((minutes % DAY) + DAY) % DAY
    const h = Math.floor(m / 60)
    const mm = String(m % 60).padStart(2, '0')
    return twelve ? `${h % 12 || 12}:${mm} ${h < 12 ? 'am' : 'pm'}` : `${String(h).padStart(2, '0')}:${mm}`
}

/** `1h 30m`, `45m`, `2h`. */
export function formatLength(minutes: number): string {
    const h = Math.floor(minutes / 60)
    const m = Math.round(minutes % 60)
    return [h ? `${h}h` : '', m || !h ? `${m}m` : ''].filter(Boolean).join(' ')
}

/** A block's text as it reads on the timeline. */
export function blockLabel(text: string): string {
    return (
        text
            .replace(/\s\^[\w-]+\s*$/, '')
            .replace(/[[(](?:🍅|pomodoros?)::[^\])]*[\])]/giu, '')
            .replace(/[➕🛫⏳📅❌✅]️?\s*\d{4}-\d{2}-\d{2}/gu, '')
            .replace(/!?\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '$1')
            .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
            .replace(/(^|\s)#[^\s#]+/g, '$1')
            .replace(/[*_~`=]{1,3}(\S(?:.*?\S)?)[*_~`=]{1,3}/g, '$1')
            .replace(/\s+/g, ' ')
            .trim() || 'Untitled block'
    )
}

export function parseBlockLine(raw: string, line = 0): PlanBlock | null {
    const item = raw.match(ITEM)
    const time = item?.[3].match(LEADING_TIME)
    if (!item || !time) return null
    const start = parseTime(time[1])
    if (start === null || start >= DAY) return null
    const until = time[2] ? parseTime(time[2]) : null
    let end = until ?? start + DEFAULT_MINUTES
    if (end <= start) end += DAY
    const text = item[3].slice(time[0].length)
    const link = text.match(LINK)
    return {
        line,
        raw,
        start,
        end,
        text,
        label: blockLabel(text),
        ...(link ? { link: { path: link[1], id: link[2] } } : {}),
        checked: item[2] === undefined ? null : item[2] !== ' ',
    }
}

type Section = { heading: number; end: number }

const headingAt = (line: string) => line.match(/^(#{1,6})\s+(.*?)\s*#*\s*$/)
const isFence = (line: string) => /^\s{0,3}(```|~~~)/.test(line)

/** The lines under the plan's heading, up to the next heading of its level; null without one. */
function findSection(lines: string[], heading: string): Section | null {
    const want = heading.trim().toLowerCase()
    let found: { heading: number; level: number } | null = null
    let fenced = false
    for (let i = 0; i < lines.length; i++) {
        if (isFence(lines[i])) fenced = !fenced
        if (fenced) continue
        const h = headingAt(lines[i])
        if (!h) continue
        if (found) {
            if (h[1].length <= found.level) return { heading: found.heading, end: i }
        } else if (h[2].trim().toLowerCase() === want) {
            found = { heading: i, level: h[1].length }
        }
    }
    return found && { heading: found.heading, end: lines.length }
}

function blocksIn(lines: string[], section: Section): PlanBlock[] {
    const out: PlanBlock[] = []
    let fenced = false
    for (let i = section.heading + 1; i < section.end; i++) {
        if (isFence(lines[i])) fenced = !fenced
        const block = fenced ? null : parseBlockLine(lines[i], i)
        if (block) out.push(block)
    }
    return out
}

/** The blocks of a day, earliest first. */
export function parseDay(text: string, heading: string): PlanBlock[] {
    const { lines } = splitLines(text)
    const section = findSection(lines, heading)
    return section ? blocksIn(lines, section).sort((a, b) => a.start - b.start || a.end - b.end) : []
}

/** Where a block ends in the note: the lines indented under it (notes, subtasks) belong to it. */
function blockEnd(lines: string[], start: number): number {
    let i = start + 1
    while (i < lines.length && /^(\t| {2,})\S/.test(lines[i])) i++
    return i
}

/** The block's place in the note as it is now; -1 when its line was changed or removed. */
function locate(lines: string[], block: Pick<PlanBlock, 'line' | 'raw'>): number {
    if (lines[block.line] === block.raw) return block.line
    let best = -1
    lines.forEach((line, i) => {
        if (line === block.raw && (best < 0 || Math.abs(i - block.line) < Math.abs(best - block.line))) best = i
    })
    return best
}

/** Puts a block's lines under the heading, in order of time. The heading is added when missing. */
function insert(lines: string[], heading: string, segment: string[]): void {
    const start = parseBlockLine(segment[0])?.start ?? 0
    let section = findSection(lines, heading)
    if (!section) {
        while (lines.length && !lines[lines.length - 1].trim()) lines.pop()
        lines.push(...(lines.length ? [''] : []), `## ${heading.trim()}`, '')
        section = { heading: lines.length - 2, end: lines.length }
    }
    const blocks = blocksIn(lines, section)
    const later = blocks.find((b) => b.start > start)
    if (later) {
        lines.splice(later.line, 0, ...segment)
    } else if (blocks.length) {
        lines.splice(blockEnd(lines, blocks[blocks.length - 1].line), 0, ...segment)
    } else {
        // An empty line after the heading, and one before whatever follows
        const at = section.heading + 1
        const blank = at < lines.length && !lines[at].trim()
        const next = lines[at + (blank ? 1 : 0)]
        lines.splice(at, blank ? 1 : 0, '', ...segment, ...(next === undefined ? (blank ? [''] : []) : next.trim() ? [''] : []))
    }
}

/** The note with a new block line in it. */
export function addBlock(text: string, heading: string, line: string): string {
    const { lines, eol } = splitLines(text)
    insert(lines, heading, [line])
    return lines.join(eol)
}

/** The note without the block, and the lines that were taken out; null when the block is gone. */
export function removeBlock(text: string, block: PlanBlock): { text: string; removed: string[] } | null {
    const { lines, eol } = splitLines(text)
    const at = locate(lines, block)
    if (at < 0) return null
    const removed = lines.splice(at, blockEnd(lines, at) - at)
    return { text: lines.join(eol), removed }
}

/** The note with lines taken out by `removeBlock` put (back) in order of time. */
export function insertBlock(text: string, heading: string, segment: string[]): string {
    const { lines, eol } = splitLines(text)
    insert(lines, heading, segment)
    return lines.join(eol)
}

export type BlockChange = { start?: number; end?: number; text?: string; checked?: boolean }

/** A block's line with a new time, text or checkbox. The way the time was written is kept. */
export function changeLine(raw: string, change: BlockChange): string {
    const item = raw.match(ITEM)
    const time = item?.[3].match(LEADING_TIME)
    const block = parseBlockLine(raw)
    if (!item || !time || !block) return raw
    let head = item[1]
    if (change.checked !== undefined && item[2] !== undefined) head = head.replace(/\[.\]/, change.checked ? '[x]' : '[ ]')
    const timed = change.start !== undefined || change.end !== undefined
    const range = timed
        ? timeRange(change.start ?? block.start, change.end ?? block.end, /[ap]m/i.test(time[0]))
        : time[0].trimEnd()
    return `${head}${range} ${change.text ?? block.text}`.trimEnd()
}

export const timeRange = (start: number, end: number, twelve = false) => `${formatTime(start, twelve)} - ${formatTime(end, twelve)}`

/** The note with a block changed, moved to its new place in the order of the day when needed. */
export function changeBlock(text: string, heading: string, block: PlanBlock, change: BlockChange): string | null {
    const { lines, eol } = splitLines(text)
    const at = locate(lines, block)
    if (at < 0) return null
    lines[at] = changeLine(lines[at], change)
    const section = findSection(lines, heading)
    const blocks = section ? blocksIn(lines, section) : []
    const i = blocks.findIndex((b) => b.line === at)
    const start = blocks[i]?.start ?? 0
    // Only a block that left its place among its neighbours is moved; the rest of the note stays as it is
    if (i >= 0 && ((blocks[i - 1]?.start ?? 0) > start || (blocks[i + 1]?.start ?? DAY) < start)) {
        insert(lines, heading, lines.splice(at, blockEnd(lines, at) - at))
    }
    return lines.join(eol)
}

/** A new block's line: a link for a task, a checkbox of its own for anything else. */
export function blockLine(start: number, end: number, content: { text: string } | { linkText: string; id: string; label: string }): string {
    if ('text' in content) return `- [ ] ${timeRange(start, end)} ${content.text.replace(/\s+/g, ' ').trim()}`.trimEnd()
    const label = content.label.replace(/[[\]|]/g, ' ').replace(/\s+/g, ' ').trim()
    return `- ${timeRange(start, end)} [[${content.linkText}#^${content.id}${label ? `|${label}` : ''}]]`
}

// ---------------------------------------------------------------------------
// Time
// ---------------------------------------------------------------------------

export const snap = (minutes: number, step = SNAP) => Math.round(minutes / step) * step

type Span = { start: number; end: number }

/** How long to set aside for a number of pomodoros: the breaks between them count, the last one does not. */
export function minutesFor(pomodoros: number, workLen: number, breakLen: number): number {
    const n = Math.max(1, pomodoros)
    return Math.min(DAY / 2, Math.ceil((n * workLen + (n - 1) * breakLen) / SNAP) * SNAP)
}

/** How many pomodoros fit in a block. */
export function pomodorosIn(minutes: number, workLen: number, breakLen: number): number {
    return Math.floor((minutes + breakLen) / Math.max(1, workLen + breakLen))
}

/** The first gap of `minutes` at or after `from`; null when the day has none left. */
export function nextFree(busy: Span[], from: number, minutes: number, until = DAY): number | null {
    let at = Math.ceil(from / SNAP) * SNAP
    for (const b of [...busy].sort((a, c) => a.start - c.start)) {
        if (b.end <= at) continue
        if (b.start - at >= minutes) break
        at = Math.ceil(b.end / SNAP) * SNAP
    }
    return at + minutes <= until ? at : null
}

/** Minutes covered by the spans within `from`–`to`; overlapping blocks count once. */
export function covered(spans: Span[], from = 0, to = DAY): number {
    let sum = 0
    let at = from
    for (const s of [...spans].sort((a, b) => a.start - b.start)) {
        const start = Math.max(at, s.start)
        const end = Math.min(to, s.end)
        if (end > start) {
            sum += end - start
            at = end
        }
    }
    return sum
}

/** Places overlapping blocks side by side: each block's column and how many columns share its width. */
export function layout<T extends Span>(blocks: T[]): { block: T; column: number; columns: number }[] {
    const out: { block: T; column: number; columns: number }[] = []
    let group: typeof out = []
    let ends: number[] = []
    const close = () => {
        for (const g of group) g.columns = ends.length
        out.push(...group)
        group = []
        ends = []
    }
    for (const block of [...blocks].sort((a, b) => a.start - b.start || b.end - a.end)) {
        if (ends.length && ends.every((e) => e <= block.start)) close()
        let column = ends.findIndex((e) => e <= block.start)
        if (column < 0) column = ends.length
        ends[column] = block.end
        group.push({ block, column, columns: 1 })
    }
    close()
    return out
}

/** True when a focus session belongs to a block: at least half of either one is inside the other. */
export function keeps(block: Span, session: Span): boolean {
    const shared = Math.min(block.end, session.end) - Math.max(block.start, session.start)
    return shared > 0 && shared >= Math.min(block.end - block.start, session.end - session.start) / 2
}
