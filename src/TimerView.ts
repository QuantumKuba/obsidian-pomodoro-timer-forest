import { mount, unmount } from 'svelte'
import type { WorkspaceLeaf } from 'obsidian'
import { ItemView } from 'obsidian'
import TimerComponent from './TimerViewComponent.svelte'
import type PomodoroTimerPlugin from 'main'
import { MarkdownRenderer } from 'obsidian'

export const VIEW_TYPE_TIMER = 'timer-view'

export class TimerView extends ItemView {
    private component?: ReturnType<typeof mount>
    private plugin

    constructor(plugin: PomodoroTimerPlugin, leaf: WorkspaceLeaf) {
        super(leaf)
        this.plugin = plugin
        this.icon = 'timer'
    }

    getViewType(): string {
        return VIEW_TYPE_TIMER
    }

    getDisplayText(): string {
        return 'Pomodoro forest'
    }

    getIcon(): string {
        return 'timer'
    }

    async onOpen() {
        await this.plugin.ready
        this.component = mount(TimerComponent, {
            target: this.contentEl,
            props: {
                timer: this.plugin.timer!,
                tasks: this.plugin.tasks!,
                tracker: this.plugin.tracker!,
                render: (content: string, el: HTMLElement) => {
                    void MarkdownRenderer.render(
                        this.plugin.app,
                        content,
                        el,
                        '',
                        this,
                    )
                }
            },
        })
    }

    async onClose() {
        if (this.component) void unmount(this.component)
    }
}
