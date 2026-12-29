import { moment, normalizePath, Notice, TFile } from 'obsidian'
import { createDailyNote, getDailyNoteSettings } from 'obsidian-daily-notes-interface'
import { get, writable, type Readable, type Unsubscriber } from 'svelte/store'
import type PomodoroTimerPlugin from '../main'
import type { Settings } from '../Settings'
import type { PlantedTree } from '../types/forest'
import { resolveTasks, type TaskItem } from '../Tasks'
import { cardDone, laneRole, parseBoard, toggleCard } from '../board/BoardModel'
import { VIEW_TYPE_BOARD } from '../board/BoardOpening'
import type { BoardView } from '../board/BoardView'
import { cardToTask, lineToTask } from '../board/cards'
import { focusRate, isReached, islandName, type SessionContext } from '../services/Islands'
import { taskTags } from '../tasks/hierarchy'
import { addDays, clock, today } from '../tasks/dates'
import { clockMinute, settings, todayBlocks } from '../stores'
import { BlockModal } from './BlockModal'
import {
    addBlock, blockLabel, blockLine, changeBlock, changeLine, insertBlock, keeps, LEADING_TIME, minutesFor, nextFree, parseDay, pomodorosIn,
    removeBlock,
    type BlockChange, type PlanBlock,
} from './PlanModel'

export type DayBlock = PlanBlock & {
    /** Stays the same while the block keeps its place and text, for lists. */
    key: string
    date: string
    /** The task or card the block links to, as it is now. */
    task?: TaskItem
    done: boolean
    /** The project, board or note the work belongs to. */
    group: string
    /** What a focus session on it is about: decides which islands it feeds. */
    context: SessionContext
}

/** Something that could be planned: an open task or card. */
export type Candidate = {
    task: TaskItem
    group: string
    minutes: number
    /** 0 overdue or due today, 1 in progress, 2 the rest. */
    rank: number
}

export type NewBlock = { date: string; start: number; minutes: number; task?: TaskItem; text?: string }

/** Boards offered for planning, the most recently changed first. */
const MAX_BOARDS = 12
/** How far back unfinished blocks are looked for. */
const LOOK_BACK_DAYS = 7

const idOf = (task: Pick<TaskItem, 'blockLink'>) => task.blockLink.trim().replace(/^\^/, '')
export const taskKey = (task: Pick<TaskItem, 'path' | 'blockLink'>) => `${task.path}#${idOf(task)}`

/** The hours of the day that are planned, in minutes. */
export function workHours(s: Pick<Settings, 'planDayStart' | 'planDayEnd'>): { from: number; to: number } {
    const from = Math.max(0, Math.min(23, s.planDayStart)) * 60
    return { from, to: Math.max(from + 60, Math.min(24, s.planDayEnd) * 60) }
}

const minuteOf = (date: Date) => date.getHours() * 60 + date.getMinutes()

/** The trees grown in a block, by when their session ended and the note it was about. */
export function treesIn(block: DayBlock, trees: PlantedTree[]): PlantedTree[] {
    return trees.filter((t) => {
        const ended = new Date(t.plantedAt)
        const end = minuteOf(ended) + ended.getSeconds() / 60
        return t.status !== 'withered' && t.notePath === block.context.notePath && keeps(block, { start: end - t.durationMinutes, end })
    })
}

/**
 * Reads and writes the time blocks in the daily notes. Only days that are on screen (and today)
 * are read, along with the notes their blocks link to. With the setting off nothing is read,
 * watched or shown.
 */
export default class PlanService {
    private store = writable<Record<string, DayBlock[]>>({})
    /** The blocks of every watched day. A day that is missing is still being read. */
    public readonly days: Readable<Record<string, DayBlock[]>> = this.store
    private watched = new Map<string, number>()
    private loads = new Map<string, number>()
    private stops: Unsubscriber[] = []
    private unsubscribe: Unsubscriber
    private lastMinute = -1
    private releaseToday: () => void = () => {}

    constructor(private plugin: PomodoroTimerPlugin) {
        let on = false
        let heading = ''
        this.unsubscribe = settings.subscribe((s) => {
            if (s.timeBlocking !== on) {
                on = s.timeBlocking
                heading = s.planHeading
                if (on) this.start()
                else this.stop()
            } else if (on && s.planHeading !== heading) {
                heading = s.planHeading
                this.reloadAll()
            }
        })
    }

    public destroy(): void {
        this.unsubscribe()
        this.stop()
    }

    private start(): void {
        const { metadataCache, vault, workspace } = this.plugin.app
        const changed = metadataCache.on('changed', (file) => this.onChanged(file.path))
        const renamed = vault.on('rename', (file, old) => this.onChanged(file.path, old))
        const deleted = vault.on('delete', (file) => this.onChanged(file.path))
        const stops = (this.stops = [
            () => metadataCache.offref(changed),
            () => vault.offref(renamed),
            () => vault.offref(deleted),
            this.store.subscribe((days) => todayBlocks.set(days[today()] ?? [])),
        ])
        // Notes and the daily notes settings are there once the layout is ready
        workspace.onLayoutReady(() => {
            // Turned off (and perhaps on again) in the meantime
            if (this.stops !== stops) return
            let day = ''
            stops.push(
                clockMinute.subscribe((now) => {
                    if (day !== today()) {
                        day = today()
                        this.releaseToday()
                        this.releaseToday = this.watch(day)
                        this.lastMinute = -1
                    }
                    this.announceStarts(minuteOf(now))
                }),
            )
        })
    }

    private stop(): void {
        for (const s of this.stops) s()
        this.stops = []
        this.releaseToday()
        this.releaseToday = () => {}
        this.watched.clear()
        this.store.set({})
        todayBlocks.set([])
    }

    // -----------------------------------------------------------------------
    // Reading
    // -----------------------------------------------------------------------

    /** Keeps a day's blocks up to date until the returned function is called. */
    public watch(date: string): () => void {
        this.watched.set(date, (this.watched.get(date) ?? 0) + 1)
        if (this.watched.get(date) === 1) void this.load(date)
        let held = true
        return () => {
            if (!held) return
            held = false
            const n = (this.watched.get(date) ?? 1) - 1
            if (n > 0) {
                this.watched.set(date, n)
                return
            }
            this.watched.delete(date)
            this.store.update(({ [date]: _gone, ...rest }) => rest)
        }
    }

    private reloadAll(): void {
        for (const date of this.watched.keys()) void this.load(date)
    }

    private onChanged(...paths: string[]): void {
        const days = get(this.store)
        for (const date of this.watched.keys()) {
            const own = this.pathFor(date)
            if (paths.some((p) => p === own || days[date]?.some((b) => b.context.notePath === p))) void this.load(date)
        }
    }

    /** Where a day's note is, or would be. */
    public pathFor(date: string): string {
        const { folder, format } = getDailyNoteSettings() ?? {}
        const name = moment(date, 'YYYY-MM-DD').format(format || 'YYYY-MM-DD')
        return normalizePath(`${folder ? `${folder}/` : ''}${name}.md`)
    }

    private fileFor(date: string): TFile | null {
        const file = this.plugin.app.vault.getAbstractFileByPath(this.pathFor(date))
        return file instanceof TFile ? file : null
    }

    private get heading(): string {
        return this.plugin.getSettings().planHeading.trim() || 'Day planner'
    }

    /** Reads a day into the store. `text` is the note's text when it was just written. */
    private async load(date: string, text?: string): Promise<void> {
        const turn = (this.loads.get(date) ?? 0) + 1
        this.loads.set(date, turn)
        try {
            const blocks = await this.read(date, text)
            // A newer read, or nobody watching any more
            if (this.loads.get(date) !== turn || !this.watched.has(date)) return
            this.store.update((days) => ({ ...days, [date]: blocks }))
        } catch (err) {
            console.error('[Pomodoro Timer Forest] Could not read the day plan', err)
        }
    }

    /** The blocks of a day with the tasks they link to. */
    public async read(date: string, text?: string): Promise<DayBlock[]> {
        const file = this.fileFor(date)
        if (!file) return []
        const parsed = parseDay(text ?? (await this.plugin.app.vault.cachedRead(file)), this.heading)
        const notes = new Map<string, Promise<Map<string, { task: TaskItem; done: boolean }>>>()
        const seen = new Map<string, number>()
        return Promise.all(
            parsed.map(async (block): Promise<DayBlock> => {
                const n = seen.get(block.raw) ?? 0
                seen.set(block.raw, n + 1)
                const base = { ...block, key: `${date}|${block.raw}|${n}`, date }
                const target = block.link && (block.link.path ? this.plugin.app.metadataCache.getFirstLinkpathDest(block.link.path, file.path) : file)
                if (!block.link || !target) {
                    const tags = lineToTask(file, block.raw, block.line, this.plugin.getSettings().taskFormat).tags
                    return { ...base, done: block.checked === true, group: '', context: { notePath: file.path, tags: tags.map((t) => t.toLowerCase()) } }
                }
                if (!notes.has(target.path)) notes.set(target.path, this.readTasks(target))
                const found = (await notes.get(target.path))?.get(block.link.id)
                const task = found?.task
                return {
                    ...base,
                    ...(task ? { task, label: blockLabel(task.description) } : {}),
                    done: found?.done ?? block.checked === true,
                    group: task?.project || target.basename,
                    context: this.context(target.path, taskTags(task)),
                }
            }),
        )
    }

    private context(notePath: string, tags: string[]): SessionContext {
        const links = this.plugin.app.metadataCache.resolvedLinks?.[notePath]
        return { notePath, tags: tags.map((t) => t.toLowerCase()), ...(links ? { linked: Object.keys(links) } : {}) }
    }

    /** The tasks of a note that can be linked to, by block id. */
    private async readTasks(file: TFile): Promise<Map<string, { task: TaskItem; done: boolean }>> {
        const out = new Map<string, { task: TaskItem; done: boolean }>()
        const text = await this.plugin.app.vault.cachedRead(file)
        const format = this.plugin.getSettings().taskFormat
        const board = parseBoard(text)
        if (board.isBoard) {
            const roles = this.rolesOf(file.path)
            for (const card of [...board.lanes.flatMap((l) => l.cards), ...(board.archive?.cards ?? [])]) {
                if (!card.blockId) continue
                const lane = board.lanes[card.lane]
                out.set(card.blockId, { task: cardToTask(file, board, card, format), done: !lane || cardDone(card, laneRole(lane, roles)) })
            }
            return out
        }
        for (const task of resolveTasks(format, file, text, this.plugin.app.metadataCache.getFileCache(file))) {
            if (idOf(task)) out.set(idOf(task), { task, done: task.checked })
        }
        return out
    }

    private rolesOf(path: string) {
        return this.plugin.storageManager.getGamification().boards?.[path]?.laneRoles
    }

    /** Open tasks and cards to choose from: due ones first, then what is in progress. */
    public async candidates(): Promise<Candidate[]> {
        const s = this.plugin.getSettings()
        const now = today()
        const out = new Map<string, Candidate>()
        const add = (task: TaskItem, group: string, active: boolean) => {
            if (!task.description) return
            const rank = task.due && task.due <= now ? 0 : active ? 1 : 2
            out.set(`${task.path}|${task.line}`, { task, group, rank, minutes: minutesFor(task.expected - task.actual, s.workLen, s.breakLen) })
        }
        const boards = await Promise.all(
            // shortcut: only the boards changed last are read, add a board picker if people keep more in use
            this.plugin.boards().slice(0, MAX_BOARDS).map(async (file) => ({ file, doc: parseBoard(await this.plugin.app.vault.cachedRead(file)) })),
        )
        for (const { file, doc } of boards) {
            const roles = this.rolesOf(file.path)
            for (const lane of doc.lanes) {
                const role = laneRole(lane, roles)
                for (const card of lane.cards) if (!cardDone(card, role)) add(cardToTask(file, doc, card, s.taskFormat), doc.project || file.basename, role === 'active')
            }
        }
        const skip = new Set(boards.map((b) => b.file.path))
        const plans = new Set([...this.watched.keys()].map((d) => this.pathFor(d)))
        for (const task of this.plugin.tasks ? get(this.plugin.tasks).list : []) {
            // The blocks themselves are tasks of the daily note, and are planned already
            if (task.checked || skip.has(task.path) || (plans.has(task.path) && LEADING_TIME.test(task.description))) continue
            add(task, task.project || task.fileName.replace(/\.md$/, ''), false)
        }
        return [...out.values()].sort((a, b) => a.rank - b.rank || (a.rank === 0 ? a.task.due.localeCompare(b.task.due) : 0))
    }

    // -----------------------------------------------------------------------
    // Writing
    // -----------------------------------------------------------------------

    /** Changes a day's note; the note is created from its template when `create` is set. False when nothing was written. */
    private async write(date: string, change: (text: string) => string | null, create = false): Promise<boolean> {
        const file = this.fileFor(date) ?? (create ? await createDailyNote(moment(date, 'YYYY-MM-DD')) : null)
        if (!(file instanceof TFile)) return false
        let written: string | null = null
        await this.plugin.app.vault.process(file, (text) => {
            written = change(text)
            return written ?? text
        })
        if (written === null) new Notice('That block was changed in the note in the meantime.')
        if (this.watched.has(date)) await this.load(date, written ?? undefined)
        return written !== null
    }

    /** Shows a change right away, before the note is written. */
    private preview(date: string, change: (blocks: DayBlock[]) => DayBlock[]): void {
        this.store.update((days) => (days[date] ? { ...days, [date]: change(days[date]) } : days))
    }

    public async add(block: NewBlock): Promise<boolean> {
        const end = block.start + block.minutes
        let line: string
        if (block.task) {
            // The link needs a block id to point at; focusing on a task adds the same one
            const task = { ...block.task }
            await this.plugin.tracker?.ensureBlockId(task)
            const file = this.plugin.app.vault.getAbstractFileByPath(task.path)
            if (!idOf(task) || !(file instanceof TFile)) {
                new Notice('That task has moved or was deleted in its note.')
                return false
            }
            const linkText = this.plugin.app.metadataCache.fileToLinktext(file, this.pathFor(block.date), true)
            line = blockLine(block.start, end, { linkText, id: idOf(task), label: blockLabel(task.description) })
        } else {
            line = blockLine(block.start, end, { text: block.text ?? '' })
        }
        return this.write(block.date, (text) => addBlock(text, this.heading, line), true)
    }

    public async change(block: DayBlock, change: BlockChange, date = block.date): Promise<boolean> {
        if (date !== block.date) return this.moveTo(block, date, change)
        this.preview(date, (list) => list.map((b) => (b.key === block.key ? { ...b, ...change } : b)))
        return this.write(date, (text) => changeBlock(text, this.heading, block, change))
    }

    /** Moves a block, with anything written under it, to another day. */
    private async moveTo(block: DayBlock, date: string, change: BlockChange): Promise<boolean> {
        const from = this.fileFor(block.date)
        const cut = from && removeBlock(await this.plugin.app.vault.read(from), block)
        if (!cut) {
            new Notice('That block was changed in the note in the meantime.')
            return false
        }
        this.preview(block.date, (list) => list.filter((b) => b.key !== block.key))
        const lines = [changeLine(cut.removed[0], change), ...cut.removed.slice(1)]
        // Written to the new day first: if anything fails, the block is there twice rather than gone
        if (!(await this.write(date, (text) => insertBlock(text, this.heading, lines), true))) {
            await this.load(block.date)
            return false
        }
        return this.write(block.date, (text) => removeBlock(text, block)?.text ?? null)
    }

    /** Takes a block out of the plan. Its task is left alone. */
    public async remove(block: DayBlock): Promise<void> {
        let removed: string[] = []
        this.preview(block.date, (list) => list.filter((b) => b.key !== block.key))
        const ok = await this.write(block.date, (text) => {
            const cut = removeBlock(text, block)
            removed = cut?.removed ?? []
            return cut?.text ?? null
        })
        if (!ok) return
        const message = new DocumentFragment()
        message.createSpan({ text: 'Block removed. ' })
        const undo = message.createEl('a', { text: 'Undo' })
        const notice = new Notice(message, 6000)
        undo.addEventListener('click', () => {
            notice.hide()
            void this.write(block.date, (text) => insertBlock(text, this.heading, removed), true)
        })
    }

    /** Ticks off what the block is for: the task it links to, or the block itself. */
    public async setDone(block: DayBlock, done: boolean): Promise<void> {
        this.preview(block.date, (list) => list.map((b) => (b.key === block.key ? { ...b, done } : b)))
        const { app, taskRewards, boardWatcher } = this.plugin
        const path = block.task?.path ?? this.pathFor(block.date)
        const file = app.vault.getAbstractFileByPath(path)
        if (!(file instanceof TFile)) return
        // Followed from before the change, so it is noticed and rewarded like any other tick
        await Promise.all([taskRewards?.prime(file), boardWatcher?.prime(file)])
        if (!block.task) {
            // A plain list item has nothing to tick
            if (block.checked !== null) await this.write(block.date, (text) => changeBlock(text, this.heading, block, { checked: done }))
            return
        }
        const id = idOf(block.task)
        if (!boardWatcher?.isBoard(file)) {
            await this.plugin.tasks?.writer.setDone(block.task, done)
            return
        }
        for (const leaf of app.workspace.getLeavesOfType(VIEW_TYPE_BOARD)) {
            const view = leaf.view as BoardView
            if (view.file?.path === path) await view.flush()
        }
        const roles = this.rolesOf(path)
        const { boardMoveChecked } = this.plugin.getSettings()
        await app.vault.process(file, (text) => {
            const doc = parseBoard(text)
            const card = doc.lanes.flatMap((l) => l.cards).find((c) => c.blockId === id)
            if (!card || cardDone(card, laneRole(doc.lanes[card.lane], roles)) === done) return text
            return toggleCard(doc, card, (l) => laneRole(l, roles), boardMoveChecked)
        })
    }

    // -----------------------------------------------------------------------
    // Planning
    // -----------------------------------------------------------------------

    /** The first free time for a block of this length: from now on today, in working hours on other days. */
    public freeStart(date: string, minutes: number, blocks: PlanBlock[]): number | null {
        const { from } = workHours(this.plugin.getSettings())
        return nextFree(blocks, date === today() ? Math.max(from, minuteOf(new Date())) : from, minutes)
    }

    /** Open blocks of the last day that has any, without those already planned for today. */
    public async leftovers(): Promise<DayBlock[]> {
        const planned = new Set((await this.read(today())).map((b) => (b.task ? taskKey(b.task) : '')))
        for (let i = 1; i <= LOOK_BACK_DAYS; i++) {
            const blocks = await this.read(addDays(today(), -i))
            if (!blocks.length) continue
            // Without a checkbox or a task there is no telling whether it was done
            return blocks.filter((b) => !b.done && (b.task ? !planned.has(taskKey(b.task)) : b.checked === false && !b.link))
        }
        return []
    }

    /** Moves blocks to the next free times of today. Returns how many found room. */
    public async carryOver(blocks: DayBlock[]): Promise<number> {
        let moved = 0
        for (const block of blocks) {
            const minutes = block.end - block.start
            const start = this.freeStart(today(), minutes, await this.read(today()))
            if (start === null) continue
            if (await this.change(block, { start, end: start + minutes }, today())) moved++
        }
        return moved
    }

    /** Opens the form for a new block, at the given time or the next free one. */
    public compose(draft: Partial<NewBlock> = {}): void {
        const s = this.plugin.getSettings()
        const date = draft.date ?? today()
        const minutes = draft.minutes ?? minutesFor(draft.task ? draft.task.expected - draft.task.actual : 1, s.workLen, s.breakLen)
        const start = draft.start ?? this.freeStart(date, minutes, get(this.store)[date] ?? []) ?? workHours(s).from
        new BlockModal(this.plugin.app, this, { ...draft, date, start, minutes }).open()
    }

    public edit(block: DayBlock): void {
        const { date, start, end } = block
        new BlockModal(this.plugin.app, this, { date, start, minutes: end - start }, block).open()
    }

    /** Opens the note of the block's task, or the day's note for a block of its own. */
    public async openNote(block: DayBlock): Promise<void> {
        const path = block.task?.path ?? this.pathFor(block.date)
        const file = this.plugin.app.vault.getAbstractFileByPath(path)
        if (file instanceof TFile) await this.plugin.app.workspace.getLeaf(false).openFile(file, { eState: { line: block.task?.line ?? block.line } })
    }

    /** Makes the block's task the timer's task and starts focusing. */
    public async focus(block: DayBlock): Promise<void> {
        if (block.task) return this.plugin.focusOn(block.task)
        const file = this.fileFor(block.date)
        if (!file || block.checked === null) return this.plugin.startFocus()
        // The time is part of the line, but not of the name
        const task = lineToTask(file, block.raw, block.line, this.plugin.getSettings().taskFormat)
        return this.plugin.focusOn({ ...task, name: block.label })
    }

    /** True when the timer's task is what this block is for. */
    public isFocused(block: DayBlock, task: TaskItem | undefined): boolean {
        if (!task) return false
        if (block.task) return taskKey(block.task) === taskKey(task)
        return !block.link && task.path === this.pathFor(block.date) && !!task.blockLink && block.raw.trimEnd().endsWith(task.blockLink.trim())
    }

    // -----------------------------------------------------------------------
    // The timer and the village
    // -----------------------------------------------------------------------

    /** The planned block that a session of this length, ending now, was spent on. */
    public keptBlock(minutes: number, now = new Date()): DayBlock | undefined {
        const task = this.plugin.tracker?.task
        const end = minuteOf(now) + now.getSeconds() / 60
        return get(todayBlocks).find((b) => this.isFocused(b, task) && keeps(b, { start: end - minutes, end }))
    }

    /** The open block planned for now. */
    public currentBlock(): DayBlock | undefined {
        const now = minuteOf(new Date())
        return get(todayBlocks).find((b) => !b.done && b.start <= now && b.end > now)
    }

    /** Focus minutes the open blocks would bring to each island, the most first. */
    public islandForecast(blocks: DayBlock[]): { name: string; minutes: number; bridge: boolean }[] {
        const { workLen, breakLen } = this.plugin.getSettings()
        return (this.plugin.storageManager.getGamification().islands ?? [])
            .map((island) => ({
                name: islandName(island),
                bridge: !isReached(island),
                minutes: Math.round(
                    blocks
                        .filter((b) => !b.done)
                        .reduce((sum, b) => sum + pomodorosIn(b.end - b.start, workLen, breakLen) * workLen * focusRate(island.focus, b.context), 0),
                ),
            }))
            .filter((i) => i.minutes > 0)
            .sort((a, b) => b.minutes - a.minutes)
    }

    /** Tells the user when a block begins, once, unless they are already on it. */
    private announceStarts(now: number): void {
        const since = this.lastMinute
        this.lastMinute = now
        if (since < 0 || !this.plugin.getSettings().planNotice) return
        const timer = this.plugin.timer
        for (const block of get(todayBlocks)) {
            // Not for blocks that began while the computer was asleep
            if (block.done || block.start <= since || block.start > now || now - block.start > 5) continue
            if (timer && get(timer).inSession && this.isFocused(block, this.plugin.tracker?.task)) continue
            timer?.alert(`${clock(block.start)} ${block.label}. Select to start focusing.`, () => void this.focus(block))
        }
    }
}
