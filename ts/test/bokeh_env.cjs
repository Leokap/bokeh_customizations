// Loads the real BokehJS bundle from the Python environment under node, with
// happy-dom providing the DOM, and our compiled modules wired to its loader.
// This way the tests exercise bokeh's own tickers and formatters, not copies.
"use strict"
const fs = require("node:fs")
const path = require("node:path")
const {Window} = require("happy-dom")

const ROOT = path.resolve(__dirname, "..", "..")

function find_bokehjs() {
  if (process.env.BOKEHJS != null) {
    return process.env.BOKEHJS
  }
  const lib = path.join(ROOT, ".venv", "lib")
  for (const py of fs.readdirSync(lib).filter((d) => d.startsWith("python"))) {
    const candidate = path.join(lib, py, "site-packages", "bokeh", "server", "static", "js", "bokeh.js")
    if (fs.existsSync(candidate)) {
      return candidate
    }
  }
  throw new Error("bokeh.js not found; run `uv sync` or set BOKEHJS")
}

let window = null
// BokehJS' core/util/defer creates a MessageChannel at load time and listens on
// it; under node that port keeps the process alive. Remember them to close them.
const channels = []

function install_dom() {
  window = new Window()
  for (const key of Object.getOwnPropertyNames(window)) {
    if (!(key in globalThis)) {
      try {
        globalThis[key] = window[key]
      } catch {}
    }
  }
  globalThis.window = globalThis
  // BokehJS measures text with a 2d canvas at load time; a no-op stub is enough.
  const stub = () => new Proxy(function () {}, {
    get: (_target, key) => key === Symbol.toPrimitive ? () => 0 : stub(),
    apply: () => stub(),
  })
  window.HTMLCanvasElement.prototype.getContext = () => stub()
  const NodeMessageChannel = globalThis.MessageChannel
  globalThis.MessageChannel = class extends NodeMessageChannel {
    constructor() {
      super()
      channels.push(this)
    }
  }
  globalThis.OffscreenCanvas = class { getContext() { return stub() } }
}

let cached = null

/** Returns {Bokeh, local_time}: the BokehJS main module and our compiled module's exports. */
function load() {
  if (cached != null) {
    return cached
  }
  install_dom()
  const Bokeh = require(find_bokehjs()).Bokeh
  const code = fs.readFileSync(path.join(ROOT, "src", "bokeh_customizations", "js", "local_time.js"), "utf8")
  const module = {exports: {}}
  new Function("require", "module", "exports", code)(Bokeh.require, module, module.exports)
  cached = {Bokeh, local_time: module.exports}
  return cached
}

/** Releases happy-dom's timers and BokehJS' message ports so that node can exit. */
async function close() {
  for (const channel of channels.splice(0)) {
    channel.port1.close()
  }
  if (window != null) {
    await window.happyDOM.close()
  }
}

module.exports = {load, close}
