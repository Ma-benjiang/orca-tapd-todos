export type PluginWorkerOrcaApi = {
  panels: {
    handle(name: string, handler: (input: unknown) => unknown): unknown
  }
  secrets: {
    get(key: string): Promise<string | null>
    set(key: string, value: string): Promise<void>
    delete(key: string): Promise<void>
  }
}
