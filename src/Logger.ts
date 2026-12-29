import type { TimerState, Mode } from 'Timer'
import * as utils from 'utils'
import type PomodoroTimerPlugin from 'main'
import { TFile, Notice, moment } from 'obsidian'
import type { TaskItem } from 'Tasks'

export type TimerLog = {
    duration: number
    begin: number
    end: number
    mode: Mode
    session: number
    task: TaskLog
    finished: boolean
    /** Ended before the timer because its task was done, and harvested as a young tree. */
    early: boolean
    /** Open-ended hyperfocus session. */
    hyperfocus?: boolean
    /** Breadcrumb note about where the user stopped. */
    breadcrumb?: string
}

export type TaskLog = Pick<
    TaskItem,
    | 'fileName'
    | 'path'
    | 'name'
    | 'text'
    | 'description'
    | 'blockLink'
    | 'actual'
    | 'expected'
    | 'status'
    | 'checked'
    | 'created'
    | 'start'
    | 'scheduled'
    | 'due'
    | 'done'
    | 'cancelled'
    | 'priority'
    | 'recurrence'
    | 'tags'
    | 'ancestors'
>

export type LogContext = TimerState & { task: TaskItem; early?: boolean; breadcrumb?: string }

export default class Logger {
    private plugin: PomodoroTimerPlugin

    constructor(plugin: PomodoroTimerPlugin) {
        this.plugin = plugin
    }

    public async log(ctx: LogContext): Promise<TFile | void> {
        const logFile = await this.resolveLogFile(ctx)
        const log = this.createLog(ctx)
        if (logFile) {
            const logText = await this.toText(log, logFile)
            if (logText) {
                await this.plugin.app.vault.append(logFile, `\n${logText}`)
            }
        }

        return logFile
    }

    private async resolveLogFile(ctx: LogContext): Promise<TFile | void> {
        const settings = this.plugin.getSettings()

        // filter log level
        if (settings.logLevel !== 'ALL' && settings.logLevel !== ctx.mode) {
            return
        }

        // focused file has the highest priority
        if (
            settings.logFocused &&
            ctx.task.path &&
            ctx.task.path.endsWith('md')
        ) {
            const file = this.plugin.app.vault.getAbstractFileByPath(
                ctx.task.path,
            )
            if (file && file instanceof TFile) {
                return file
            }
            // fall-through
        }

        if (settings.logFile === 'NONE') {
            return
        }

        // use daily note
        if (settings.logFile === 'DAILY') {
            return await utils.getDailyNoteFile()
        }

        // use weekly note
        if (settings.logFile == 'WEEKLY') {
            return await utils.getWeeklyNoteFile()
        }

        // log to file
        if (settings.logFile === 'FILE') {
            if (settings.logPath) {
                let path = settings.logPath
                if (!path.endsWith('md')) {
                    path += '.md'
                }
                try {
                    return await utils.ensureFileExists(this.plugin.app, path)
                } catch (error) {
                    if (error instanceof Error) {
                        new Notice(error.message)
                    }
                    return
                }
            }
        }
    }

    private createLog(ctx: LogContext): TimerLog {
        return {
            mode: ctx.mode,
            duration: Math.floor(ctx.elapsed / 60000),
            begin: ctx.startTime!,
            end: new Date().getTime(),
            session: ctx.duration,
            task: ctx.task,
            finished: ctx.hyperfocus ? true : ctx.count == ctx.elapsed,
            early: !!ctx.early,
            hyperfocus: !!ctx.hyperfocus,
            breadcrumb: ctx.breadcrumb,
        }
    }

    private async toText(log: TimerLog, file: TFile): Promise<string> {
        const settings = this.plugin.getSettings()
        if (
            settings.logFormat === 'CUSTOM' &&
            utils.getTemplater(this.plugin.app)
        ) {
            // use templater
            try {
                return await utils.parseWithTemplater(
                    this.plugin.app,
                    file,
                    settings.logTemplate,
                    log,
                )
            } catch (e) {
                new Notice('Invalid template')
                console.error('invalid templat:', e)
                return ''
            }
        } else {
            // Built-in log: ignore unfinished session, unless it ended because its task was done or was hyperfocus
            if (!log.finished && !log.early && !log.hyperfocus) {
                return ''
            }

            const begin = moment(log.begin)
            const end = moment(log.end)
            if (settings.logFormat === 'SIMPLE') {
                const tag = log.hyperfocus ? 'HYPERFOCUS' : log.mode
                const note = log.breadcrumb ? ` · next: ${log.breadcrumb}` : ''
                return `**${tag}(${log.duration}m)**: ${begin.format(
                    'HH:mm',
                )} - ${end.format('HH:mm')}${note}`
            }

            if (settings.logFormat === 'VERBOSE') {
                const emoji = log.hyperfocus ? '🌊' : log.mode == 'WORK' ? '🍅' : '🥤'
                const hyperField = log.hyperfocus ? ' (hyperfocus:: true)' : ''
                const breadField = log.breadcrumb ? ` (next:: ${log.breadcrumb})` : ''
                return `- ${emoji} (pomodoro::${log.mode})${hyperField} (duration:: ${
                    log.duration
                }m) (begin:: ${begin.format(
                    'YYYY-MM-DD HH:mm',
                )}) - (end:: ${end.format('YYYY-MM-DD HH:mm')})${breadField}`
            }

            return ''
        }
    }
}
