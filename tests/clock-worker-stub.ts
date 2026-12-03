/** Stands in for the timer's clock worker, which needs a browser; tests move time themselves. */
export default () => ({ postMessage() {}, terminate() {}, onmessage: null })
