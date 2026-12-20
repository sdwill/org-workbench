type Other = [keys: string, when?: string | null, os?: string];
export const commands: [id: string, title: string, spc: string | null, other?: Other[]][];
export const general: [keys: string, title: string, command: string, args?: unknown][];
export const pickers: [keys: string, title: string, command: string][];
export const agendaKeys: [keys: string, title: string, id: string][];
export const letters: [key: string, char: string][];
