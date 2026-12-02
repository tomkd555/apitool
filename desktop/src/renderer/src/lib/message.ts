/** A text for a dialog in parts, where a part is a message that arrives in English whatever the window's language. */
export type MessagePart = { text: string; english?: boolean }
export type Message = string | MessagePart[]
