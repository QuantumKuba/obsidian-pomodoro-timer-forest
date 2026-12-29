/**
 * An in-memory vault with just enough of Obsidian's index and events for the plugin's services
 * to run on: used by the day plan scene and by tests/plan-service.test.ts.
 */
import { TFile } from 'obsidian'

type Handler = (...args: any[]) => void

function events() {
    const handlers = new Map<string, Set<Handler>>()
    return {
        on(name: string, fn: Handler) {
            if (!handlers.has(name)) handlers.set(name, new Set())
            handlers.get(name)!.add(fn)
            return { name, fn }
        },
        offref: (ref: { name: string; fn: Handler }) => handlers.get(ref.name)?.delete(ref.fn),
        trigger: (name: string, ...args: unknown[]) => handlers.get(name)?.forEach((fn) => fn(...args)),
        count: () => [...handlers.values()].reduce((n, set) => n + set.size, 0),
    }
}

/** List items the way Obsidian indexes them: their line, checkbox, block id and parent. */
function index(text: string) {
    const stack: { indent: number; line: number }[] = []
    const listItems: unknown[] = []
    text.split('\n').forEach((line, i) => {
        const m = line.match(/^(\s*)(?:[-*+]|\d+[.)])\s+(?:\[(.)\](?=\s))?/)
        if (!m) return
        while (stack.length && stack[stack.length - 1].indent >= m[1].length) stack.pop()
        listItems.push({ position: { start: { line: i } }, parent: stack.length ? stack[stack.length - 1].line : -i - 1, task: m[2], id: line.match(/\s\^([\w-]+)\s*$/)?.[1] })
        stack.push({ indent: m[1].length, line: i })
    })
    const board = /^---\n[\s\S]*?^kanban-plugin:/m.test(text)
    return { listItems, ...(board ? { frontmatter: { 'kanban-plugin': 'board' } } : {}) }
}

export function fakeApp(notes: Record<string, string>, daily: { folder?: string; format?: string } | null = {}) {
    const texts = new Map(Object.entries(notes))
    const files = new Map<string, TFile>()
    const vaultEvents = events()
    const cacheEvents = events()
    const workspaceEvents = events()
    let reads = 0

    const add = (path: string, mtime = 0) => {
        const name = path.split('/').pop()!
        const file = Object.assign(new TFile(), { path, name, basename: name.replace(/\.md$/, ''), extension: 'md', stat: { mtime } })
        files.set(path, file)
        return file
    }
    ;[...texts.keys()].forEach((p, i) => add(p, texts.size - i))
    const changed = (file: any) => queueMicrotask(() => cacheEvents.trigger('changed', file, texts.get(file.path), index(texts.get(file.path) ?? '')))

    const app: any = {
        vault: {
            ...vaultEvents,
            getAbstractFileByPath: (p: string) => files.get(p) ?? null,
            getMarkdownFiles: () => [...files.values()],
            read: async (f: any) => texts.get(f.path) ?? '',
            cachedRead: async (f: any) => {
                reads++
                return texts.get(f.path) ?? ''
            },
            process: async (f: any, fn: (t: string) => string) => {
                const next = fn(texts.get(f.path) ?? '')
                if (next !== texts.get(f.path)) {
                    texts.set(f.path, next)
                    changed(f)
                }
                return next
            },
            create: async (p: string, text: string) => {
                texts.set(p, text)
                const file = add(p)
                changed(file)
                return file
            },
            createFolder: async () => {},
            append: async (f: any, text: string) => void texts.set(f.path, (texts.get(f.path) ?? '') + text),
            getConfig: () => true,
        },
        metadataCache: {
            ...cacheEvents,
            resolvedLinks: {},
            getFileCache: (f: any) => index(texts.get(f.path) ?? ''),
            getCache: (p: string) => (texts.has(p) ? index(texts.get(p)!) : null),
            getFirstLinkpathDest: (link: string) => files.get(`${link}.md`) ?? [...files.values()].find((f: any) => f.basename === link) ?? null,
            fileToLinktext: (f: any) => f.basename,
        },
        workspace: {
            ...workspaceEvents,
            onLayoutReady: (fn: () => void) => fn(),
            getActiveFile: () => null,
            getLeavesOfType: () => [],
            getLeaf: () => ({ openFile: async () => {} }),
        },
        plugins: { plugins: {}, getPlugin: () => null },
        internalPlugins: {
            plugins: { 'daily-notes': { enabled: !!daily } },
            getPluginById: () => ({ instance: { options: daily ?? {} } }),
        },
        foldManager: { save() {} },
    }
    return {
        app,
        text: (path: string) => texts.get(path),
        /** What typing in the note does. */
        type: async (path: string, text: string) => {
            await app.vault.process(files.get(path), () => text)
            await new Promise((r) => setTimeout(r, 5))
        },
        listeners: () => vaultEvents.count() + cacheEvents.count(),
        reads: () => reads,
    }
}
