import { getLanguage, moment, requireApiVersion, type App, type TFile } from 'obsidian'
import type { TaskFormat } from 'Settings'
import type { TaskItem } from 'Tasks'
import { DESERIALIZERS } from 'serializer'
import { editTaskLine, readPomodoros, stripKanbanDates } from 'serializer/TaskLineEditor'
import { extractTaskComponents } from 'utils'
import { readCardMeta, type BoardCard, type BoardDoc, type CardMeta } from './BoardModel'

/** Obsidian helpers for board cards: dates in the board's format, block ids, the timer's task. */

export const KANBAN_PLUGIN_ID = 'obsidian-kanban'

export function kanbanPluginEnabled(app: App): boolean {
    return !!app.plugins?.plugins?.[KANBAN_PLUGIN_ID]
}

/** The language Obsidian runs in; the Kanban plugin writes its markers in it. */
export function obsidianLanguage(): string {
    try {
        if (requireApiVersion('1.8.7')) {
            return getLanguage() || 'en'
        }
        return moment.locale() || 'en'
    } catch {
        return 'en'
    }
}

/** What new lines inside a card are indented with: the vault's own choice, like the Kanban plugin. */
export function cardIndent(app: App): string {
    const config = (app.vault as unknown as { getConfig?: (key: string) => unknown }).getConfig
    return config?.call(app.vault, 'useTab') === false ? '    ' : '\t'
}

const settingString = (settings: Record<string, unknown> | undefined, key: string, fallback: string): string => {
    const val = settings?.[key]
    return typeof val === 'string' && val ? val : fallback
}

/** A card's due date as `YYYY-MM-DD`, reading Kanban dates in the board's own date format. */
export function cardDueDate(meta: CardMeta, settings?: Record<string, unknown>): string {
    if (meta.due) return meta.due
    if (!meta.dueRaw) return ''
    const m = moment(meta.dueRaw, settingString(settings, 'date-format', 'YYYY-MM-DD'), true)
    return m.isValid() ? m.format('YYYY-MM-DD') : ''
}

/** A block id that no card on the board uses yet. */
export function newBlockId(doc: BoardDoc): string {
    const used = new Set(doc.lanes.flatMap((l) => l.cards.map((c) => c.blockId)))
    for (;;) {
        const id = Math.random().toString(36).slice(2, 8)
        if (!used.has(id) && !/^\d+$/.test(id)) return id
    }
}

const splitBlockId = (line: string): [string, string] => {
    const m = line.match(/\s+\^[a-zA-Z0-9-]+\s*$/)
    return m && m.index !== undefined ? [line.slice(0, m.index), line.slice(m.index)] : [line.replace(/\s+$/, ''), '']
}

/** The card's first line with a new pomodoro estimate (0 removes it). */
export function withEstimate(line: string, expected: number, format: TaskFormat): string {
    return editTaskLine(line, { expected }, format)
}

/**
 * The card's first line with a new due date (null removes it). A date already on the card is
 * changed where it is, in the way it is written. A new one is written as a Kanban date when the
 * board uses them or the Kanban plugin is installed, so that plugin shows it too; otherwise in
 * the task format chosen in the settings.
 */
export function withDue(line: string, iso: string | null, opts: { format: TaskFormat; kanbanDates: boolean; settings?: Record<string, unknown> }): string {
    const trigger = settingString(opts.settings, 'date-trigger', '@')
    const t = trigger.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    // `@{date}`, or `@[[date]]` on boards that link their dates to daily notes
    const kanban = [new RegExp(`(^|\\s+)${t}\\{[^}]*\\}`), new RegExp(`(^|\\s+)${t}\\[\\[[^\\]]*\\]\\]`)].find((re) => re.test(line))
    const written = (date: string) => {
        const fmt = settingString(opts.settings, 'date-format', 'YYYY-MM-DD')
        return fmt === 'YYYY-MM-DD' ? date : moment(date, 'YYYY-MM-DD').format(fmt)
    }

    if (kanban) {
        if (iso === null) return line.replace(kanban, '')
        return line.replace(kanban, (m, lead: string) => `${lead}${trigger}${m.endsWith(']]') ? `[[${written(iso)}]]` : `{${written(iso)}}`}`)
    }
    if (/📅️?\s*\d{4}-\d{2}-\d{2}/u.test(line)) return editTaskLine(line, { due: iso }, 'TASKS')
    if (/\[due::\s*\d{4}-\d{2}-\d{2}\s*\]/.test(line)) return editTaskLine(line, { due: iso }, 'DATAVIEW')
    if (iso === null) return line
    if (opts.kanbanDates) {
        const [text, id] = splitBlockId(line)
        return `${text} ${trigger}{${written(iso)}}${id}`
    }
    return editTaskLine(line, { due: iso }, opts.format)
}

const words = (text: string): string[] => text.match(/\s*\S+/g) ?? []

/** Where each word of `a` is in `b`, for the most words they share in the same order; -1 for the others. */
function alignWords(a: string[], b: string[]): number[] {
    const shared = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0))
    for (let i = a.length - 1; i >= 0; i--) {
        for (let j = b.length - 1; j >= 0; j--) {
            shared[i][j] = a[i] === b[j] ? shared[i + 1][j + 1] + 1 : Math.max(shared[i + 1][j], shared[i][j + 1])
        }
    }
    const at = new Array<number>(a.length).fill(-1)
    for (let i = 0, j = 0; i < a.length && j < b.length; ) {
        if (a[i] === b[j]) at[i++] = j++
        else if (shared[i + 1][j] >= shared[i][j + 1]) i++
        else j++
    }
    return at
}

function mergeWords(base: string, mine: string, theirs: string): string {
    const [o, a, b] = [words(base), words(mine), words(theirs)]
    const [inMine, inTheirs] = [alignWords(o, a), alignWords(o, b)]
    const out: string[] = []
    let [i, j, k] = [0, 0, 0]
    // From one word that all three share to the next
    for (let n = 0; n <= o.length; n++) {
        const last = n === o.length
        if (!last && (inMine[n] < 0 || inTheirs[n] < 0)) continue
        const [toJ, toK] = last ? [a.length, b.length] : [inMine[n], inTheirs[n]]
        const was = o.slice(i, n)
        const ours = a.slice(j, toJ)
        const other = b.slice(k, toK)
        const keeps = (list: string[]) => was.every((w, x) => list[x] === w)
        if (ours.join('') === other.join('')) out.push(...ours)
        else if (keeps(other)) out.push(...ours, ...other.slice(was.length))
        else if (keeps(ours)) out.push(...other, ...ours.slice(was.length))
        else out.push(...ours)
        if (!last) out.push(o[n])
        ;[i, j, k] = [n + 1, toJ + 1, toK + 1]
    }
    return out.join('')
}

/**
 * The text of a card that was edited (`base` into `mine`) while it changed in the note as well
 * (into `theirs`). Both changes are kept; where both changed the same words, the edit wins.
 * Pomodoros counted meanwhile are always added to the edit.
 */
export function mergeCardText(base: string, mine: string, theirs: string, format: TaskFormat): string {
    if (theirs === base) return mine
    const counted = readCardMeta(theirs).actual - readCardMeta(base).actual
    // First line and the rest apart, so a field added to the first line stays on it
    const split = (text: string): [string, string] => {
        const at = text.indexOf('\n') < 0 ? text.length : text.indexOf('\n')
        return [text.slice(0, at), text.slice(at)]
    }
    const withCount = (text: string): [string, string] => {
        const [first, rest] = split(text)
        if (!counted) return [first, rest]
        const actual = readCardMeta(first).actual + counted
        return [editTaskLine(`- [ ] ${first}`, { actual }, format).slice('- [ ] '.length), rest]
    }
    const [o, a, b] = [withCount(base), withCount(mine), split(theirs)]
    return mergeWords(o[0], a[0], b[0]) + mergeWords(o[1], a[1], b[1])
}

/** True when cards on this board carry Kanban `@{…}` dates. */
export function boardUsesKanbanDates(doc: BoardDoc): boolean {
    return doc.lanes.some((l) => l.cards.some((c) => !!c.meta.dueRaw))
}

/** One line of a note as a task, for when Obsidian's index may not have caught up with the text yet. */
export function lineToTask(file: TFile, text: string, line: number, format: TaskFormat, fallback = text): TaskItem {
    const components = extractTaskComponents(text)
    // Kanban dates go first: the fields the task format reads are read from the end of the line
    const body = stripKanbanDates(components?.body ?? fallback)
    const detail = DESERIALIZERS[format].deserialize(body)
    const date = (m: { format: (f: string) => string } | null) => m?.format('YYYY-MM-DD') ?? ''
    const pomodoros = readPomodoros(text, format)
    return {
        path: file.path,
        fileName: file.name,
        text,
        name: detail.description,
        description: detail.description,
        status: components?.status ?? ' ',
        blockLink: components?.blockLink ?? '',
        checked: !!components && components.status !== ' ' && components.status !== '',
        done: date(detail.doneDate),
        due: date(detail.dueDate),
        created: date(detail.createdDate),
        cancelled: date(detail.cancelledDate),
        scheduled: date(detail.scheduledDate),
        start: date(detail.startDate),
        priority: detail.priority,
        recurrence: detail.recurrenceRule,
        expected: pomodoros?.expected ?? 0,
        actual: pomodoros?.actual ?? 0,
        tags: detail.tags,
        line,
    }
}

/** The card as a task the timer can focus on. */
export function cardToTask(file: TFile, doc: BoardDoc, card: BoardCard, format: TaskFormat): TaskItem {
    const task = lineToTask(file, doc.lines[card.start], card.start, format, card.text.split('\n')[0])
    const description = task.description || card.meta.label
    return {
        ...task,
        name: description,
        description,
        status: card.checkChar,
        blockLink: card.blockId ? ` ^${card.blockId}` : '',
        checked: card.checked,
        due: cardDueDate(card.meta, doc.settings?.data) || task.due,
        expected: card.meta.expected,
        actual: card.meta.actual,
        tags: card.meta.tags,
        ...(doc.tags.length ? { inheritedTags: [...doc.tags] } : {}),
        ...(doc.project ? { project: doc.project } : {}),
        lane: doc.lanes[card.lane]?.title,
    }
}
