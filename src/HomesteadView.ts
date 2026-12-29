import { mount, unmount } from 'svelte'
import type { WorkspaceLeaf } from 'obsidian'
import { ItemView } from 'obsidian'
import ForestComponent from './forest/ForestComponent.svelte'
import type PomodoroTimerPlugin from 'main'

export const VIEW_TYPE_HOMESTEAD = 'pomodoro-homestead-view'

export class HomesteadView extends ItemView {
    private component?: ReturnType<typeof mount>
    private plugin: PomodoroTimerPlugin

    constructor(plugin: PomodoroTimerPlugin, leaf: WorkspaceLeaf) {
        super(leaf)
        this.plugin = plugin
        this.icon = 'tree-deciduous'
    }

    getViewType(): string {
        return VIEW_TYPE_HOMESTEAD
    }

    getDisplayText(): string {
        return 'Homestead village'
    }

    getIcon(): string {
        return 'trees'
    }

    async onOpen() {
        await this.plugin.ready
        this.contentEl.empty()
        this.contentEl.addClass('pomodoro-homestead-page-view')
        this.component = mount(ForestComponent, {
            target: this.contentEl,
            props: { full: true },
        })
    }

    async onClose() {
        if (this.component) void unmount(this.component)
    }
}
