/**
 * After a command whose outcome is unknown, no further command is sent from the page until every
 * list and record on it was read again. Otherwise a repeat would act on a state that may be old.
 */
let unknownOutcomes = 0;
/** For each reader on the page: how many unknown outcomes its latest successful read already covers. */
const readers = new Map<object, number>();

export function outcomeUnknown(): void {
  unknownOutcomes += 1;
}

/** Call when a read starts. The returned function records that it succeeded. */
export function readStarted(reader: object): () => void {
  const covers = unknownOutcomes;
  if (!readers.has(reader)) readers.set(reader, covers);
  return () => {
    if (readers.has(reader)) readers.set(reader, covers);
  };
}

export function readerGone(reader: object): void {
  readers.delete(reader);
}

export function awaitsRead(reader: object): boolean {
  return (readers.get(reader) ?? unknownOutcomes) < unknownOutcomes;
}

export function commandsHeld(): boolean {
  return [...readers.keys()].some(awaitsRead);
}
