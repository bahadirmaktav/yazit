type RpcSuccess<T> = { id: string; result: T }
type RpcError = { id: string; error: { code: string; message: string } }

type Pending = {
  resolve: (value: any) => void
  reject: (reason?: unknown) => void
}

export type AgentEvent = {
  event: string
  ts: string
  payload?: Record<string, unknown>
}

export class TestAgentClient {
  private ws: WebSocket | null = null
  private pending = new Map<string, Pending>()
  private seq = 0

  constructor(
    private readonly url: string,
    private readonly onEvent: (event: AgentEvent) => void,
  ) {}

  connect() {
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return
    }

    this.ws = new WebSocket(this.url)

    this.ws.onmessage = (ev) => {
      const data = JSON.parse(String(ev.data)) as AgentEvent | RpcSuccess<unknown> | RpcError
      if ('event' in data) {
        this.onEvent(data)
        return
      }

      const pending = this.pending.get(data.id)
      if (!pending) return
      this.pending.delete(data.id)

      if ('error' in data) {
        pending.reject(new Error(`${data.error.code}: ${data.error.message}`))
      } else {
        pending.resolve(data.result)
      }
    }
  }

  disconnect() {
    this.ws?.close()
    this.ws = null
    for (const { reject } of this.pending.values()) {
      reject(new Error('Disconnected'))
    }
    this.pending.clear()
  }

  isConnected() {
    return this.ws?.readyState === WebSocket.OPEN
  }

  command<T>(method: string, params: Record<string, unknown> = {}) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error('Agent not connected'))
    }

    const id = `req-${Date.now()}-${++this.seq}`
    const payload = { id, method, params }
    this.ws.send(JSON.stringify(payload))

    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      setTimeout(() => {
        if (!this.pending.has(id)) return
        this.pending.delete(id)
        reject(new Error('Agent command timeout'))
      }, 5000)
    })
  }
}
