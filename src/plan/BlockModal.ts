import { Modal, type App } from 'obsidian'
import { mount, unmount } from 'svelte'
import BlockForm from './BlockForm.svelte'
import type PlanService from './PlanService'
import type { DayBlock, NewBlock } from './PlanService'

/** Adds a time block, or edits one. */
export class BlockModal extends Modal {
    private form?: ReturnType<typeof mount>

    constructor(
        app: App,
        private plan: PlanService,
        private draft: NewBlock,
        private block?: DayBlock,
    ) {
        super(app)
    }

    onOpen(): void {
        this.setTitle(this.block ? 'Edit time block' : 'New time block')
        this.form = mount(BlockForm, { target: this.contentEl, props: { plan: this.plan, draft: this.draft, block: this.block, close: () => this.close() } })
    }

    onClose(): void {
        if (this.form) void unmount(this.form)
        this.contentEl.empty()
    }
}
