/** Sent by the timer: start (or stop) ticking. */
interface ClockCommand {
    start: boolean
    /** Tick once a second instead of four times. */
    lowFps?: boolean
}

let id: number | undefined

// An interval, not animation frames: those stop while the window is hidden, and with them the timer
self.onmessage = ({ data }: MessageEvent<ClockCommand>) => {
    self.clearInterval(id)
    if (data.start) id = self.setInterval(() => self.postMessage(null), data.lowFps ? 1000 : 250)
}
