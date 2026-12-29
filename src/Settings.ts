import type PomodoroTimerPlugin from 'main'
import { PluginSettingTab, Setting, moment, type SettingDefinitionItem } from 'obsidian'
import type { Unsubscriber } from 'svelte/store'
import { clock } from 'tasks/dates'
import { writable, type Writable } from 'svelte/store'
import {
    appHasDailyNotesPluginLoaded,
    appHasWeeklyNotesPluginLoaded,
    getTemplater,
} from 'utils'

type LogFileType = 'DAILY' | 'WEEKLY' | 'FILE' | 'NONE'
type LogLevel = 'ALL' | 'WORK' | 'BREAK'
type LogFormat = 'SIMPLE' | 'VERBOSE' | 'CUSTOM'
export type TaskFormat = 'TASKS' | 'DATAVIEW'
/**
 * Which view Kanban board notes open in. `auto`: the Kanban plugin's when it is enabled,
 * otherwise this plugin's board. `forest`: always this plugin's board. `manual`: never switch.
 */
export type BoardOpenMode = 'auto' | 'forest' | 'manual'

export interface Settings {
    workLen: number
    breakLen: number
    autostart: boolean
    useStatusBarTimer: boolean
    notificationSound: boolean
    enableTaskTracking: boolean
    showTaskProgress: boolean
    customSound: string
    logFile: LogFileType
    logFocused: boolean
    logPath: string
    logLevel: LogLevel
    logTemplate: string
    logFormat: LogFormat
    useSystemNotification: boolean
    taskFormat: TaskFormat
    /** Notes whose tasks stay in the task list while working in other notes. */
    pinnedNotes?: string[]
    lowFps: boolean
    hardcoreMode: boolean
    enableCelebrationParticles: boolean
    dailyGoal: number
    rewardTaskCompletion: boolean
    /** Offer to end a work session early once its focused task is checked off. */
    earlyHarvest: boolean
    logForestToDailyNote: boolean
    forestSounds: boolean
    boardOpenMode: BoardOpenMode
    /** Count finished sessions on board cards even when task tracking is off. */
    boardTaskTracking: boolean
    /** Ticking a card off on the board also moves it into the done lane. */
    boardMoveChecked: boolean
    /** Cards waiting this many days in an in-progress lane are marked; 0 turns it off. */
    boardStaleDays: number
    /** Hyperfocus (open-ended ADHD-friendly focus sessions) */
    hyperfocusEnabled: boolean
    /** Show "Keep going →" prompt when a work session ends to ride the hyperfocus wave */
    hyperfocusOfferExtend: boolean
    /** Safety cap in minutes before auto-landing hyperfocus */
    hyperfocusCapMin: number
    /** Interval in minutes for gentle body check-ins (water, stretch, time); 0 = off */
    hyperfocusCheckInMin: number
    /** Check-in style: 'quiet' (notice) | 'chime' (soft sound) | 'system' (system notification) */
    hyperfocusCheckInStyle: 'quiet' | 'chime' | 'system'
    /** Ask for a quick breadcrumb note ("Where was I?") on landing */
    hyperfocusBreadcrumb: boolean
    /** Suggest a longer recovery break after a deep hyperfocus session */
    hyperfocusRecoveryBreak: boolean
    /** Plan the day in time blocks, kept in the daily notes. Off: nothing is read or shown. */
    timeBlocking: boolean
    /** The heading in the daily note the blocks are listed under. */
    planHeading: string
    /** Hours of the day that are planned (0–23, 1–24). */
    planDayStart: number
    planDayEnd: number
    /** Tell when a block begins. */
    planNotice: boolean
}

/** A day: longer than any session, short enough that a slipped digit cannot stick. */
export const MAX_MINUTES = 1440
const MIN_VALUES = { workLen: 1, breakLen: 0, dailyGoal: 1, hyperfocusCapMin: 1, hyperfocusCheckInMin: 0, boardStaleDays: 0, planDayStart: 0, planDayEnd: 1 }

/** Settings from disk with defaults filled in. A number the timer cannot work with goes back to its default. */
export function cleanSettings(raw: Partial<Settings>): Settings {
    const out: Settings = { ...PomodoroSettings.DEFAULT_SETTINGS, ...raw }
    for (const key of Object.keys(MIN_VALUES) as (keyof typeof MIN_VALUES)[]) {
        const n: unknown = out[key]
        if (!(typeof n === 'number' && n >= MIN_VALUES[key] && n <= MAX_MINUTES)) out[key] = PomodoroSettings.DEFAULT_SETTINGS[key]
    }
    return out
}

export default class PomodoroSettings extends PluginSettingTab {
    static readonly DEFAULT_SETTINGS: Settings = {
        workLen: 25,
        breakLen: 5,
        autostart: false,
        useStatusBarTimer: false,
        notificationSound: true,
        customSound: '',
        showTaskProgress: true,
        enableTaskTracking: false,
        logFile: 'NONE',
        logFocused: false,
        logPath: '',
        logLevel: 'ALL',
        logTemplate: '',
        logFormat: 'VERBOSE',
        useSystemNotification: false,
        taskFormat: 'TASKS',
        lowFps: false,
        hardcoreMode: true,
        enableCelebrationParticles: true,
        dailyGoal: 4,
        rewardTaskCompletion: true,
        earlyHarvest: true,
        logForestToDailyNote: false,
        forestSounds: true,
        boardOpenMode: 'auto',
        boardTaskTracking: true,
        boardMoveChecked: true,
        boardStaleDays: 5,
        hyperfocusEnabled: true,
        hyperfocusOfferExtend: true,
        hyperfocusCapMin: 180,
        hyperfocusCheckInMin: 45,
        hyperfocusCheckInStyle: 'quiet',
        hyperfocusBreadcrumb: true,
        hyperfocusRecoveryBreak: true,
        timeBlocking: false,
        planHeading: 'Day planner',
        planDayStart: 8,
        planDayEnd: 18,
        planNotice: true,
    }

    static settings: Writable<Settings> = writable(
        PomodoroSettings.DEFAULT_SETTINGS,
    )

    private _settings: Settings

    private plugin: PomodoroTimerPlugin

    private unsubscribe: Unsubscriber

    constructor(plugin: PomodoroTimerPlugin, settings: Settings) {
        super(plugin.app, plugin)
        this.plugin = plugin
        this._settings = { ...PomodoroSettings.DEFAULT_SETTINGS, ...settings }
        PomodoroSettings.settings.set(this._settings)
        this.unsubscribe = PomodoroSettings.settings.subscribe((settings) => {
            this._settings = settings
            if (this.plugin.storageManager) {
                this.plugin.storageManager.requestSave()
            } else {
                void this.plugin.saveData(settings)
            }
            this.plugin.timer?.setupTimer()
        })
    }

    public getSettings(): Settings {
        return this._settings
    }

    public getSettingDefinitions(): SettingDefinitionItem[] {
        return []
    }

    public updateSettings = (
        newSettings: Partial<Settings>,
        refreshUI = false,
    ) => {
        PomodoroSettings.settings.update((settings) => {
            this._settings = { ...settings, ...newSettings }
            if (refreshUI) {
                this.renderSettings()
            }
            return this._settings
        })
    }

    public unload() {
        this.unsubscribe()
    }

    public display(): void {
        this.renderSettings()
    }

    private renderSettings(): void {
        const { containerEl } = this
        containerEl.empty()

        // Timer: the most-used settings come first, without a heading
        const minutes = (key: 'workLen' | 'breakLen', name: string, desc: string, min: number) =>
            new Setting(containerEl)
                .setName(name)
                .setDesc(desc)
                .addText((text) => {
                    text.inputEl.type = 'number'
                    text.inputEl.min = String(min)
                    text.inputEl.max = String(MAX_MINUTES)
                    text.inputEl.inputMode = 'numeric'
                    text.setPlaceholder(String(PomodoroSettings.DEFAULT_SETTINGS[key]))
                    text.setValue(String(this._settings[key]))
                    text.onChange((value) => {
                        const n = parseInt(value)
                        if (n >= min && n <= MAX_MINUTES) this.updateSettings({ [key]: n })
                    })
                    // An empty or invalid entry snaps back to the saved value
                    text.inputEl.addEventListener('blur', () => text.setValue(String(this._settings[key])))
                })
        minutes('workLen', 'Focus length', 'Minutes in a focus session.', MIN_VALUES.workLen)
        minutes('breakLen', 'Break length', 'Minutes in a break. 0 skips breaks.', MIN_VALUES.breakLen)

        new Setting(containerEl)
            .setName('Auto-start next session')
            .setDesc('When a session ends, start the next one right away.')
            .addToggle((toggle) => {
                toggle.setValue(this._settings.autostart)
                toggle.onChange((value) => {
                    this.updateSettings({ autostart: value })
                })
            })

        new Setting(containerEl)
            .setName('Show timer in status bar')
            .setDesc('Click it to start or pause, right-click for more. Desktop only.')
            .addToggle((toggle) => {
                toggle.setValue(this._settings.useStatusBarTimer)
                toggle.onChange((value) => {
                    this.updateSettings({ useStatusBarTimer: value })
                })
            })

        new Setting(containerEl).setHeading().setName('Notifications')

        new Setting(containerEl)
            .setName('Notification sound')
            .setDesc('Play a sound when a session ends.')
            .addToggle((toggle) => {
                toggle.setValue(this._settings.notificationSound)
                toggle.onChange((value) => {
                    this.updateSettings({ notificationSound: value }, true)
                })
            })

        if (this._settings.notificationSound) {
            new Setting(containerEl)
                .setName('Custom sound')
                .setDesc('Path to an audio file in your vault. Leave empty for the default sound.')
                .addText((text) => {
                    text.inputEl.addClass('pomodoro-input-full')
                    text.setPlaceholder('Sounds/bell.mp3')
                    text.setValue(this._settings.customSound)
                    text.onChange((value) => {
                        this.updateSettings({ customSound: value })
                    })
                })
                .addExtraButton((button) => {
                    button.setIcon('play')
                    button.setTooltip('Play sound')
                    button.onClick(() => {
                        this.plugin.timer?.playAudio()
                    })
                })
        }

        new Setting(containerEl)
            .setName('Use system notifications')
            .setDesc('Show session alerts as system notifications instead of inside Obsidian.')
            .addToggle((toggle) => {
                toggle.setValue(this._settings.useSystemNotification)
                toggle.onChange((value) => {
                    this.updateSettings({ useSystemNotification: value })
                })
            })

        new Setting(containerEl).setHeading().setName('Forest and village')

        new Setting(containerEl)
            .setName('Daily focus goal')
            .setDesc('Pomodoros that make a full day. Sets the goal meter and quest sizes, so pick something kind to yourself.')
            .addSlider((slider) => {
                slider.setLimits(1, 12, 1)
                slider.setDynamicTooltip()
                slider.setValue(this._settings.dailyGoal ?? 4)
                slider.onChange((value) => {
                    this.updateSettings({ dailyGoal: value })
                })
            })

        new Setting(containerEl)
            .setName('Reward completed tasks')
            .setDesc('Earn coins and experience when you check off a task in any note. Each task counts once a day.')
            .addToggle((toggle) => {
                toggle.setValue(this._settings.rewardTaskCompletion ?? true)
                toggle.onChange((value) => {
                    this.updateSettings({ rewardTaskCompletion: value })
                })
            })

        new Setting(containerEl)
            .setName('Early harvest')
            .setDesc('Check off the task you are focusing on to end the session early without withering. After 5 minutes you get a young tree with ¾ of the rewards.')
            .addToggle((toggle) => {
                toggle.setValue(this._settings.earlyHarvest ?? true)
                toggle.onChange((value) => {
                    this.updateSettings({ earlyHarvest: value })
                })
            })

        new Setting(containerEl)
            .setName('Wither abandoned trees')
            .setDesc('Stopping a focus session after the first minute leaves a withered tree in today\'s grove.')
            .addToggle((toggle) => {
                toggle.setValue(this._settings.hardcoreMode ?? true)
                toggle.onChange((value) => {
                    this.updateSettings({ hardcoreMode: value })
                })
            })

        new Setting(containerEl)
            .setName('Add trees to daily note')
            .setDesc('Writes a line for each tree you grow to today\'s daily note, with its duration and rewards.')
            .addToggle((toggle) => {
                toggle.setValue(this._settings.logForestToDailyNote ?? false)
                toggle.onChange((value) => {
                    this.updateSettings({ logForestToDailyNote: value })
                })
            })

        new Setting(containerEl)
            .setName('Celebration effects')
            .setDesc('Petals, sparkles and a reward card when a tree is fully grown.')
            .addToggle((toggle) => {
                toggle.setValue(this._settings.enableCelebrationParticles ?? true)
                toggle.onChange((value) => {
                    this.updateSettings({ enableCelebrationParticles: value })
                })
            })

        new Setting(containerEl)
            .setName('Forest chimes')
            .setDesc('Soft chimes when you plant, harvest or level up.')
            .addToggle((toggle) => {
                toggle.setValue(this._settings.forestSounds ?? true)
                toggle.onChange((value) => {
                    this.updateSettings({ forestSounds: value })
                })
            })

        new Setting(containerEl)
            .setName('Lower frame rate')
            .setDesc('Uses less CPU. Also stills the timer dial and the village.')
            .addToggle((toggle) => {
                toggle.setValue(this._settings.lowFps)
                toggle.onChange((value) => {
                    this.updateSettings({ lowFps: value })
                })
            })

        new Setting(containerEl).setHeading().setName('Hyperfocus')

        new Setting(containerEl)
            .setName('Allow hyperfocus sessions')
            .setDesc('Open-ended focus that counts up instead of down. Stopping one never withers the tree.')
            .addToggle((toggle) => {
                toggle.setValue(this._settings.hyperfocusEnabled ?? true)
                toggle.onChange((value) => {
                    this.updateSettings({ hyperfocusEnabled: value }, true)
                })
            })

        if (this._settings.hyperfocusEnabled) {
            new Setting(containerEl)
                .setName('Offer to keep going')
                .setDesc('When a focus session ends, offer to carry on straight into hyperfocus.')
                .addToggle((toggle) => {
                    toggle.setValue(this._settings.hyperfocusOfferExtend ?? true)
                    toggle.onChange((value) => {
                        this.updateSettings({ hyperfocusOfferExtend: value })
                    })
                })

            new Setting(containerEl)
                .setName('Maximum length')
                .setDesc('Minutes before the session ends and the tree is harvested, so it never runs overnight.')
                .addSlider((slider) => {
                    slider.setLimits(60, 300, 15)
                    slider.setDynamicTooltip()
                    slider.setValue(this._settings.hyperfocusCapMin ?? 180)
                    slider.onChange((value) => {
                        this.updateSettings({ hyperfocusCapMin: value })
                    })
                })

            new Setting(containerEl)
                .setName('Check-in interval')
                .setDesc('Minutes between gentle reminders to stretch, drink water and check the time. 0 turns them off.')
                .addSlider((slider) => {
                    slider.setLimits(0, 120, 15)
                    slider.setDynamicTooltip()
                    slider.setValue(this._settings.hyperfocusCheckInMin ?? 45)
                    slider.onChange((value) => {
                        // Redraw only when check-ins turn on or off, so the style row appears or hides
                        const toggled = (value === 0) !== (this._settings.hyperfocusCheckInMin === 0)
                        this.updateSettings({ hyperfocusCheckInMin: value }, toggled)
                    })
                })

            if (this._settings.hyperfocusCheckInMin !== 0) {
                new Setting(containerEl)
                    .setName('Check-in style')
                    .setDesc('How check-ins get your attention. System notification needs system notifications turned on.')
                    .addDropdown((dropdown) => {
                        dropdown.selectEl.addClass('pomodoro-select-compact')
                        dropdown.addOptions({
                            quiet: 'Quiet notice',
                            chime: 'Chime and notice',
                            system: 'System notification',
                        })
                        dropdown.setValue(this._settings.hyperfocusCheckInStyle ?? 'quiet')
                        dropdown.onChange((value: string) => {
                            this.updateSettings({ hyperfocusCheckInStyle: value as 'quiet' | 'chime' | 'system' })
                        })
                    })
            }

            new Setting(containerEl)
                .setName('Ask “Where was I?”')
                .setDesc('When you land a session, offer a one-line note on where you stopped, so it is easy to pick up again.')
                .addToggle((toggle) => {
                    toggle.setValue(this._settings.hyperfocusBreadcrumb ?? true)
                    toggle.onChange((value) => {
                        this.updateSettings({ hyperfocusBreadcrumb: value })
                    })
                })

            new Setting(containerEl)
                .setName('Suggest a recovery break')
                .setDesc('After a long session, suggest a longer break, up to 20 minutes, to ease back into other work.')
                .addToggle((toggle) => {
                    toggle.setValue(this._settings.hyperfocusRecoveryBreak ?? true)
                    toggle.onChange((value) => {
                        this.updateSettings({ hyperfocusRecoveryBreak: value })
                    })
                })
        }

        new Setting(containerEl).setHeading().setName('Tasks')

        new Setting(containerEl)
            .setName('Count pomodoros on tasks')
            .setDesc(
                'Each finished focus session adds one to the 🍅 count of the task you focused on. The task gets a block ID (like ^a1b2) so it can be found again.',
            )
            .addToggle((toggle) => {
                toggle.setValue(this._settings.enableTaskTracking)
                toggle.onChange((value) => {
                    this.updateSettings({ enableTaskTracking: value })
                })
            })

        new Setting(containerEl)
            .setName('Show progress on tasks')
            .setDesc('Fill each task row as its 🍅 count nears the estimate.')
            .addToggle((toggle) => {
                toggle.setValue(this._settings.showTaskProgress)
                toggle.onChange((value) => {
                    this.updateSettings({ showTaskProgress: value })
                })
            })

        new Setting(containerEl)
            .setName('Task format')
            .setDesc('How dates and 🍅 counts are written in your tasks.')
            .addDropdown((dropdown) => {
                dropdown.selectEl.addClass('pomodoro-select-compact')
                dropdown.addOptions({
                    TASKS: 'Tasks (emoji)',
                    DATAVIEW: 'Dataview',
                })
                dropdown.setValue(this._settings.taskFormat)
                dropdown.onChange((value: string) => {
                    this.updateSettings(
                        { taskFormat: value as TaskFormat },
                        true,
                    )
                })
            })

        new Setting(containerEl).setHeading().setName('Boards')

        const kanbanInstalled = !!this.app.plugins?.plugins?.['obsidian-kanban']
        new Setting(containerEl)
            .setName('Open Kanban boards in')
            .setDesc(
                'Boards share the Kanban plugin\'s file format, so either plugin can open them. ' +
                    (kanbanInstalled
                        ? 'The Kanban plugin is on, so Automatic opens boards there. Use “Open as Forest board” to switch.'
                        : 'Automatic opens boards here unless the Kanban plugin is on.'),
            )
            .addDropdown((dropdown) => {
                dropdown.selectEl.addClass('pomodoro-select-compact')
                dropdown.addOptions({
                    auto: 'Automatic',
                    forest: 'Forest board',
                    manual: 'Leave as they are',
                })
                dropdown.setValue(this._settings.boardOpenMode ?? 'auto')
                dropdown.onChange((value: string) => {
                    this.updateSettings({ boardOpenMode: value as BoardOpenMode })
                })
            })

        new Setting(containerEl)
            .setName('Count pomodoros on cards')
            .setDesc('Each finished focus session adds one to the 🍅 count of the card you focused on, even when counting on tasks is off.')
            .addToggle((toggle) => {
                toggle.setValue(this._settings.boardTaskTracking ?? true)
                toggle.onChange((value) => {
                    this.updateSettings({ boardTaskTracking: value })
                })
            })

        new Setting(containerEl)
            .setName('Move checked-off cards to done')
            .setDesc('Checking off a card moves it to the top of the first done lane.')
            .addToggle((toggle) => {
                toggle.setValue(this._settings.boardMoveChecked ?? true)
                toggle.onChange((value) => {
                    this.updateSettings({ boardMoveChecked: value })
                })
            })

        new Setting(containerEl)
            .setName('Mark cards as stale after')
            .setDesc('Days a card can wait in an in-progress lane before it is marked, as a nudge to finish or move it. 0 turns this off.')
            .addSlider((slider) => {
                slider.setLimits(0, 21, 1)
                slider.setDynamicTooltip()
                slider.setValue(this._settings.boardStaleDays ?? 5)
                slider.onChange((value) => {
                    this.updateSettings({ boardStaleDays: value })
                })
            })

        new Setting(containerEl).setHeading().setName('Time blocking')

        new Setting(containerEl)
            .setName('Plan the day in time blocks')
            .setDesc(
                'Adds a day plan where tasks and board cards get a time of day. Blocks are list items in your daily notes, in the same format as the Day Planner plugin. Off, nothing is read or shown.',
            )
            .addToggle((toggle) => {
                toggle.setValue(this._settings.timeBlocking)
                toggle.onChange((value) => {
                    this.updateSettings({ timeBlocking: value }, true)
                })
            })

        if (this._settings.timeBlocking) {
            if (!appHasDailyNotesPluginLoaded()) {
                new Setting(containerEl).setName('Daily notes are off').setDesc('Turn on the Daily notes core plugin (or Periodic Notes): the plan is kept there.')
            }
            new Setting(containerEl)
                .setName('Heading in the daily note')
                .setDesc('Blocks are listed under this heading. It is added when a note does not have it.')
                .addText((text) => {
                    text.setPlaceholder('Day planner')
                    text.setValue(this._settings.planHeading)
                    text.onChange((value) => {
                        this.updateSettings({ planHeading: value.replace(/^#+\s*/, '').trim() || PomodoroSettings.DEFAULT_SETTINGS.planHeading })
                    })
                })
            const hours = (from: number, to: number) =>
                Object.fromEntries(Array.from({ length: to - from + 1 }, (_, i) => [String(from + i), clock((from + i) * 60)]))
            new Setting(containerEl)
                .setName('Planned hours')
                .setDesc('Tasks are placed from the first hour on, and free time is counted up to the second.')
                .addDropdown((dropdown) => {
                    dropdown.selectEl.setAttr('aria-label', 'First hour')
                    dropdown.addOptions(hours(0, 22))
                    dropdown.setValue(String(this._settings.planDayStart))
                    dropdown.onChange((value) => {
                        const start = Number(value)
                        this.updateSettings({ planDayStart: start, planDayEnd: Math.max(start + 1, this._settings.planDayEnd) }, true)
                    })
                })
                .addDropdown((dropdown) => {
                    dropdown.selectEl.setAttr('aria-label', 'Last hour')
                    dropdown.addOptions(hours(this._settings.planDayStart + 1, 24))
                    dropdown.setValue(String(this._settings.planDayEnd))
                    dropdown.onChange((value) => {
                        this.updateSettings({ planDayEnd: Number(value) })
                    })
                })
            new Setting(containerEl)
                .setName('Tell me when a block begins')
                .setDesc('Uses the notifications and sound set above. Select the message to start focusing.')
                .addToggle((toggle) => {
                    toggle.setValue(this._settings.planNotice)
                    toggle.onChange((value) => {
                        this.updateSettings({ planNotice: value })
                    })
                })
        }

        new Setting(containerEl).setHeading().setName('Session log')

        new Setting(containerEl)
            .setName('Log to')
            .setDesc('Where finished sessions are written.')
            .addDropdown((dropdown) => {
                dropdown.selectEl.addClass('pomodoro-select-compact')
                dropdown.addOptions({ NONE: 'None' })
                if (appHasDailyNotesPluginLoaded()) {
                    dropdown.addOptions({ DAILY: 'Daily note' })
                }
                if (appHasWeeklyNotesPluginLoaded()) {
                    dropdown.addOptions({ WEEKLY: 'Weekly note' })
                }
                dropdown.addOptions({ FILE: 'File' })
                dropdown.setValue(this._settings.logFile)
                dropdown.onChange((value: string) => {
                    this.updateSettings({ logFile: value as LogFileType }, true)
                })
            })

        if (this._settings.logFile === 'FILE') {
            new Setting(containerEl)
                .setName('Log file')
                .setDesc('Path in your vault. The file is created if it does not exist.')
                .addText((text) => {
                    text.inputEl.addClass('pomodoro-input-medium')
                    text.setPlaceholder('Pomodoro log.md')
                    text.setValue(this._settings.logPath)
                    text.onChange((value) => {
                        this.updateSettings({ logPath: value })
                    })
                })
        }

        new Setting(containerEl)
            .setName('Log to the focused task\'s note')
            .setDesc('When you focus on a task, log the session there instead.')
            .addToggle((toggle) => {
                toggle.setValue(this._settings.logFocused)
                toggle.onChange((value) => {
                    this.updateSettings({ logFocused: value }, true)
                })
            })

        // Both destinations use the same level and format
        if (this._settings.logFile != 'NONE' || this._settings.logFocused) {
            new Setting(containerEl)
                .setName('Sessions to log')
                .addDropdown((dropdown) => {
                    dropdown.selectEl.addClass('pomodoro-select-compact')
                    dropdown.addOptions({
                        ALL: 'All',
                        WORK: 'Focus only',
                        BREAK: 'Breaks only',
                    })
                    dropdown.setValue(this._settings.logLevel)
                    dropdown.onChange((value: string) => {
                        this.updateSettings({ logLevel: value as LogLevel })
                    })
                })

            const hasTemplater = !!getTemplater(this.app)

            let example = ''
            if (this._settings.logFormat == 'SIMPLE') {
                example = `**WORK(25m)**: from ${moment()
                    .subtract(25, 'minutes')
                    .format('HH:mm')} - ${moment().format('HH:mm')}`
            }
            if (this._settings.logFormat == 'VERBOSE') {
                example = `- 🍅 (pomodoro::WORK) (duration:: 25m) (begin:: ${moment()
                    .subtract(25, 'minutes')
                    .format('YYYY-MM-DD HH:mm')}) - (end:: ${moment().format(
                    'YYYY-MM-DD HH:mm',
                )})`
            }
            new Setting(containerEl)
                .setName('Log format')
                .setDesc(example)
                .addDropdown((dropdown) => {
                    dropdown.selectEl.addClass('pomodoro-select-compact')
                    dropdown.addOptions({
                        SIMPLE: 'Simple',
                        VERBOSE: 'Detailed',
                        CUSTOM: 'Custom',
                    })
                    dropdown.setValue(this._settings.logFormat)

                    dropdown.onChange((value: string) => {
                        this.updateSettings(
                            { logFormat: value as LogFormat },
                            true,
                        )
                    })
                })

            if (this._settings.logFormat == 'CUSTOM') {
                const logTemplate = new Setting(containerEl).setName(
                    'Log template',
                )
                if (hasTemplater) {
                    logTemplate.addTextArea((text) => {
                        text.inputEl.addClass('pomodoro-input-full', 'pomodoro-textarea-vertical')
                        text.setPlaceholder('<% templater script goes here %>')
                        text.setValue(this._settings.logTemplate)
                        text.onChange((value) => {
                            this.updateSettings({ logTemplate: value })
                        })
                    })
                } else {
                    logTemplate
                        .setDesc(
                            createFragment((fragment) => {
                                fragment.createSpan({
                                    text: 'Turn on the ',
                                    cls: 'pomodoro-text-error',
                                })
                                fragment.createEl('a', {
                                    text: 'Templater',
                                    href: 'obsidian://show-plugin?id=templater-obsidian',
                                })
                                fragment.createSpan({
                                    text: ' plugin, then refresh.',
                                    cls: 'pomodoro-text-error',
                                })
                            }),
                        )
                        .addButton((button) => {
                            button.setIcon('refresh-ccw')
                            button.setTooltip('Refresh')
                            button.onClick(() => {
                                this.renderSettings()
                            })
                        })
                }
            }
        }

        new Setting(containerEl)
            .setName('Restore defaults')
            .setDesc('Resets every setting on this page. Your forest and village are kept.')
            .addButton((button) => {
                let armed = false
                button.setButtonText('Restore defaults')
                button.setWarning()
                // Two steps instead of an alert: the first press asks, the second restores
                button.onClick(() => {
                    if (!armed) {
                        armed = true
                        button.setButtonText('Confirm restore')
                        return
                    }
                    this.updateSettings(PomodoroSettings.DEFAULT_SETTINGS, true)
                })
            })
    }
}
