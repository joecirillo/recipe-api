import { tryGetContext } from 'hono/context-storage'

type LogEntry = { message: string } & Record<string, unknown>

function withRequestId(entry: LogEntry): string {
  const requestId = tryGetContext()?.get('requestId')
  return JSON.stringify(requestId ? { ...entry, requestId } : entry)
}

export function logInfo(entry: LogEntry): void {
  console.log(withRequestId(entry))
}

export function logError(entry: LogEntry): void {
  console.error(withRequestId(entry))
}
