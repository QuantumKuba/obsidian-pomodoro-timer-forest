import { mount, unmount } from 'svelte'
import type { WorkspaceLeaf } from 'obsidian'
import { ItemView } from 'obsidian'
import type PomodoroTimerPlugin from 'main'
import PlanApp from './PlanApp.svelte'

export const VIEW_TYPE_PLAN = 'pomodoro-forest-plan'

export class PlanView extends ItemView {
    private component?: ReturnType<typeof mount>

    constructor(
        leaf: WorkspaceLeaf,
        private plugin: PomodoroTimerPlugin,
    ) {
        super(leaf)
    }

    getViewType(): string {
        return VIEW_TYPE_PLAN
    }

    getDisplayText(): string {
        return 'Day plan'
    }

    getIcon(): string {
        return 'calendar-clock'
    }

    async onOpen(): Promise<void> {
        await this.plugin.ready
        this.contentEl.empty()
        this.contentEl.addClass('pf-plan-view')
        this.component = mount(PlanApp, { target: this.contentEl, props: { plugin: this.plugin } })
    }

    async onClose(): Promise<void> {
        if (this.component) void unmount(this.component)
    }
}
