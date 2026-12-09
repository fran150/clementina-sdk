import {formatHex} from '@clementina/core';
import {opcodes, type AddressMode} from './opcodes.js';

export interface DecodedInstruction {
  address: number;
  bytes: number[];
  text: string;
}

const sizes: Record<AddressMode, number> = {
  imp: 1, acc: 1, imm: 2, zp: 2, zpx: 2, zpy: 2, abs: 3, absx: 3, absy: 3,
  rel: 2, ind: 3, zpi: 2, zpxi: 2, zpiy: 2, absxi: 3, brk: 2, zprel: 3,
};

// The W65C02S's unused opcodes are NOPs that skip operand bytes; these skip one
// or two. Every other unused opcode is one byte.
const unusedSizes: Record<number, number> = {
  0x02: 2, 0x22: 2, 0x42: 2, 0x62: 2, 0x82: 2, 0xc2: 2, 0xe2: 2,
  0x44: 2, 0x54: 2, 0xd4: 2, 0xf4: 2, 0x5c: 3, 0xdc: 3, 0xfc: 3,
};

/** Format one operand using its W65C02S addressing mode. */
function formatOperand(mode: AddressMode, address: number, data: readonly number[]): string {
  const byte = data[1]!;
  const word = byte | ((data[2] ?? 0) << 8);
  switch (mode) {
    case 'imp': case 'brk': return '';
    case 'acc': return ' A';
    case 'imm': return ` #${formatHex(byte, 2)}`;
    case 'zp': return ` ${formatHex(byte, 2)}`;
    case 'zpx': return ` ${formatHex(byte, 2)},X`;
    case 'zpy': return ` ${formatHex(byte, 2)},Y`;
    case 'abs': return ` ${formatHex(word, 4)}`;
    case 'absx': return ` ${formatHex(word, 4)},X`;
    case 'absy': return ` ${formatHex(word, 4)},Y`;
    case 'rel': return ` ${formatHex((address + 2 + (byte < 128 ? byte : byte - 256)) & 0xffff, 4)}`;
    case 'ind': return ` (${formatHex(word, 4)})`;
    case 'zpi': return ` (${formatHex(byte, 2)})`;
    case 'zpxi': return ` (${formatHex(byte, 2)},X)`;
    case 'zpiy': return ` (${formatHex(byte, 2)}),Y`;
    case 'absxi': return ` (${formatHex(word, 4)},X)`;
    case 'zprel': {
      const displacement = data[2]!;
      return ` ${formatHex(byte, 2)},${formatHex((address + 3 + (displacement < 128 ? displacement : displacement - 256)) & 0xffff, 4)}`;
    }
  }
}

/** Decode the emulator's supported W65C02S opcodes from a bounded, captured byte range. */
export function decodeInstructions(address: number, bytes: readonly (number | null)[], count: number): DecodedInstruction[] {
  if (!Number.isInteger(address) || address < 0 || address > 0xffff || !Number.isInteger(count) || count < 1 || count > 64) {
    throw new RangeError('Invalid disassembly range');
  }
  const result: DecodedInstruction[] = [];
  let offset = 0;
  while (result.length < count && offset < bytes.length && address + offset <= 0xffff) {
    const start = address + offset, opcode = bytes[offset];
    if (opcode === null || opcode === undefined) break;
    const definition = opcodes[opcode];
    const size = definition ? sizes[definition[1]] : unusedSizes[opcode] ?? 1;
    const instructionBytes = bytes.slice(offset, offset + size);
    if (instructionBytes.length < size || instructionBytes.some(byte => byte === null)) break;
    const data = instructionBytes as number[];
    const text = definition
      ? definition[0] + formatOperand(definition[1], start, data)
      : `.byte ${data.map(byte => formatHex(byte, 2)).join(',')}`;
    result.push({address: start, bytes: data, text});
    offset += size;
  }
  return result;
}
