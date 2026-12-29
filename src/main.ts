import { TimerView, VIEW_TYPE_TIMER } from 'TimerView'
import { HomesteadView, VIEW_TYPE_HOMESTEAD } from 'HomesteadView'
import type { WorkspaceLeaf } from 'obsidian'
import { Notice, Plugin, TFile, TFolder, normalizePath } from 'obsidian'
import PomodoroSettings, { type Settings } from 'Settings'
import StatusBar from 'StatusBarComponent.svelte'
import Timer from 'Timer'
import Tasks, { type TaskItem } from 'Tasks'
import TaskTracker from 'TaskTracker'
import StorageManager from './services/StorageManager'
import ForestEngine from './services/ForestEngine'
import TaskRewardWatcher from './services/TaskRewardWatcher'
import BoardWatcher from './board/BoardWatcher'
import BoardOpening, { VIEW_TYPE_BOARD } from './board/BoardOpening'
import { BoardView } from './board/BoardView'
import { PlanView, VIEW_TYPE_PLAN } from './plan/PlanView'
import { BoardPicker } from './board/BoardPicker'
import PlanService from './plan/PlanService'
import { newBoardText } from './board/BoardModel'
import { obsidianLanguage } from './board/cards'
import { setPlugin, resetStoresForDebug, settings } from './stores'
import { mount, unmount } from 'svelte'
import { get } from 'svelte/store'

export default class PomodoroTimerPlugin extends Plugin {
    private settingTab?: PomodoroSettings
    private statusBar?: ReturnType<typeof mount>
    private statusBarItem?: HTMLElement
    public timer?: Timer
    public tasks?: Tasks
    public tracker?: TaskTracker
    public storageManager!: StorageManager
    public forestEngine!: ForestEngine
    public taskRewards?: TaskRewardWatcher
    public boardWatcher?: BoardWatcher
    public boardOpening?: BoardOpening
    public plan?: PlanService
    /** Resolves once saved data is loaded and the timer, tasks and game engine exist. */
    public ready!: Promise<void>

    onload(): void {
        // Unified storage is created first so settings and forest data are never overwritten
        this.storageManager = new StorageManager(this)

        // Views, ribbon icons and commands are registered immediately. Everything that needs
        // the saved data is set up in initialize(); the views wait for `ready` before rendering.
        this.ready = this.initialize()
        this.ready.catch((err) => console.error('[Pomodoro Timer Forest] Failed to initialize', err))

        this.registerView(VIEW_TYPE_TIMER, (leaf) => new TimerView(this, leaf))
        this.registerView(VIEW_TYPE_HOMESTEAD, (leaf) => new HomesteadView(this, leaf))
        this.registerView(VIEW_TYPE_BOARD, (leaf) => new BoardView(leaf, this))
        this.registerView(VIEW_TYPE_PLAN, (leaf) => new PlanView(leaf, this))
        this.registerHoverLinkSource(VIEW_TYPE_BOARD, { display: 'Forest boards', defaultMod: true })
        // Installed once every plugin has loaded, so board notes open where the settings say
        this.boardOpening = new BoardOpening(this)
        this.app.workspace.onLayoutReady(() => this.boardOpening?.install())
        this.registerBoardCommands()
        this.registerPlanCommands()

        this.addRibbonIcon('trees', 'Open Pomodoro timer and village', () => {
            void this.activateView()
        })
        this.addRibbonIcon('timer', 'Toggle timer panel', () => {
            this.toggleTimerPanel()
        })
        this.addRibbonIcon('kanban', 'Open a board', () => {
            this.pickBoard()
        })

        // The status bar item is created now; its timer component is mounted once the timer exists
        this.statusBarItem = this.addStatusBarItem()
        this.statusBarItem.addClass('mod-clickable')

        this.addCommand({
            id: 'open-pomodoro-timer-view',
            name: 'Open timer panel in the right sidebar',
            callback: () => {
                void this.activateView()
            },
        })

        this.addCommand({
            id: 'open-pomodoro-homestead-village',
            name: 'Open homestead village (full view)',
            callback: () => {
                void this.activateHomesteadView()
            },
        })

        this.addCommand({
            id: 'export-pomodoro-forest',
            name: 'Copy forest data as JSON (for a web dashboard)',
            callback: () => {
                void this.copyExportToClipboard()
            },
        })

        this.addCommand({
            id: 'reset-pomodoro-forest-debug',
            name: 'Reset forest progress (debug)',
            callback: () => {
                resetStoresForDebug()
                new Notice('Forest progress has been reset.')
            },
        })

        this.addCommand({
            id: 'toggle-timer',
            name: 'Start / pause timer',
            callback: () => {
                this.timer?.toggleTimer()
            },
        })

        this.addCommand({
            id: 'toggle-timer-panel',
            name: 'Toggle timer panel',
            callback: () => {
                this.toggleTimerPanel()
            },
        })

        this.addCommand({
            id: 'reset-timer',
            name: 'Reset timer',
            callback: () => {
                this.timer?.reset()
                new Notice('Timer reset')
            },
        })

        this.addCommand({
            id: 'harvest-early',
            name: 'Harvest focus session early (focused task is done)',
            checkCallback: (checking) => {
                const t = this.timer ? get(this.timer) : null
                if (!t?.taskDone) return false
                if (!checking) this.timer?.harvestEarly()
                return true
            },
        })

        this.addCommand({
            id: 'toggle-mode',
            name: 'Switch timer mode (work / break)',
            callback: () => {
                this.timer?.toggleMode((t) => {
                    new Notice(`Timer mode: ${t.hyperfocus ? 'Hyperfocus' : t.mode}`)
                })
            },
        })

        this.addCommand({
            id: 'start-hyperfocus',
            name: 'Start hyperfocus session (open-ended)',
            callback: () => {
                this.timer?.startHyperfocus()
                new Notice('🌊 Hyperfocus started. Take your time, stopping never withers.')
            },
        })

        this.addCommand({
            id: 'land-hyperfocus',
            name: 'Land hyperfocus session (harvest tree)',
            checkCallback: (checking) => {
                const t = this.timer ? get(this.timer) : null
                if (!t?.inSession || !t?.hyperfocus) return false
                if (!checking) void this.timer?.land()
                return true
            },
        })
    }

    private registerBoardCommands(): void {
        const activeBoard = () => this.app.workspace.getActiveViewOfType(BoardView)
        const boardFile = () => {
            const file = this.app.workspace.getActiveFile()
            return file && this.boardOpening?.isBoardPath(file.path) ? file : null
        }

        this.addCommand({
            id: 'open-board',
            name: 'Open a board…',
            callback: () => this.pickBoard(),
        })

        this.addCommand({
            id: 'create-board',
            name: 'Create a new board',
            callback: () => void this.createBoard(),
        })

        this.addCommand({
            id: 'open-as-board',
            name: 'Open this note as a Forest board',
            checkCallback: (checking) => {
                const file = boardFile()
                if (!file || activeBoard()) return false
                if (!checking) void this.boardOpening?.openAsBoard(this.app.workspace.getLeaf(false), file)
                return true
            },
        })

        this.addCommand({
            id: 'open-board-as-markdown',
            name: 'Open this board as markdown',
            checkCallback: (checking) => {
                const view = activeBoard()
                if (!view) return false
                if (!checking) void view.openAsMarkdown()
                return true
            },
        })

        this.addCommand({
            id: 'archive-finished-cards',
            name: 'Archive the finished cards on this board',
            checkCallback: (checking) => {
                const view = activeBoard()
                if (!view) return false
                if (!checking) view.archiveFinished()
                return true
            },
        })

        this.addCommand({
            id: 'focus-next-card',
            name: 'Focus on the next card in progress',
            checkCallback: (checking) => {
                const view = activeBoard()
                if (!view) return false
                const doc = view.getDoc()
                const lanes = doc.lanes.map((lane) => ({ lane, role: view.roleOf(lane) }))
                const pick =
                    lanes.find((l) => l.role === 'active' && l.lane.cards.some((c) => !c.checked))?.lane ??
                    lanes.find((l) => l.role === 'backlog' && l.lane.cards.some((c) => !c.checked))?.lane
                const card = pick?.cards.find((c) => !c.checked)
                if (!card) return false
                if (!checking) void view.focusCard(card.key, true)
                return true
            },
        })

        this.registerEvent(
            this.app.workspace.on('file-menu', (menu, file, source, leaf) => {
                if (file instanceof TFolder) {
                    menu.addItem((i) =>
                        i
                            .setTitle('New board')
                            .setIcon('kanban')
                            .onClick(() => void this.createBoard(file)),
                    )
                    return
                }
                if (!(file instanceof TFile) || !this.boardOpening?.isBoardPath(file.path)) return
                if (leaf?.view instanceof BoardView) return
                menu.addItem((i) =>
                    i
                        .setTitle('Open as Forest board')
                        .setIcon('kanban')
                        .setSection('pane')
                        .onClick(() => void this.boardOpening?.openAsBoard(leaf ?? this.app.workspace.getLeaf(false), file)),
                )
            }),
        )
    }

    /** Time blocking is optional: its commands only show while it is turned on. */
    private registerPlanCommands(): void {
        const command = (id: string, name: string, run: (plan: PlanService) => (() => void) | null) =>
            this.addCommand({
                id,
                name,
                checkCallback: (checking) => {
                    const action = this.plan && this.getSettings().timeBlocking ? run(this.plan) : null
                    if (!action) return false
                    if (!checking) action()
                    return true
                },
            })
        command('open-day-plan', 'Open the day plan', () => () => void this.activatePlanView())
        command('add-time-block', 'Add a time block', (plan) => () => plan.compose())
        command('focus-current-block', 'Focus on the current time block', (plan) => {
            const block = plan.currentBlock()
            return block ? () => void plan.focus(block) : null
        })
    }

    /** Every board note in the vault, the most recently changed first. */
    public boards(): TFile[] {
        return this.app.vault
            .getMarkdownFiles()
            .filter((f) => this.boardOpening?.isBoardPath(f.path))
            .sort((a, b) => b.stat.mtime - a.stat.mtime)
    }

    /** Asks which board to open, or makes a new one. */
    public pickBoard(): void {
        new BoardPicker(this.app, this.boards(), (choice) => {
            if ('create' in choice) void this.createBoard()
            else void this.openBoard(choice.file)
        }).open()
    }

    /** Shows a board as a Forest board: the tab it is already open in, or a new one. */
    public async openBoard(file: TFile): Promise<void> {
        const { workspace } = this.app
        const open = workspace.getLeavesOfType(VIEW_TYPE_BOARD).find((leaf) => (leaf.view as BoardView).file?.path === file.path)
        if (open) {
            await workspace.revealLeaf(open)
            workspace.setActiveLeaf(open, { focus: true })
            return
        }
        await this.boardOpening?.openAsBoard(workspace.getLeaf('tab'), file)
    }

    /** Creates "Untitled board.md" (numbered when taken) and opens it as a board. */
    public async createBoard(folder?: TFolder): Promise<void> {
        const parent = folder ?? this.app.fileManager.getNewFileParent(this.app.workspace.getActiveFile()?.path ?? '')
        const base = parent.isRoot() ? '' : `${parent.path}/`
        let path = normalizePath(`${base}Untitled board.md`)
        for (let n = 1; this.app.vault.getAbstractFileByPath(path); n++) path = normalizePath(`${base}Untitled board ${n}.md`)
        try {
            const text = newBoardText([{ title: 'To do' }, { title: 'Doing', maxItems: 3 }, { title: 'Done', complete: true }], obsidianLanguage())
            const file = await this.app.vault.create(path, text)
            await this.boardOpening?.openAsBoard(this.app.workspace.getLeaf(true), file)
        } catch (err) {
            console.error('[Pomodoro Timer Forest] Could not create the board', err)
            new Notice('Could not create the board.')
        }
    }

    /** Everything that depends on the saved data. */
    private async initialize(): Promise<void> {
        await this.storageManager.initialize()
        this.forestEngine = new ForestEngine(this, this.storageManager)

        setPlugin(this)

        this.forestEngine.ensureToday()
        // Roll quests / streak / vitality over at midnight even if Obsidian stays open
        this.registerInterval(window.setInterval(() => this.forestEngine.ensureToday(), 60_000))
        this.watchDataFile()

        this.settingTab = new PomodoroSettings(this, this.storageManager.getSettings())
        this.addSettingTab(this.settingTab)
        this.tracker = new TaskTracker(this)
        this.timer = new Timer(this)
        this.tasks = new Tasks(this)
        this.taskRewards = new TaskRewardWatcher(this)
        this.boardWatcher = new BoardWatcher(this)
        this.plan = new PlanService(this)

        let planIcon: HTMLElement | undefined
        this.register(
            settings.subscribe((s) => {
                if (s.timeBlocking) planIcon ??= this.addRibbonIcon('calendar-clock', 'Open the day plan', () => void this.activatePlanView())
                planIcon?.toggle(s.timeBlocking)
            }),
        )

        if (this.statusBarItem) {
            this.statusBar = mount(StatusBar, { target: this.statusBarItem, props: { store: this.timer } })
            // An empty clickable slot would still take space and highlight on hover
            this.register(settings.subscribe((s) => this.statusBarItem?.toggle(s.useStatusBarTimer)))
        }
    }

    /**
     * Syncing between devices is done by the user's sync tool. When it replaces data.json, load
     * the new progress instead of carrying on with (and later saving) the old copy. Obsidian
     * reports most such changes through onExternalSettingsChange(); these checks cover sync
     * tools it does not see. Pending changes are written before the app goes to the background
     * so the sync tool picks them up.
     */
    private watchDataFile(): void {
        const reload = () => void this.reloadData()
        this.registerInterval(window.setInterval(reload, 30_000))
        this.registerDomEvent(window, 'focus', reload)
        this.registerDomEvent(document, 'visibilitychange', () => {
            if (document.visibilityState === 'hidden') void this.storageManager.flush()
            else reload()
        })
        this.app.workspace.onLayoutReady(reload)
    }

    private async reloadData(): Promise<void> {
        if (await this.storageManager.reloadFromDisk()) this.forestEngine.ensureToday()
    }

    /** Called by Obsidian when data.json was changed by something other than this plugin. */
    onExternalSettingsChange(): void {
        this.ready.then(() => this.reloadData()).catch(() => undefined)
    }

    public async copyExportToClipboard(): Promise<void> {
        if (!this.forestEngine) return
        try {
            const payload = this.forestEngine.generateExportPayload()
            await navigator.clipboard.writeText(JSON.stringify(payload, null, 2))
            new Notice('Export JSON copied to clipboard')
        } catch {
            new Notice('Could not copy the export to the clipboard.')
        }
    }

    private toggleTimerPanel(): void {
        const { workspace } = this.app
        const leaves = workspace.getLeavesOfType(VIEW_TYPE_TIMER)
        if (leaves.length > 0 && !workspace.rightSplit?.collapsed) {
            workspace.detachLeavesOfType(VIEW_TYPE_TIMER)
        } else {
            void this.activateView()
        }
    }

    public getSettings(): Settings {
        return (
            this.storageManager?.getSettings() ||
            this.settingTab?.getSettings() ||
            PomodoroSettings.DEFAULT_SETTINGS
        )
    }

    /** True when a timer or village view is open, so rewards can be celebrated in-view. */
    public hasVisibleForestView(): boolean {
        const { workspace } = this.app
        return [
            ...workspace.getLeavesOfType(VIEW_TYPE_TIMER),
            ...workspace.getLeavesOfType(VIEW_TYPE_HOMESTEAD),
            ...workspace.getLeavesOfType(VIEW_TYPE_BOARD),
        ].some(
            (leaf) => leaf.view.containerEl.isShown(),
        )
    }

    onunload() {
        // Write anything still waiting in the save debounce
        void this.storageManager?.flush()
        if (this.statusBar) void unmount(this.statusBar)
        this.forestEngine?.soundManager?.stopAmbient()
        this.forestEngine?.confettiEngine?.destroy()
        this.settingTab?.unload()
        this.timer?.destroy()
        this.tasks?.destroy()
        this.tracker?.destroy()
        this.plan?.destroy()
    }

    /** Makes this the timer's task, and starts a focus session unless one is running. */
    public async focusOn(task: TaskItem, start = true): Promise<void> {
        const timer = this.timer
        // A finished session waiting at time-up belongs to the task it was spent on
        if (start && timer && get(timer).extendOffered) timer.finishHeldSession()
        await this.tracker?.active(task)
        if (start) this.startFocus()
    }

    /** Starts (or resumes) a focus session on whatever the timer's task is. */
    public startFocus(): void {
        const timer = this.timer
        if (!timer) return
        const t = get(timer)
        if (t.running) return
        if (!t.inSession && t.mode === 'BREAK') timer.toggleMode()
        timer.start()
    }

    async activateView(): Promise<void> {
        await this.showInSidebar(VIEW_TYPE_TIMER)
    }

    async activatePlanView(): Promise<void> {
        await this.showInSidebar(VIEW_TYPE_PLAN)
    }

    /** Shows a view where it is already open, or in the right sidebar. */
    private async showInSidebar(type: string): Promise<void> {
        const { workspace } = this.app
        let leaf: WorkspaceLeaf
        const leaves = workspace.getLeavesOfType(type)

        if (leaves.length > 0) {
            leaf = leaves[0]
        } else {
            leaf = workspace.getRightLeaf(false) ?? workspace.getLeaf(true)
            await leaf.setViewState({
                type,
                active: true,
            })
        }

        // Opens the sidebar it is in when that is closed
        void workspace.revealLeaf(leaf)
    }

    async activateHomesteadView(): Promise<void> {
        const { workspace } = this.app
        let leaf: WorkspaceLeaf
        const leaves = workspace.getLeavesOfType(VIEW_TYPE_HOMESTEAD)

        if (leaves.length > 0) {
            leaf = leaves[0]
        } else {
            leaf = workspace.getLeaf(true) // Open in center workspace tab
            await leaf.setViewState({
                type: VIEW_TYPE_HOMESTEAD,
                active: true,
            })
        }

        void workspace.revealLeaf(leaf)
    }
}
