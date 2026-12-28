/** What "Copy error details" puts on the clipboard, to be pasted to whoever fixes it. */

/** Server addresses carry the login in their query: never into a pasted report. */
export function redact(text: string): string {
  return text
    .replace(/([?&](?:u|t|s|p|apiKey|api_key|token|password|auth)=)[^&\s"')]+/gi, '$1…')
    .replace(/(https?:\/\/)[^/\s"'@]+@/gi, '$1…@');
}

export function errorReport(app: string, system: string, error: Error, where: string): string {
  const stack = (error.stack ?? '').split('\n').slice(0, 20).join('\n');
  const screen = where.trim().split('\n').slice(0, 20).join('\n');
  return redact([app, system, `${error.name}: ${error.message}`, stack, screen].filter(Boolean).join('\n\n'));
}
