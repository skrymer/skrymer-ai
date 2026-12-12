/** What sentFrom reads of an IPC message's event. */
export type Sent = { sender: unknown; senderFrame: { origin: string } | null }

/**
 * Whether [event] came from the window whose web contents are [contents], from its page at
 * [origin]: the sender is validated on every message
 * (https://www.electronjs.org/docs/latest/tutorial/security#17-validate-the-sender-of-all-ipc-messages).
 * A window not open, [contents] null, sends nothing.
 */
export function sentFrom(
  event: Sent,
  contents: unknown,
  origin: string
): boolean {
  return (
    contents !== null &&
    contents !== undefined &&
    event.sender === contents &&
    event.senderFrame?.origin === origin
  )
}
