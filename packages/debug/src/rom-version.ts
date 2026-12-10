import {basicRuntimeDebug} from '@clementina/basic';
import type {EmulatorClient} from '@clementina/emulator-client';

/** Read KERN_VERSION ($044E) as `major.minor.patch`, or undefined when the bytes can't be read. */
export async function readRomVersion(client: Pick<EmulatorClient, 'readMemory'>): Promise<string | undefined> {
  const bytes = await client.readMemory(basicRuntimeDebug.romVersionAddress, 3);
  return bytes.length === 3 && bytes.every(byte => byte !== null) ? bytes.join('.') : undefined;
}

/** Compare two `major.minor.patch` versions. */
function compareVersions(a: string, b: string): number {
  const [x, y] = [a, b].map(version => version.split('.').map(Number));
  for (let i = 0; i < 3; i++) if (x![i] !== y![i]) return x![i]! - y![i]!;
  return 0;
}

/**
 * The warning to show when the machine's ROM isn't the one the BASIC
 * debugger's hook addresses come from, or undefined when it is. Read the
 * version once the ROM has started: before that, $044E holds whatever RAM held.
 */
export function romVersionWarning(running: string | undefined): string | undefined {
  const expected = basicRuntimeDebug.romVersion;
  if (running === expected) return undefined;
  const effect = `this SDK's BASIC debugger is for ROM ${expected}, so BASIC breakpoints and line steps may never stop`;
  if (running === undefined) return `The emulator's ROM version can't be read, and ${effect}.`;
  // ROMs before 0.1.0 have no version: $044E is the start of DIR's empty name buffer there.
  if (running === '0.0.0') return `The emulator runs a ROM older than 0.1.0, but ${effect}. Update the emulator: clementina install emulator --force.`;
  return compareVersions(running, expected) < 0
    ? `The emulator runs ROM ${running}, but ${effect}. Update the emulator: clementina install emulator --force.`
    : `The emulator runs ROM ${running}, but ${effect}. Update the SDK to one made for ROM ${running}.`;
}
