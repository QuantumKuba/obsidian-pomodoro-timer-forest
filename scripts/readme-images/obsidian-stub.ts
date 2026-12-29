/**
 * Minimal stand-in for the `obsidian` module so the plugin's real Svelte
 * components and renderer can be bundled and screenshotted in a plain browser.
 * Only what the imported code touches at load/render time is implemented.
 */
export class Notice { constructor(_msg?: unknown) {} hide() {} }
export class TFile {}
export class TFolder {}
export class Vault {}
export class Menu {
    addItem() { return this }
    showAtMouseEvent() {}
}
export class Plugin {}
export class ItemView {}
export class PluginSettingTab { constructor(..._a: unknown[]) {} }
export class Setting {}
export class DropdownComponent {}
export class WorkspaceLeaf {}
/** Shows itself in the page, so forms in a modal can be seen and driven. */
export class Modal {
    contentEl: any
    private el: any
    constructor(public app: unknown) {}
    setTitle(title: string) {
        this.el.querySelector('h3').textContent = title
    }
    onOpen() {}
    onClose() {}
    open() {
        this.el = document.createElement('div')
        this.el.className = 'modal-container'
        this.el.innerHTML = '<div class="modal"><h3></h3><div class="modal-content"></div></div>'
        this.contentEl = this.el.querySelector('.modal-content')
        document.body.appendChild(this.el)
        this.onOpen()
    }
    close() {
        this.onClose()
        this.el.remove()
    }
}
export class Scope {
    constructor(_parent?: unknown) {}
    register() {}
}
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export class FuzzySuggestModal<T> extends Modal {
    setPlaceholder() {}
    setInstructions() {}
}
/** The board scene flips these for its phone shots (?mobile=1). */
export const Platform = { isMobile: false, isPhone: false, isTablet: false, isDesktop: true, isMacOS: true, isIosApp: false, isAndroidApp: false }
export class Component {
    load() {}
    unload() {}
}
/** Enough of TextFileView for the board view to run on sample data. */
export class TextFileView {
    data = ''
    app: any
    file: any = null
    contentEl: any
    constructor(public leaf: any) {
        this.app = leaf?.app
    }
    async save() {}
    requestSave() {}
    addAction() {}
}
export const Keymap = { isModEvent: () => false }

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const inline = (s: string) =>
    esc(s)
        .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '<a class="internal-link" data-href="$1">$2</a>')
        .replace(/\[\[([^\]]+)\]\]/g, '<a class="internal-link" data-href="$1">$1</a>')
        .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
        .replace(/`([^`]+)`/g, '<code>$1</code>')
        .replace(/(^|\s)#([\w/-]+)/g, '$1<a class="tag" href="#$2">#$2</a>')

/** A small markdown renderer producing the markup Obsidian does for links, tags and checklists. */
export const MarkdownRenderer = {
    render: async (_app: unknown, md: string, el: HTMLElement) => {
        const out: string[] = []
        let list: string[] | null = null
        for (const line of md.split('\n')) {
            const task = line.match(/^\s*[-*] \[(.)\] (.*)$/)
            const item = line.match(/^\s*[-*] (.*)$/)
            if (task || item) {
                list ??= []
                list.push(
                    task
                        ? `<li class="task-list-item${task[1] !== ' ' ? ' is-checked' : ''}"><input type="checkbox" class="task-list-item-checkbox"${task[1] !== ' ' ? ' checked' : ''}>${inline(task[2])}</li>`
                        : `<li>${inline(item![1])}</li>`,
                )
                continue
            }
            if (list) {
                out.push(`<ul class="contains-task-list">${list.join('')}</ul>`)
                list = null
            }
            if (line.trim()) out.push(`<p>${inline(line)}</p>`)
        }
        if (list) out.push(`<ul class="contains-task-list">${list.join('')}</ul>`)
        el.innerHTML = out.join('')
    },
}
/** Only `YYYY-MM-DD` dates are understood; everything else formats to nothing, like before. */
export const moment: any = (date?: unknown) => ({
    format: (f = 'YYYY-MM-DD') => {
        const m = typeof date === 'string' ? date.match(/^(\d{4})-(\d{2})-(\d{2})$/) : null
        return m ? f.replace('YYYY', m[1]).replace('MM', m[2]).replace('DD', m[3]) : ''
    },
    isValid: () => false,
    clone: () => moment(date),
    subtract: () => moment(date),
    add: () => moment(date),
})
export const normalizePath = (p: string) => p || '/'
export const getAllTags = () => []
export const getLanguage = () => 'en'
export const requireApiVersion = () => true
export type App = any
export type SettingDefinitionItem = any
