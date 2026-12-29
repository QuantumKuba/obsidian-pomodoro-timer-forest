import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import '../src/stores'
import StorageManager from '../src/services/StorageManager'

/** A StorageManager on a data.json held in memory; `write` is awaited before each save lands. */
function setup(text: string | null) {
    const disk = { text, write: async () => {} }
    const plugin = {
        manifest: { dir: 'plugin' },
        app: { vault: { adapter: { exists: async () => disk.text !== null, read: async () => disk.text } } },
        saveData: async (data: unknown) => {
            const next = JSON.stringify(data)
            await disk.write()
            disk.text = next
        },
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const storage = new StorageManager(plugin as any)
    const setCoins = (coins: number) => storage.updateGamification((g) => ({ ...g, coins }))
    return { disk, storage, setCoins, coins: () => JSON.parse(disk.text!).gamification.coins }
}

test('a change made while a save is being written is saved too', async () => {
    const t = setup(null)
    await t.storage.initialize()
    t.setCoins(100)
    t.disk.write = async () => {
        t.disk.write = async () => {}
        t.setCoins(999)
    }
    await t.storage.forceSave()
    assert.equal(t.coins(), 100)
    await t.storage.flush()
    assert.equal(t.coins(), 999)
})

test('a failed save is tried again on flush', async () => {
    const t = setup(null)
    await t.storage.initialize()
    await t.storage.flush()
    t.setCoins(777)
    const error = console.error
    console.error = () => {}
    t.disk.write = async () => {
        t.disk.write = async () => {}
        throw new Error('disk full')
    }
    await t.storage.forceSave()
    console.error = error
    await t.storage.flush()
    assert.equal(t.coins(), 777)
})

test('an emptied data.json is not replaced with a fresh game', async () => {
    const t = setup('')
    await assert.rejects(t.storage.initialize())
    await t.storage.flush()
    assert.equal(t.disk.text, '')
})

test('a save that met a half-written data.json is tried again once the file is whole', async () => {
    const t = setup(null)
    await t.storage.initialize()
    await t.storage.flush()
    const whole = t.disk.text
    t.setCoins(555)
    t.disk.text = whole!.slice(0, 200)
    await t.storage.forceSave()
    assert.equal(t.disk.text, whole!.slice(0, 200))
    t.disk.text = whole
    // The check main.ts runs every half minute
    assert.equal(await t.storage.reloadFromDisk(), false)
    await new Promise((r) => setTimeout(r, 600))
    assert.equal(t.coins(), 555)
})

test('saved numbers the timer cannot work with go back to their defaults', async () => {
    const t = setup(JSON.stringify({ version: 3, settings: { workLen: null, breakLen: -5, dailyGoal: '4', hyperfocusCapMin: 1e9, hyperfocusCheckInMin: 0, boardStaleDays: 7 }, gamification: {} }))
    await t.storage.initialize()
    const s = t.storage.getSettings()
    assert.deepEqual([s.workLen, s.breakLen, s.dailyGoal, s.hyperfocusCapMin, s.hyperfocusCheckInMin, s.boardStaleDays], [25, 5, 4, 180, 0, 7])
    await t.storage.flush()
})
