// As much of Node's Buffer as the room server touches.
import { encode } from './crypto.js';

class Bytes extends Uint8Array { toString(how = 'utf8') { return how === 'utf8' ? new TextDecoder().decode(this) : encode(this, how); } }
export const Buffer = {
  from(x, how) {
    if (typeof x !== 'string') return new Bytes(x);
    if (how === 'base64url' || how === 'base64') return Bytes.from(atob(x.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
    return new Bytes(new TextEncoder().encode(x));
  },
  byteLength: s => new TextEncoder().encode(s).length,
  isBuffer: x => x instanceof ArrayBuffer || ArrayBuffer.isView(x),
};
